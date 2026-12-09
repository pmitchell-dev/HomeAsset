import csv
import io
import json
import logging
import os
import re
import urllib.error
import urllib.request
import uuid
from datetime import datetime, timedelta

import aiofiles
from fastapi import APIRouter, Depends, File, HTTPException, Response, UploadFile
from fastapi.responses import FileResponse, StreamingResponse
from sqlalchemy.orm import Session, joinedload, selectinload
from typing import List, Optional

from ..config import (
    AI_SERVICE_URL, ALLOWED_DOCUMENT_EXTS, DOCUMENT_DIR, MAX_DOCUMENT_BYTES,
    MAX_IMAGE_BYTES, TRASH_RETENTION_DAYS,
)
from ..database import get_db
from ..images import delete_photo, read_limited, save_photo
from ..models import (
    Category, CustomField, Document, Item, Location, MaintenanceSchedule, Tag, item_tags,
)
from ..schemas import (
    BulkItemIds, BulkMove, CustomFieldCreate, DocumentResponse, ItemAIAutofillRequest,
    ItemAIAutofillResponse, ItemCreate, ItemDetail, ItemSummary, ItemUpdate, TrashResponse,
)
from ..snapshots import take_snapshot

router = APIRouter()
log = logging.getLogger("homeasset.items")

# Eager-load what the item cards show, so a list is a handful of queries
# instead of several per item.
SUMMARY_LOAD = (joinedload(Item.location), joinedload(Item.category), selectinload(Item.tags))


def active_items(db: Session):
    return db.query(Item).filter(Item.deleted_at.is_(None))


def _get_or_404(db, item_id, include_trashed=False):
    q = db.query(Item) if include_trashed else active_items(db)
    item = q.filter(Item.id == item_id).first()
    if not item:
        raise HTTPException(status_code=404, detail="Item not found")
    return item


def _parse_ids(csv_ids: Optional[str]) -> list[int]:
    if not csv_ids:
        return []
    return [int(x) for x in csv_ids.split(",") if x.strip().isdigit()]


def _delete_document_file(doc: Document) -> None:
    try:
        os.remove(os.path.join(DOCUMENT_DIR, doc.filename))
    except OSError:
        pass


def _purge_item(db: Session, item: Item) -> None:
    """Permanently delete an item, its rows and its files."""
    delete_photo(item.image_path)
    for doc in item.all_documents:
        _delete_document_file(doc)
    db.delete(item)


def purge_expired_trash(db: Session) -> int:
    cutoff = datetime.utcnow() - timedelta(days=TRASH_RETENTION_DAYS)
    n = 0
    for item in db.query(Item).filter(Item.deleted_at.isnot(None), Item.deleted_at < cutoff).all():
        _purge_item(db, item)
        n += 1
    for doc in db.query(Document).filter(Document.deleted_at.isnot(None), Document.deleted_at < cutoff).all():
        _delete_document_file(doc)
        db.delete(doc)
        n += 1
    if n:
        db.commit()
    return n


# ── List / Filter ──────────────────────────────────────────────────────────────

@router.get("", response_model=List[ItemSummary])
def get_items(
    response: Response,
    location_id: Optional[int] = None,
    category_id: Optional[int] = None,
    tag_ids: Optional[str] = None,
    limit: Optional[int] = None,
    offset: int = 0,
    db: Session = Depends(get_db),
):
    query = active_items(db)
    if location_id is not None:
        query = query.filter(Item.location_id == location_id)
    if category_id is not None:
        query = query.filter(Item.category_id == category_id)
    ids = _parse_ids(tag_ids)
    if ids:
        query = query.filter(Item.tags.any(Tag.id.in_(ids)))
    response.headers["X-Total-Count"] = str(query.count())
    query = query.options(*SUMMARY_LOAD).order_by(Item.name, Item.id)
    if limit:
        query = query.offset(max(offset, 0)).limit(min(limit, 500))
    return query.all()


# ── CSV Export ────────────────────────────────────────────────────────────────

@router.get("/export")
def export_items_csv(db: Session = Depends(get_db)):
    """Download all items (not the Trash) as a CSV file."""
    items = (
        active_items(db)
        .options(*SUMMARY_LOAD, selectinload(Item.custom_fields), selectinload(Item.documents))
        .order_by(Item.name)
        .all()
    )
    locations = {loc.id: loc for loc in db.query(Location).all()}

    def loc_path(location_id):
        parts, seen = [], set()
        loc = locations.get(location_id)
        while loc and loc.id not in seen:
            seen.add(loc.id)
            parts.insert(0, loc.name)
            loc = locations.get(loc.parent_id)
        return " > ".join(parts)

    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow([
        "ID", "Name", "Description", "Location", "Category", "Tags",
        "Quantity", "Purchase Price ($)", "Purchase Date",
        "Serial Number", "Model Number", "Notes", "Custom Fields",
        "Image Path", "Documents",
    ])
    for item in items:
        writer.writerow([
            item.id,
            item.name,
            item.description or "",
            loc_path(item.location_id),
            f"{item.category.icon or ''} {item.category.name}".strip() if item.category else "",
            ", ".join(t.name for t in item.tags),
            item.quantity,
            f"{item.purchase_price:.2f}" if item.purchase_price else "",
            item.purchase_date or "",
            item.serial_number or "",
            item.model_number or "",
            item.notes or "",
            "; ".join(f"{cf.key}: {cf.value or ''}" for cf in item.custom_fields),
            item.image_path or "",
            len(item.documents),
        ])

    filename = f"homeasset_items_{datetime.now().strftime('%Y%m%d_%H%M%S')}.csv"
    return StreamingResponse(
        iter([output.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": f"attachment; filename={filename}"},
    )


# ── Data Management ────────────────────────────────────────────────────────────

@router.delete("/wipe")
def wipe_all_data(db: Session = Depends(get_db)):
    """Delete all items and tags. A database snapshot is taken first so it can
    be restored from Settings → Data Management. Photo and document files are
    left on disk so a restore brings them back too."""
    snapshot = take_snapshot("before-wipe")
    db.query(CustomField).delete()
    db.query(Document).delete()
    db.query(MaintenanceSchedule).delete()
    db.execute(item_tags.delete())
    db.query(Item).delete()
    db.query(Tag).delete()
    db.commit()
    return {"ok": True, "snapshot": snapshot}


@router.post("/import")
async def import_items_csv(file: UploadFile = File(...), db: Session = Depends(get_db)):
    content = await read_limited(file, 20 * 1024 * 1024)
    try:
        decoded = content.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise HTTPException(status_code=400, detail="Invalid CSV encoding. Must be UTF-8.")

    snapshot = take_snapshot("before-import")

    all_locs = db.query(Location).all()
    by_id = {l.id: l for l in all_locs}

    def full_path(loc):
        parts, seen = [], set()
        while loc and loc.id not in seen:
            seen.add(loc.id)
            parts.insert(0, loc.name)
            loc = by_id.get(loc.parent_id)
        return " > ".join(parts)

    loc_by_path = {full_path(l).lower(): l.id for l in all_locs}
    loc_by_name = {l.name.lower(): l.id for l in all_locs}
    categories = db.query(Category).all()
    tags_by_name = {t.name.lower(): t for t in db.query(Tag).all()}

    items_to_add = []
    for row_no, row in enumerate(csv.DictReader(io.StringIO(decoded)), start=2):
        name = (row.get("Name") or "").strip()
        if not name:
            continue

        loc_id = None
        loc_str = (row.get("Location") or "").strip()
        if loc_str:
            loc_id = loc_by_path.get(loc_str.lower()) or loc_by_name.get(loc_str.split(" > ")[-1].strip().lower())

        cat_id = None
        cat_str = (row.get("Category") or "").strip()
        if cat_str:
            for c in categories:
                if c.name in cat_str:
                    cat_id = c.id
                    break

        item_tag_objs = []
        for tn in [t.strip() for t in (row.get("Tags") or "").split(",") if t.strip()]:
            tag = tags_by_name.get(tn.lower())
            if not tag:
                tag = Tag(name=tn)
                db.add(tag)
                tags_by_name[tn.lower()] = tag
            if tag not in item_tag_objs:
                item_tag_objs.append(tag)

        qty_str = (row.get("Quantity") or "1").strip()
        qty = int(qty_str) if qty_str.isdigit() and int(qty_str) > 0 else 1

        price = None
        price_str = (row.get("Purchase Price ($)") or "").replace("$", "").replace(",", "").strip()
        if price_str:
            try:
                price = float(price_str)
            except ValueError:
                pass

        pdate = None
        if (row.get("Purchase Date") or "").strip():
            try:
                pdate = datetime.strptime(row["Purchase Date"].strip(), "%Y-%m-%d").date()
            except ValueError:
                pass

        item = Item(
            name=name,
            description=row.get("Description") or None,
            location_id=loc_id,
            category_id=cat_id,
            quantity=qty,
            purchase_price=price,
            purchase_date=pdate,
            serial_number=row.get("Serial Number") or None,
            model_number=row.get("Model Number") or None,
            notes=row.get("Notes") or None,
        )
        item.tags = item_tag_objs
        for pair in [p.strip() for p in (row.get("Custom Fields") or "").split(";") if p.strip()]:
            if ":" in pair:
                k, v = pair.split(":", 1)
                item.custom_fields.append(CustomField(key=k.strip(), value=v.strip()))
        items_to_add.append(item)

    try:
        db.add_all(items_to_add)
        db.commit()
    except Exception as e:
        db.rollback()
        log.exception("CSV import failed")
        raise HTTPException(status_code=400, detail=f"Import failed, nothing was added: {e.__class__.__name__}")

    return {"ok": True, "imported_count": len(items_to_add), "snapshot": snapshot}


# ── Trash ──────────────────────────────────────────────────────────────────────

@router.get("/trash", response_model=TrashResponse)
def get_trash(db: Session = Depends(get_db)):
    purge_expired_trash(db)
    items = db.query(Item).filter(Item.deleted_at.isnot(None)).order_by(Item.deleted_at.desc()).all()
    docs = (
        db.query(Document)
        .join(Item, Document.item_id == Item.id)
        .filter(Document.deleted_at.isnot(None), Item.deleted_at.is_(None))
        .order_by(Document.deleted_at.desc())
        .all()
    )
    return {
        "retention_days": TRASH_RETENTION_DAYS,
        "items": items,
        "documents": [
            {
                "id": d.id, "item_id": d.item_id, "item_name": d.item.name,
                "original_filename": d.original_filename, "size": d.size, "deleted_at": d.deleted_at,
            }
            for d in docs
        ],
    }


@router.post("/trash/empty")
def empty_trash(db: Session = Depends(get_db)):
    n = 0
    for item in db.query(Item).filter(Item.deleted_at.isnot(None)).all():
        _purge_item(db, item)
        n += 1
    for doc in db.query(Document).filter(Document.deleted_at.isnot(None)).all():
        _delete_document_file(doc)
        db.delete(doc)
        n += 1
    db.commit()
    return {"ok": True, "purged": n}


# ── Bulk actions ──────────────────────────────────────────────────────────────

@router.post("/bulk-move")
def bulk_move(data: BulkMove, db: Session = Depends(get_db)):
    if data.location_id is not None and not db.get(Location, data.location_id):
        raise HTTPException(status_code=404, detail="Location not found")
    n = (
        active_items(db)
        .filter(Item.id.in_(data.item_ids))
        .update({Item.location_id: data.location_id}, synchronize_session=False)
    )
    db.commit()
    return {"ok": True, "updated": n}


@router.post("/bulk-delete")
def bulk_delete(data: BulkItemIds, db: Session = Depends(get_db)):
    n = (
        active_items(db)
        .filter(Item.id.in_(data.item_ids))
        .update({Item.deleted_at: datetime.utcnow()}, synchronize_session=False)
    )
    db.commit()
    return {"ok": True, "trashed": n}


@router.post("/bulk-restore")
def bulk_restore(data: BulkItemIds, db: Session = Depends(get_db)):
    n = (
        db.query(Item)
        .filter(Item.id.in_(data.item_ids), Item.deleted_at.isnot(None))
        .update({Item.deleted_at: None}, synchronize_session=False)
    )
    db.commit()
    return {"ok": True, "restored": n}


# ── AI Autofill ───────────────────────────────────────────────────────────────

@router.post("/ai-autofill", response_model=ItemAIAutofillResponse)
def ai_autofill_item(payload: ItemAIAutofillRequest, db: Session = Depends(get_db)):
    locations_list = [{"id": l.id, "name": l.name} for l in db.query(Location).all()]
    categories_list = [{"id": c.id, "name": c.name} for c in db.query(Category).all()]

    system_instruction = (
        "You are an intelligent inventory management assistant for HomeAsset. "
        "Analyze the provided item details (and image if present) to identify items, collections, or assortments, "
        "and complete missing inventory information. "
        "Respond ONLY with a valid JSON object matching the requested schema."
    )

    existing_info = {
        "name": payload.name or "",
        "description": payload.description or "",
        "location_id": payload.location_id,
        "category_id": payload.category_id,
        "serial_number": payload.serial_number or "",
        "model_number": payload.model_number or "",
        "notes": payload.notes or "",
        "tags": payload.tags,
        "custom_fields": [{"key": cf.key, "value": cf.value} for cf in payload.custom_fields],
    }

    user_prompt = f"""
Analyze this item image and details, then finish filling in any missing or helpful information.

Current Item Information:
{json.dumps(existing_info, indent=2)}

Available System Categories (pick closest category_id if appropriate, or null):
{json.dumps(categories_list, indent=2)}

Available System Locations (pick closest location_id if appropriate, or null):
{json.dumps(locations_list, indent=2)}

IMAGE ATTACHMENT:
{"An image of the item/collection is attached." if payload.image_base64 else "No image attached."}

INSTRUCTIONS:
1. Provide a clear, descriptive, and accurate item `name` (e.g. "Assortment of USB Flash Drives & SD Cards", "DeWalt 20V Cordless Drill", "Box of Mixed Cables").
   - If the image contains a collection, set, lot, or group of items without a single brand/model, identify the group and name it accordingly (e.g., "Lot of USB Flash Drives and Memory Cards").
   - NEVER leave `name` as generic words like "Item" or "Unknown" if an image or detail is present.
2. Provide a detailed `description` explaining what is in the item or collection, what it contains or is used for, and key visible features.
3. Select the best `category_id` from the list of Available System Categories if possible, or null.
4. Select the best `location_id` from the list of Available System Locations if possible, or null.
5. Provide a set of relevant `suggested_tags` (lower-case keywords, e.g. ["usb", "flash-drive", "sd-card", "storage", "tools"]).
6. Provide `notes` if helpful (e.g. estimated item count, observed brands, condition, or maintenance suggestions).
7. Extract or deduce `serial_number` and `model_number` if visible in image or notes (or null if not applicable).
8. Provide relevant `suggested_custom_fields` as key-value pairs (e.g. {{"key": "Estimated Item Count", "value": "13"}}, {{"key": "Item Types", "value": "USB Drives, SD Cards"}}).

Return ONLY a JSON object with these exact keys:
{{
  "name": string,
  "description": string,
  "category_id": integer or null,
  "location_id": integer or null,
  "notes": string,
  "serial_number": string,
  "model_number": string,
  "suggested_tags": [string],
  "suggested_custom_fields": [{{"key": string, "value": string}}]
}}
"""

    gemini_payload = {
        "prompt": user_prompt,
        "model": "gemini-flash-latest",
        "system_instruction": system_instruction,
    }
    if payload.image_base64:
        gemini_payload["image_base64"] = payload.image_base64

    try:
        req = urllib.request.Request(
            AI_SERVICE_URL,
            data=json.dumps(gemini_payload).encode("utf-8"),
            headers={"Content-Type": "application/json"},
        )
        with urllib.request.urlopen(req, timeout=30) as resp:
            res_body = json.loads(resp.read().decode("utf-8"))

        if res_body.get("status") != "success":
            raise HTTPException(status_code=400, detail=res_body.get("message", "Error from Gemini backend service."))

        raw_result = res_body.get("result", "")
        m = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", raw_result, re.DOTALL)
        data = json.loads(m.group(1) if m else raw_result.strip())

        custom_fields = [
            CustomFieldCreate(key=cf.get("key", "").strip(), value=str(cf.get("value", "")).strip())
            for cf in data.get("suggested_custom_fields", [])
            if cf.get("key")
        ]
        return ItemAIAutofillResponse(
            name=data.get("name") or payload.name,
            description=data.get("description") or payload.description,
            location_id=data.get("location_id") or payload.location_id,
            category_id=data.get("category_id") or payload.category_id,
            notes=data.get("notes") or payload.notes,
            serial_number=data.get("serial_number") or payload.serial_number,
            model_number=data.get("model_number") or payload.model_number,
            suggested_tags=data.get("suggested_tags") or [],
            suggested_custom_fields=custom_fields,
        )
    except HTTPException:
        raise
    except urllib.error.HTTPError as e:
        error_text = e.read().decode("utf-8", "replace")
        try:
            err_msg = json.loads(error_text).get("message", error_text)
        except Exception:
            err_msg = error_text
        raise HTTPException(status_code=500, detail=f"Gemini Service Error: {err_msg}")
    except urllib.error.URLError as e:
        raise HTTPException(status_code=503, detail=f"Cannot reach the AI service: {e.reason}")
    except json.JSONDecodeError:
        raise HTTPException(status_code=500, detail="Failed to parse AI response as valid JSON format.")
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"AI Autofill error: {e}")


# ── Single Item ────────────────────────────────────────────────────────────────

@router.get("/{item_id}", response_model=ItemDetail)
def get_item(item_id: int, db: Session = Depends(get_db)):
    return _get_or_404(db, item_id)


@router.post("", response_model=ItemDetail)
def create_item(data: ItemCreate, db: Session = Depends(get_db)):
    item = Item(
        name=data.name,
        description=data.description,
        location_id=data.location_id,
        category_id=data.category_id,
        quantity=data.quantity,
        purchase_price=data.purchase_price,
        purchase_date=data.purchase_date,
        serial_number=data.serial_number,
        model_number=data.model_number,
        notes=data.notes,
    )
    if data.tag_ids:
        item.tags = db.query(Tag).filter(Tag.id.in_(data.tag_ids)).all()
    for cf in data.custom_fields:
        item.custom_fields.append(CustomField(key=cf.key, value=cf.value))
    db.add(item)
    db.commit()
    db.refresh(item)
    return item


@router.put("/{item_id}", response_model=ItemDetail)
def update_item(item_id: int, data: ItemUpdate, db: Session = Depends(get_db)):
    item = _get_or_404(db, item_id)
    for field, value in data.model_dump(exclude={"tag_ids", "custom_fields"}, exclude_unset=True).items():
        setattr(item, field, value)
    if data.tag_ids is not None:
        item.tags = db.query(Tag).filter(Tag.id.in_(data.tag_ids)).all()
    if data.custom_fields is not None:
        for cf in list(item.custom_fields):
            db.delete(cf)
        item.custom_fields = [CustomField(key=cf.key, value=cf.value) for cf in data.custom_fields]
    db.commit()
    db.refresh(item)
    return item


@router.delete("/{item_id}")
def delete_item(item_id: int, db: Session = Depends(get_db)):
    """Move an item to the Trash. It is purged after TRASH_RETENTION_DAYS."""
    item = _get_or_404(db, item_id)
    item.deleted_at = datetime.utcnow()
    db.commit()
    return {"ok": True, "trashed": True, "retention_days": TRASH_RETENTION_DAYS}


@router.post("/{item_id}/restore")
def restore_item(item_id: int, db: Session = Depends(get_db)):
    item = _get_or_404(db, item_id, include_trashed=True)
    item.deleted_at = None
    db.commit()
    return {"ok": True}


@router.delete("/{item_id}/purge")
def purge_item(item_id: int, db: Session = Depends(get_db)):
    item = db.query(Item).filter(Item.id == item_id, Item.deleted_at.isnot(None)).first()
    if not item:
        raise HTTPException(status_code=404, detail="Item is not in the Trash")
    _purge_item(db, item)
    db.commit()
    return {"ok": True}


# ── Image Upload ───────────────────────────────────────────────────────────────

@router.post("/{item_id}/image")
async def upload_image(item_id: int, file: UploadFile = File(...), db: Session = Depends(get_db)):
    item = _get_or_404(db, item_id)
    data = await read_limited(file, MAX_IMAGE_BYTES)
    filename = save_photo(data)  # validates; raises 400 if not an image
    old = item.image_path
    item.image_path = filename
    db.commit()
    delete_photo(old)
    return {"image_path": filename, "thumb_path": item.thumb_path, "url": f"/uploads/{filename}"}


@router.delete("/{item_id}/image")
def delete_image(item_id: int, db: Session = Depends(get_db)):
    item = _get_or_404(db, item_id)
    if item.image_path:
        old = item.image_path
        item.image_path = None
        db.commit()
        delete_photo(old)
    return {"ok": True}


# ── Documents ─────────────────────────────────────────────────────────────────

@router.post("/{item_id}/documents", response_model=DocumentResponse)
async def upload_document(item_id: int, file: UploadFile = File(...), db: Session = Depends(get_db)):
    item = _get_or_404(db, item_id)
    ext = os.path.splitext(file.filename or "")[1].lower()
    if ext not in ALLOWED_DOCUMENT_EXTS:
        allowed = ", ".join(sorted(e.lstrip(".") for e in ALLOWED_DOCUMENT_EXTS))
        raise HTTPException(status_code=400, detail=f"File type not allowed. Allowed: {allowed}")
    content = await read_limited(file, MAX_DOCUMENT_BYTES)
    filename = f"{uuid.uuid4()}{ext}"
    async with aiofiles.open(os.path.join(DOCUMENT_DIR, filename), "wb") as f:
        await f.write(content)
    doc = Document(
        item_id=item.id,
        filename=filename,
        original_filename=os.path.basename(file.filename or filename)[:500],
        file_type=file.content_type,
        size=len(content),
    )
    db.add(doc)
    db.commit()
    db.refresh(doc)
    return doc


@router.get("/{item_id}/documents/{doc_id}/download")
def download_document(item_id: int, doc_id: int, db: Session = Depends(get_db)):
    doc = db.query(Document).filter(Document.id == doc_id, Document.item_id == item_id).first()
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found")
    filepath = os.path.join(DOCUMENT_DIR, doc.filename)
    if not os.path.exists(filepath):
        raise HTTPException(status_code=404, detail="File not found on disk")
    return FileResponse(filepath, filename=doc.original_filename, media_type=doc.file_type or "application/octet-stream")


@router.delete("/{item_id}/documents/{doc_id}")
def delete_document(item_id: int, doc_id: int, db: Session = Depends(get_db)):
    """Move a document to the Trash."""
    doc = db.query(Document).filter(
        Document.id == doc_id, Document.item_id == item_id, Document.deleted_at.is_(None)
    ).first()
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found")
    doc.deleted_at = datetime.utcnow()
    db.commit()
    return {"ok": True, "trashed": True}


@router.post("/{item_id}/documents/{doc_id}/restore")
def restore_document(item_id: int, doc_id: int, db: Session = Depends(get_db)):
    doc = db.query(Document).filter(Document.id == doc_id, Document.item_id == item_id).first()
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found")
    doc.deleted_at = None
    db.commit()
    return {"ok": True}


@router.delete("/{item_id}/documents/{doc_id}/purge")
def purge_document(item_id: int, doc_id: int, db: Session = Depends(get_db)):
    doc = db.query(Document).filter(
        Document.id == doc_id, Document.item_id == item_id, Document.deleted_at.isnot(None)
    ).first()
    if not doc:
        raise HTTPException(status_code=404, detail="Document is not in the Trash")
    _delete_document_file(doc)
    db.delete(doc)
    db.commit()
    return {"ok": True}

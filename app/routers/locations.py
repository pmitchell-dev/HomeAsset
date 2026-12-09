import io
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import Response
from sqlalchemy import func
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import Item, Location
from ..schemas import LocationCreate, LocationFlat, LocationNode, LocationUpdate

router = APIRouter()


def _item_counts(db: Session) -> dict[int, int]:
    rows = (
        db.query(Item.location_id, func.count(Item.id))
        .filter(Item.deleted_at.is_(None), Item.location_id.isnot(None))
        .group_by(Item.location_id)
        .all()
    )
    return dict(rows)


def _node(loc: Location, counts: dict[int, int]) -> dict:
    return {
        "id": loc.id,
        "name": loc.name,
        "description": loc.description,
        "parent_id": loc.parent_id,
        "icon": loc.icon,
        "color": loc.color,
        "item_count": counts.get(loc.id, 0),
        "children": [],
    }


def _would_cycle(db: Session, loc_id: int, new_parent_id: Optional[int]) -> bool:
    """True if making new_parent_id the parent of loc_id would loop."""
    parents = dict(db.query(Location.id, Location.parent_id).all())
    cur, seen = new_parent_id, set()
    while cur is not None and cur not in seen:
        if cur == loc_id:
            return True
        seen.add(cur)
        cur = parents.get(cur)
    return False


@router.get("", response_model=List[LocationNode])
def get_locations(db: Session = Depends(get_db)):
    counts = _item_counts(db)
    locs = db.query(Location).order_by(Location.name).all()
    nodes = {l.id: _node(l, counts) for l in locs}
    roots = []
    for l in locs:
        parent = nodes.get(l.parent_id)
        (parent["children"] if parent else roots).append(nodes[l.id])
    return roots


@router.get("/flat", response_model=List[LocationFlat])
def get_locations_flat(db: Session = Depends(get_db)):
    return db.query(Location).order_by(Location.name).all()


@router.get("/{location_id}")
def get_location(location_id: int, db: Session = Depends(get_db)):
    loc = db.get(Location, location_id)
    if not loc:
        raise HTTPException(status_code=404, detail="Location not found")
    counts = _item_counts(db)
    node = _node(loc, counts)
    node["children"] = [_node(c, counts) for c in sorted(loc.children, key=lambda c: c.name.lower())]
    return node


@router.get("/{location_id}/qr.svg")
def location_qr(location_id: int, url: str = Query(..., max_length=500), db: Session = Depends(get_db)):
    """QR code (SVG) that opens this location. The page passes its own URL so
    the code works through Cloudflare or on the LAN."""
    import segno

    if not db.get(Location, location_id):
        raise HTTPException(status_code=404, detail="Location not found")
    if not url.startswith(("http://", "https://")):
        raise HTTPException(status_code=400, detail="url must be http(s)")
    buf = io.BytesIO()
    segno.make(url, error="m").save(buf, kind="svg", scale=8, border=2, xmldecl=False)
    return Response(buf.getvalue(), media_type="image/svg+xml",
                    headers={"Cache-Control": "public, max-age=86400"})


@router.post("")
def create_location(data: LocationCreate, db: Session = Depends(get_db)):
    if data.parent_id and not db.get(Location, data.parent_id):
        raise HTTPException(status_code=404, detail="Parent location not found")
    loc = Location(**data.model_dump())
    db.add(loc)
    db.commit()
    db.refresh(loc)
    return _node(loc, {})


@router.put("/{location_id}")
def update_location(location_id: int, data: LocationUpdate, db: Session = Depends(get_db)):
    loc = db.get(Location, location_id)
    if not loc:
        raise HTTPException(status_code=404, detail="Location not found")
    changes = data.model_dump(exclude_unset=True)
    if "parent_id" in changes:
        pid = changes["parent_id"]
        if pid is not None and not db.get(Location, pid):
            raise HTTPException(status_code=404, detail="Parent location not found")
        if _would_cycle(db, location_id, pid):
            raise HTTPException(status_code=400, detail="A location can't be moved inside itself or one of its sub-locations.")
    for field, value in changes.items():
        setattr(loc, field, value)
    db.commit()
    db.refresh(loc)
    return _node(loc, _item_counts(db))


@router.delete("/{location_id}")
def delete_location(location_id: int, db: Session = Depends(get_db)):
    """Delete one location. Refuses if it still has sub-locations; items in it
    move up to the parent location (or to no location if it was top-level)."""
    loc = db.get(Location, location_id)
    if not loc:
        raise HTTPException(status_code=404, detail="Location not found")
    n_children = db.query(Location).filter(Location.parent_id == location_id).count()
    if n_children:
        raise HTTPException(
            status_code=409,
            detail=f"“{loc.name}” still has {n_children} sub-location(s). Move or delete those first.",
        )
    moved = (
        db.query(Item)
        .filter(Item.location_id == location_id)
        .update({Item.location_id: loc.parent_id}, synchronize_session=False)
    )
    db.delete(loc)
    db.commit()
    return {"ok": True, "items_moved": moved, "moved_to": loc.parent_id}

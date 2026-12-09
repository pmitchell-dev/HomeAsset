from fastapi import APIRouter, Depends, Response
from sqlalchemy import or_
from sqlalchemy.orm import Session
from typing import List, Optional

from ..database import get_db
from ..models import Category, CustomField, Item, Location, Tag
from ..schemas import ItemSummary
from .items import SUMMARY_LOAD, _parse_ids, active_items

router = APIRouter()


def _location_ids_matching(db: Session, term: str) -> set[int]:
    """Locations whose name matches, plus everything nested inside them,
    so searching "garage" finds items on Garage > Shelf A too."""
    all_locs = db.query(Location.id, Location.parent_id, Location.name).all()
    children: dict[int, list[int]] = {}
    for lid, pid, _ in all_locs:
        children.setdefault(pid, []).append(lid)
    t = term.lower()
    result: set[int] = set()
    stack = [lid for lid, _, name in all_locs if t in (name or "").lower()]
    while stack:
        lid = stack.pop()
        if lid in result:
            continue
        result.add(lid)
        stack.extend(children.get(lid, []))
    return result


@router.get("", response_model=List[ItemSummary])
def search_items(
    response: Response,
    q: Optional[str] = None,
    tag_ids: Optional[str] = None,
    location_id: Optional[int] = None,
    category_id: Optional[int] = None,
    limit: int = 100,
    offset: int = 0,
    db: Session = Depends(get_db),
):
    query = active_items(db)

    # Every word must match somewhere: name, description, serial/model,
    # notes, tags, category, location (incl. parents), or custom fields.
    for word in (q or "").split():
        like = f"%{word}%"
        loc_ids = _location_ids_matching(db, word)
        conds = [
            Item.name.ilike(like),
            Item.description.ilike(like),
            Item.serial_number.ilike(like),
            Item.model_number.ilike(like),
            Item.notes.ilike(like),
            Item.tags.any(Tag.name.ilike(like)),
            Item.category.has(Category.name.ilike(like)),
            Item.custom_fields.any(or_(CustomField.key.ilike(like), CustomField.value.ilike(like))),
        ]
        if loc_ids:
            conds.append(Item.location_id.in_(loc_ids))
        query = query.filter(or_(*conds))

    ids = _parse_ids(tag_ids)
    if ids:
        query = query.filter(Item.tags.any(Tag.id.in_(ids)))
    if location_id:
        query = query.filter(Item.location_id == location_id)
    if category_id:
        query = query.filter(Item.category_id == category_id)

    response.headers["X-Total-Count"] = str(query.count())
    return (
        query.options(*SUMMARY_LOAD)
        .order_by(Item.name, Item.id)
        .offset(max(offset, 0))
        .limit(min(max(limit, 1), 500))
        .all()
    )

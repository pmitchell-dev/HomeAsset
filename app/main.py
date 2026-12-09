import asyncio
import logging
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy.orm import Session

from .config import DOCUMENT_DIR, UPLOAD_DIR
from .database import Base, SessionLocal, engine, get_db
from .images import backfill_thumbnails_async
from .migrations import run_migrations
from .models import Category, Item, Location, Tag
from .routers import categories, items, locations, search, snapshots as snapshot_routes, tags
from .schemas import StatsResponse
from .snapshots import take_snapshot

log = logging.getLogger("homeasset")
VERSION = "1.1.0"


def _seed_data(db: Session) -> None:
    """Populate the DB with starter data on first boot."""
    if db.query(Location).count() > 0:
        return  # already seeded

    house    = Location(name="House",     icon="🏠", color="#6366f1")
    garage   = Location(name="Garage",    icon="🚗", color="#f59e0b", parent=house)
    basement = Location(name="Basement",  icon="🧱", color="#64748b", parent=house)
    living   = Location(name="Living Room", icon="🛋️", color="#10b981", parent=house)
    shelf_a  = Location(name="Shelf A",   icon="📦", color="#6366f1", parent=garage)
    shelf_b  = Location(name="Shelf B",   icon="📦", color="#6366f1", parent=garage)
    db.add_all([house, garage, basement, living, shelf_a, shelf_b])

    db.add_all([
        Category(name="Tools",       icon="🔧", color="#f59e0b"),
        Category(name="Seasonal",    icon="🌿", color="#10b981"),
        Category(name="Electronics", icon="⚡", color="#6366f1"),
        Category(name="Clothing",    icon="👕", color="#ec4899"),
        Category(name="Documents",   icon="📄", color="#64748b"),
        Category(name="Sporting",    icon="🏋️", color="#ef4444"),
    ])
    db.add_all([Tag(name=t) for t in ["fragile", "seasonal", "important", "tools", "spare", "donated"]])
    db.commit()


def _daily_housekeeping() -> None:
    take_snapshot("daily")
    db = SessionLocal()
    try:
        items.purge_expired_trash(db)
    finally:
        db.close()


async def _daily_loop():
    while True:
        await asyncio.sleep(24 * 3600)
        try:
            await asyncio.to_thread(_daily_housekeeping)
        except Exception:
            log.exception("daily housekeeping failed")


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Copy of the DB as it was before this version touched it
    take_snapshot("startup")
    Base.metadata.create_all(bind=engine)
    run_migrations(engine)
    db = SessionLocal()
    try:
        _seed_data(db)
        items.purge_expired_trash(db)
    finally:
        db.close()
    backfill_thumbnails_async()
    task = asyncio.create_task(_daily_loop())
    yield
    task.cancel()


app = FastAPI(title="HomeAsset", version=VERSION, lifespan=lifespan, redirect_slashes=False)
app.add_middleware(GZipMiddleware, minimum_size=1000)


@app.middleware("http")
async def cache_and_safety_headers(request: Request, call_next):
    response = await call_next(request)
    path = request.url.path
    if path.startswith(("/uploads/", "/documents/")):
        # Files are stored under random, never-reused names
        response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Content-Security-Policy"] = "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox"
    elif path.startswith("/static/"):
        # index.html references these with ?v=N; bump N when they change
        response.headers["Cache-Control"] = "public, max-age=604800"
    elif path.startswith("/api/"):
        response.headers.setdefault("Cache-Control", "no-store")
    return response


# ── 1. API Routers FIRST ───────────────────────────────────────────────────────
app.include_router(items.router,      prefix="/api/items",      tags=["items"])
app.include_router(locations.router,  prefix="/api/locations",  tags=["locations"])
app.include_router(categories.router, prefix="/api/categories", tags=["categories"])
app.include_router(tags.router,       prefix="/api/tags",       tags=["tags"])
app.include_router(search.router,     prefix="/api/search",     tags=["search"])
app.include_router(snapshot_routes.router, prefix="/api/snapshots", tags=["snapshots"])


@app.get("/api/health")
def health():
    return {"status": "ok", "version": VERSION}


@app.get("/api/stats", response_model=StatsResponse)
def stats(db: Session = Depends(get_db)):
    return {
        "total_items":      db.query(Item).filter(Item.deleted_at.is_(None)).count(),
        "total_locations":  db.query(Location).count(),
        "total_categories": db.query(Category).count(),
        "total_tags":       db.query(Tag).count(),
        "trash_count":      db.query(Item).filter(Item.deleted_at.isnot(None)).count(),
    }


# ── 2. Static file mounts SECOND ──────────────────────────────────────────────
app.mount("/uploads",   StaticFiles(directory=UPLOAD_DIR),   name="uploads")
app.mount("/documents", StaticFiles(directory=DOCUMENT_DIR), name="documents")
app.mount("/static",    StaticFiles(directory="app/static"), name="static")


# ── 3. SPA catch-all LAST ─────────────────────────────────────────────────────
@app.get("/sw.js")
def serve_sw():
    return FileResponse("app/static/sw.js", media_type="application/javascript",
                        headers={"Cache-Control": "no-cache"})


@app.get("/manifest.json")
def serve_manifest():
    return FileResponse("app/static/manifest.json", media_type="application/manifest+json")


@app.get("/{full_path:path}")
def serve_spa(full_path: str):
    if full_path.startswith("api/"):
        raise HTTPException(status_code=404, detail="API endpoint not found")
    return FileResponse("app/static/index.html", headers={"Cache-Control": "no-cache"})

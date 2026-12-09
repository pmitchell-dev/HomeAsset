from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel

from .. import snapshots

router = APIRouter()


class SnapshotRestore(BaseModel):
    confirm: str


@router.get("")
def list_snapshots():
    return snapshots.list_snapshots()


@router.post("")
def create_snapshot():
    name = snapshots.take_snapshot("manual")
    if not name:
        raise HTTPException(status_code=500, detail="Snapshots only work with the SQLite database.")
    return {"ok": True, "name": name}


@router.get("/{name}/download")
def download_snapshot(name: str):
    path = snapshots.snapshot_path(name)
    if not path:
        raise HTTPException(status_code=404, detail="Snapshot not found")
    return FileResponse(path, filename=name, media_type="application/vnd.sqlite3")


@router.post("/{name}/restore")
def restore_snapshot(name: str, body: SnapshotRestore):
    if body.confirm != "RESTORE":
        raise HTTPException(status_code=400, detail='Type RESTORE to confirm.')
    if not snapshots.snapshot_path(name):
        raise HTTPException(status_code=404, detail="Snapshot not found")
    safety = snapshots.restore_snapshot(name)
    # An older snapshot may predate newer columns/indexes
    from ..database import engine
    from ..migrations import run_migrations
    run_migrations(engine)
    return {"ok": True, "restored": name, "safety_snapshot": safety}

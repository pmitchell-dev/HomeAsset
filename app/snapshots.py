"""Point-in-time copies of the SQLite database.

Taken automatically on startup and before anything that changes lots of data
at once (wipe, CSV import, restore). Uses SQLite's online backup API, so the
copy is always consistent even while the app is running.

Photos and documents are not copied: they are never removed by a wipe, and a
trashed item keeps its files until it is purged.
"""
import os
import re
import sqlite3
from datetime import datetime

from .config import SNAPSHOT_DIR, SNAPSHOT_KEEP, sqlite_path
from .database import engine

_NAME_RE = re.compile(r"^homeasset_(\d{8}_\d{6})_([a-z0-9-]+)\.db$")


def take_snapshot(reason: str) -> str | None:
    src = sqlite_path()
    if not src or not os.path.exists(src):
        return None
    reason = re.sub(r"[^a-z0-9-]", "-", reason.lower())[:30] or "manual"
    stamp = datetime.utcnow().strftime("%Y%m%d_%H%M%S")
    name = f"homeasset_{stamp}_{reason}.db"
    dest = os.path.join(SNAPSHOT_DIR, name)
    n = 1
    while os.path.exists(dest):
        n += 1
        name = f"homeasset_{stamp}_{reason}-{n}.db"
        dest = os.path.join(SNAPSHOT_DIR, name)
    with sqlite3.connect(src) as s, sqlite3.connect(dest) as d:
        s.backup(d)
    _prune()
    return name


def list_snapshots() -> list[dict]:
    out = []
    for fn in os.listdir(SNAPSHOT_DIR):
        m = _NAME_RE.match(fn)
        if not m:
            continue
        p = os.path.join(SNAPSHOT_DIR, fn)
        out.append({
            "name": fn,
            "created_at": datetime.strptime(m.group(1), "%Y%m%d_%H%M%S").isoformat() + "Z",
            "reason": m.group(2),
            "size": os.path.getsize(p),
        })
    out.sort(key=lambda s: s["name"], reverse=True)
    return out


def snapshot_path(name: str) -> str | None:
    if not _NAME_RE.match(name):
        return None
    p = os.path.join(SNAPSHOT_DIR, name)
    return p if os.path.exists(p) else None


def restore_snapshot(name: str) -> str:
    """Replace the live DB with a snapshot. Takes a safety snapshot first."""
    src = snapshot_path(name)
    if not src:
        raise FileNotFoundError(name)
    safety = take_snapshot("pre-restore")
    engine.dispose()  # close pooled connections before overwriting
    with sqlite3.connect(src) as s, sqlite3.connect(sqlite_path()) as d:
        s.backup(d)
    engine.dispose()
    return safety


# How many of each kind to keep, so frequent restarts can't push out the
# copy taken right before a wipe.
_KEEP_BY_REASON = {"startup": 5, "daily": 14}


def _prune() -> None:
    seen: dict[str, int] = {}
    for s in list_snapshots():  # newest first
        kind = re.sub(r"-\d+$", "", s["reason"])
        seen[kind] = seen.get(kind, 0) + 1
        if seen[kind] > _KEEP_BY_REASON.get(kind, SNAPSHOT_KEEP):
            try:
                os.remove(os.path.join(SNAPSHOT_DIR, s["name"]))
            except OSError:
                pass

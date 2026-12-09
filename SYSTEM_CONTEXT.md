# 🏠 HomeAsset — System Context
**Last Updated:** 2026-12-09
**Type:** Docker / Python FastAPI Web App

---

## Purpose
Self-hosted home inventory management system. Tracks physical assets with hierarchical locations, photos, documents, and custom fields. Runs on local network — no cloud dependency, no in-app login (gated by Cloudflare Access).

---

## Tech Stack
| Layer | Technology |
|---|---|
| Backend | Python 3.12, FastAPI, SQLAlchemy (ORM), Uvicorn, Pillow, segno (QR) |
| Database | SQLite (single file: `/data/homeasset.db`) |
| Frontend | Vanilla HTML / CSS / JavaScript (SPA, no framework) |
| Fonts | Google Fonts — Inter |
| Container | Docker (single container, ~200MB image) |

---

## Key Files
```
app/
├── main.py          # FastAPI app, startup (migrations, snapshot, thumbnails), headers
├── config.py        # Paths and limits (env-overridable)
├── models.py        # SQLAlchemy ORM models (items/documents have deleted_at = Trash)
├── schemas.py       # Pydantic request/response schemas
├── database.py      # DB engine (SQLite WAL) and session factory
├── migrations.py    # Idempotent ALTER/INDEX upgrades for existing DBs
├── snapshots.py     # Consistent DB copies in /data/snapshots
├── images.py        # Photo validation, resize, thumbnails
└── routers/
    ├── items.py     # CRUD, Trash, bulk actions, uploads, CSV import/export, AI autofill
    ├── locations.py # Location tree, safe delete, QR codes
    ├── snapshots.py # List / take / download / restore snapshots
    ├── categories.py
    ├── tags.py
    └── search.py    # Multi-word search across fields, tags, locations
```

---

## Deployment
- **Port:** `7745` (host) → `8000` (internal Uvicorn)
- **Data volume:** `./data:/data` — persists DB, photos, documents
- **Pi deploy path:** `/home/pi/homeasset/`
- **Compose file:** managed by `homeasset-compose.yml` in pi5-scripts

```bash
docker compose up -d       # start
docker compose up -d --build  # rebuild after code changes
```

---

## Notes
- First boot auto-seeds example locations, categories, and tags
- All data lives in `./data/` — DB is in WAL mode, so back up via snapshots (or stop the container first)
- Deletes go to the Trash for 30 days (TRASH_RETENTION_DAYS); location deletes refuse if sub-locations exist
- Snapshots: startup (keep 5), daily (keep 14), before wipe/import/restore and manual (keep 30 each)
- Photos are resized to 2560px on upload; 480px WebP thumbnails in uploads/thumbs (backfilled on startup)
- Frontend assets are cached for a week: bump `?v=N` in index.html and CACHE in sw.js when they change
- Deployed by Gladstone Terraform: container is bound to 127.0.0.1:7745 and reached through Cloudflare Access
- Tags are space-separated on input; deleted tags auto-remove from all items
- CSV export includes full location path (`House > Garage > Shelf A`)
- Part of the Gladstone Hub & Spoke webhost stack

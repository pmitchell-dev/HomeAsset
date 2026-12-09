"""Paths and limits, overridable by environment variables (used by Terraform)."""
import os

DATA_DIR = os.getenv("DATA_DIR", "/data")
DATABASE_URL = os.getenv("DATABASE_URL", f"sqlite:///{DATA_DIR}/home_asset.db")

UPLOAD_DIR = os.getenv("UPLOAD_DIR", os.path.join(DATA_DIR, "uploads"))
DOCUMENT_DIR = os.getenv("DOC_DIR", os.path.join(DATA_DIR, "documents"))
THUMB_DIR = os.path.join(UPLOAD_DIR, "thumbs")
SNAPSHOT_DIR = os.getenv("SNAPSHOT_DIR", os.path.join(DATA_DIR, "snapshots"))

# Gemini proxy service used by "Finish with AI"
AI_SERVICE_URL = os.getenv("AI_SERVICE_URL", "http://192.168.50.217:5050/api/query")

# Data safety
TRASH_RETENTION_DAYS = int(os.getenv("TRASH_RETENTION_DAYS", "30"))
SNAPSHOT_KEEP = int(os.getenv("SNAPSHOT_KEEP", "30"))

# Uploads
MAX_IMAGE_BYTES = 25 * 1024 * 1024
MAX_DOCUMENT_BYTES = 50 * 1024 * 1024
IMAGE_MAX_EDGE = 2560   # stored photo, longest side in px
THUMB_MAX_EDGE = 480    # grid thumbnail
ALLOWED_DOCUMENT_EXTS = {
    ".pdf", ".txt", ".csv", ".md",
    ".jpg", ".jpeg", ".png", ".webp", ".gif", ".heic",
    ".doc", ".docx", ".xls", ".xlsx", ".odt", ".ods", ".rtf",
    ".zip",
}

for _d in (UPLOAD_DIR, DOCUMENT_DIR, THUMB_DIR, SNAPSHOT_DIR):
    os.makedirs(_d, exist_ok=True)


def sqlite_path() -> str | None:
    """Filesystem path of the SQLite DB, or None if not SQLite."""
    if not DATABASE_URL.startswith("sqlite:///"):
        return None
    return DATABASE_URL[len("sqlite:///"):]

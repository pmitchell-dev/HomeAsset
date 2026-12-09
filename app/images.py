"""Photo processing: validate, auto-rotate, shrink, and make grid thumbnails."""
import io
import logging
import os
import threading
import uuid

from fastapi import HTTPException, UploadFile
from PIL import Image, ImageOps, UnidentifiedImageError

from .config import IMAGE_MAX_EDGE, MAX_IMAGE_BYTES, THUMB_DIR, THUMB_MAX_EDGE, UPLOAD_DIR

log = logging.getLogger("homeasset.images")
Image.MAX_IMAGE_PIXELS = 80_000_000  # refuse decompression bombs


async def read_limited(file: UploadFile, limit: int) -> bytes:
    """Read an upload, refusing anything over `limit` bytes."""
    chunks, total = [], 0
    while True:
        chunk = await file.read(1024 * 1024)
        if not chunk:
            break
        total += len(chunk)
        if total > limit:
            raise HTTPException(413, f"File is too large (max {limit // (1024 * 1024)} MB).")
        chunks.append(chunk)
    return b"".join(chunks)


def save_photo(data: bytes) -> str:
    """Validate an uploaded photo and store a resized copy plus a thumbnail.

    Returns the stored filename (relative to UPLOAD_DIR).
    """
    try:
        img = Image.open(io.BytesIO(data))
        img.load()
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError):
        raise HTTPException(400, "That file isn't a photo HomeAsset can read (use JPG, PNG, WebP or GIF).")

    img = ImageOps.exif_transpose(img)
    has_alpha = img.mode in ("RGBA", "LA") or (img.mode == "P" and "transparency" in img.info)
    img = img.convert("RGBA" if has_alpha else "RGB")
    img.thumbnail((IMAGE_MAX_EDGE, IMAGE_MAX_EDGE), Image.LANCZOS)

    stem = str(uuid.uuid4())
    if has_alpha:
        filename = f"{stem}.png"
        img.save(os.path.join(UPLOAD_DIR, filename), "PNG", optimize=True)
    else:
        filename = f"{stem}.jpg"
        img.save(os.path.join(UPLOAD_DIR, filename), "JPEG", quality=88, optimize=True, progressive=True)

    _write_thumb(img, stem)
    return filename


def make_thumb_for(filename: str) -> bool:
    """Create a thumbnail for an existing stored photo. Returns True if made."""
    stem = os.path.splitext(filename)[0]
    dest = os.path.join(THUMB_DIR, f"{stem}.webp")
    if os.path.exists(dest):
        return False
    src = os.path.join(UPLOAD_DIR, filename)
    if not os.path.isfile(src):
        return False
    try:
        with Image.open(src) as img:
            img = ImageOps.exif_transpose(img)
            img = img.convert("RGBA" if img.mode in ("RGBA", "LA", "P") else "RGB")
            _write_thumb(img, stem)
        return True
    except Exception as e:  # a broken old file shouldn't stop the rest
        log.warning("thumbnail failed for %s: %s", filename, e)
        return False


def delete_photo(filename: str | None) -> None:
    if not filename:
        return
    stem = os.path.splitext(filename)[0]
    for p in (os.path.join(UPLOAD_DIR, filename), os.path.join(THUMB_DIR, f"{stem}.webp")):
        try:
            os.remove(p)
        except OSError:
            pass


def backfill_thumbnails_async() -> None:
    """Make thumbnails for photos uploaded before thumbnails existed."""
    def run():
        made = 0
        for fn in os.listdir(UPLOAD_DIR):
            if os.path.isfile(os.path.join(UPLOAD_DIR, fn)) and make_thumb_for(fn):
                made += 1
        if made:
            log.info("created %d thumbnails", made)
    threading.Thread(target=run, daemon=True, name="thumb-backfill").start()


def _write_thumb(img: Image.Image, stem: str) -> None:
    t = img.copy()
    t.thumbnail((THUMB_MAX_EDGE, THUMB_MAX_EDGE), Image.LANCZOS)
    t.save(os.path.join(THUMB_DIR, f"{stem}.webp"), "WEBP", quality=80, method=4)

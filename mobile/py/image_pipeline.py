#!/usr/bin/env python3
"""Pillow resize ladder for images we REHOST (Mapillary now; user uploads later).

Why Pillow and not sharp: the scrapers are Python and `sharp` (Node) does not
build on this Windows toolchain — see web/next.config.ts.

`process(image_bytes)` returns a dict of WEBP-encoded variants:

    thumb   <= 160 px   (list/grid)
    card    <= 480 px    (cards)
    detail  <= 1080 px   (detail view)
    original<= 1600 px   (cap; we never store full-res rehosts)

All variants are downscaled only (never upscaled), aspect-ratio preserved.
Before resizing we EXIF-auto-orient (so the pixels are upright) and then drop all
metadata on re-encode — both a privacy measure (GPS/user comments) and a size win.

Pure (bytes -> bytes), no network/disk. The R2 upload of these variants lives in
r2_store.py; the Mapillary pull that feeds them lives in mapillary_images.py. Both
are gated and deferred — this ladder is the only piece exercised in tests.
"""
import io

from PIL import Image, ImageOps

# variant name -> longest-side cap in pixels
LADDER = {
    "thumb": 160,
    "card": 480,
    "detail": 1080,
    "original": 1600,
}
WEBP_QUALITY = 82


def _normalise(image_bytes: bytes) -> Image.Image:
    """Decode, auto-orient, and pick an RGB/RGBA mode (metadata is dropped here)."""
    img = Image.open(io.BytesIO(image_bytes))
    img = ImageOps.exif_transpose(img)  # apply orientation, then it's gone
    if img.mode in ("RGBA", "LA", "PA") or (img.mode == "P" and "transparency" in img.info):
        return img.convert("RGBA")
    return img.convert("RGB")


def _variant(base: Image.Image, longest: int, quality: int) -> bytes:
    im = base.copy()
    im.thumbnail((longest, longest), Image.LANCZOS)  # shrink-only, keeps aspect
    buf = io.BytesIO()
    # no exif/icc passed -> metadata stripped; method=6 = best compression
    im.save(buf, format="WEBP", quality=quality, method=6)
    return buf.getvalue()


def process(image_bytes: bytes, ladder: dict = LADDER, quality: int = WEBP_QUALITY) -> dict:
    """Image bytes -> {variant_name: webp_bytes} for every rung in the ladder."""
    base = _normalise(image_bytes)
    return {name: _variant(base, longest, quality) for name, longest in ladder.items()}

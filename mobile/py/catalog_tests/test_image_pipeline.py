"""Tests for image_pipeline.process — the Pillow resize ladder for rehosted bytes.

Pure (bytes -> bytes), so it runs offline. Used by the (deferred) Mapillary
rehost path; the R2 write + Mapillary pull are gated and not exercised here.
"""
import io

import pytest

PIL = pytest.importorskip("PIL")
from PIL import Image  # noqa: E402

import image_pipeline as ip  # noqa: E402


def _img_bytes(w, h, mode="RGB", fmt="PNG", exif=None):
    img = Image.new(mode, (w, h), (120, 30, 30) if mode == "RGB" else (120, 30, 30, 255))
    buf = io.BytesIO()
    if exif is not None:
        img.save(buf, format=fmt, exif=exif)
    else:
        img.save(buf, format=fmt)
    return buf.getvalue()


def _open(b):
    return Image.open(io.BytesIO(b))


def test_returns_full_ladder_as_webp():
    out = ip.process(_img_bytes(2000, 1500))
    assert set(out) == {"thumb", "card", "detail", "original"}
    for b in out.values():
        assert _open(b).format == "WEBP"


def test_each_variant_capped_to_its_longest_side():
    out = ip.process(_img_bytes(2000, 1500))
    assert max(_open(out["thumb"]).size) <= 160
    assert max(_open(out["card"]).size) <= 480
    assert max(_open(out["detail"]).size) <= 1080
    assert max(_open(out["original"]).size) <= 1600


def test_aspect_ratio_preserved():
    out = ip.process(_img_bytes(2000, 1000))  # 2:1
    w, h = _open(out["card"]).size
    assert abs((w / h) - 2.0) < 0.05


def test_never_upscales_small_input():
    out = ip.process(_img_bytes(100, 80))
    # every variant stays at the source size, not enlarged to the ladder cap
    for b in out.values():
        assert _open(b).size == (100, 80)


def test_strips_exif():
    exif = Image.Exif()
    exif[0x9286] = "secret user comment"  # UserComment
    out = ip.process(_img_bytes(800, 600, fmt="JPEG", exif=exif))
    assert not _open(out["original"]).getexif()


def test_auto_orients_then_drops_orientation():
    exif = Image.Exif()
    exif[274] = 6  # Orientation = rotate 90deg; 200x100 displays as 100x200
    out = ip.process(_img_bytes(200, 100, fmt="JPEG", exif=exif))
    assert _open(out["original"]).size == (100, 200)


def test_preserves_alpha_for_transparent_source():
    # genuinely transparent source (alpha 0) -> webp must keep the alpha channel
    # (a fully-opaque RGBA would correctly collapse to RGB, so test real transparency)
    img = Image.new("RGBA", (300, 300), (120, 30, 30, 0))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    out = ip.process(buf.getvalue())
    assert _open(out["card"]).mode in ("RGBA", "LA")

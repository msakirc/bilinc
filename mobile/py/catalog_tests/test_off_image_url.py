"""Tests for off-products.build_image_url().

OFF serves *selected* images (front_tr, ingredients_en, ...) only at a
revisioned path `{key}.{rev}.400.jpg`; *raw* numeric uploads are served at
`{key}.400.jpg` with no revision. The old builder emitted `{key}.400.jpg`
for the selected keys it picked -> 404 in the wild. These tests pin the fix.

off-products.py has a dash in its name (not importable as a module), so we
load it by file path.
"""
import importlib.util
import pathlib

import pytest

_PY = pathlib.Path(__file__).resolve().parent.parent / "off-products.py"
_spec = importlib.util.spec_from_file_location("off_products", _PY)
off = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(off)


def _img(key, rev, imgid=0):
    return {"key": key, "rev": rev, "imgid": imgid}


BASE = "https://images.openfoodfacts.org/images/products"


def test_selected_image_includes_revision():
    # Örnek müsli: front_tr rev 11 -> must be front_tr.11.400.jpg (not front_tr.400.jpg)
    url = off.build_image_url("8690526019949", [_img("front_tr", 11)])
    assert url == f"{BASE}/869/052/601/9949/front_tr.11.400.jpg"


def test_prefers_turkish_front():
    imgs = [_img("front_en", 3), _img("front_fr", 7), _img("front_tr", 11)]
    url = off.build_image_url("8690526019949", imgs)
    assert "front_tr.11.400.jpg" in url


def test_falls_back_to_english_front_then_any_front():
    assert "front_en.5.400.jpg" in off.build_image_url(
        "8690526019949", [_img("front_en", 5), _img("front_de", 2)]
    )
    # no en either -> any front (sorted)
    assert "front_de.2.400.jpg" in off.build_image_url(
        "8690526019949", [_img("front_de", 2)]
    )


def test_float_revision_is_coerced_to_int():
    # pandas turns the int32 rev column to float when nulls exist -> rev = 14.0;
    # the path must be front_en.14.400.jpg, never front_en.14.0.400.jpg
    url = off.build_image_url("8690526019949", [_img("front_tr", 14.0)])
    assert url == f"{BASE}/869/052/601/9949/front_tr.14.400.jpg"


def test_numeric_raw_upload_has_no_revision():
    # raw numeric keys are served without a revision segment
    url = off.build_image_url("8690526019949", [_img("1", 9, imgid=1)])
    assert url == f"{BASE}/869/052/601/9949/1.400.jpg"


def test_ean8_barcode_uses_unsplit_path():
    # 8-digit EAN-8 path is the raw digits, NOT zero-padded to 13 and split
    url = off.build_image_url("20066212", [_img("front_tr", 4)])
    assert url == f"{BASE}/20066212/front_tr.4.400.jpg"


def test_short_ean13_is_left_padded():
    url = off.build_image_url("123456789012", [_img("1", 1, imgid=1)])
    assert url == f"{BASE}/012/345/678/9012/1.400.jpg"


def test_default_image_base_is_food_host():
    assert off.build_image_url("8690526019949", [_img("1", 1, imgid=1)]).startswith(
        "https://images.openfoodfacts.org/images/products/"
    )


def test_image_base_override_for_beauty():
    url = off.build_image_url(
        "3600542572934", [_img("front_tr", 7)],
        image_base="https://images.openbeautyfacts.org",
    )
    assert url == (
        "https://images.openbeautyfacts.org/images/products/360/054/257/2934/front_tr.7.400.jpg"
    )


@pytest.mark.parametrize("imgs", [None, [], [{}], "garbage"])
def test_no_images_returns_empty(imgs):
    assert off.build_image_url("8690526019949", imgs) == ""


def test_none_code_returns_empty():
    assert off.build_image_url(None, [_img("front_tr", 1)]) == ""

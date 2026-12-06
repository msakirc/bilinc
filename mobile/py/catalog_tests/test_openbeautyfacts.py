"""Open Beauty Facts: image_url must land in attrs (serving reads attrs.image_url).

A public.image_url is silently dropped by catalog_serving — same bug class fixed
in openproductsfacts. to_records is pure, so this tests offline.
"""
import openbeautyfacts as obf


def _product(**over):
    p = {"barcode": "8690000000001", "name": "Nemlendirici Krem", "brand": "Acme",
         "categories": "cosmetics",
         "image_url": "https://images.openbeautyfacts.org/images/products/869/000/000/0001/front_tr.3.400.jpg"}
    p.update(over)
    return p


def test_image_url_goes_to_attrs_not_public():
    rec = obf.to_records([_product()])[0]
    assert rec["attrs"]["image_url"].endswith("front_tr.3.400.jpg")
    assert "image_url" not in (rec.get("public") or {})


def test_no_image_means_no_image_url_key():
    rec = obf.to_records([_product(image_url="")])[0]
    assert "image_url" not in rec["attrs"]


def test_gtin_strong_key_preserved():
    rec = obf.to_records([_product()])[0]
    assert rec["keys"]["gtin"] == "8690000000001"

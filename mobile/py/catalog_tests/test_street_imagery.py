"""Tests for street_imagery — provider-agnostic street-level rehost foundation.

All street providers (Mapillary/KartaView/Panoramax) share the same loop: find an
image near a business's lat/lon, download bytes (URLs expire), run the Pillow
ladder, store variants in R2, emit a serving photos[] entry with attribution. Only
the per-provider adapter differs. Network/R2 are injectable so this tests offline.
"""
import pytest

import street_imagery as si


class _FakeProvider:
    name = "testcam"

    def search(self, lat, lon):
        return [{"id": "img1"}] if lat is not None else []

    def image_bytes(self, img):
        return b"FAKEBYTES" if img.get("id") else b""

    def attribution(self, img):
        return "© Test contributors, CC-BY-SA 4.0"


def _fake_processor(b):
    return {"thumb": b, "card": b, "detail": b, "original": b}


def _fake_r2(entity_id, variants):
    return {k: f"https://img.bilinc.net/catalog/{entity_id}/{k}.webp" for k in variants}


def test_to_photo_prefers_card_and_sets_source_attribution():
    p = si.to_photo({"thumb": "t", "card": "c"}, source="kartaview", attribution="© X")
    assert p == {"url": "c", "primary": False, "source": "kartaview", "attribution": "© X"}


def test_to_photo_fallback_and_empty():
    assert si.to_photo({"original": "o"}, source="x", attribution="y")["url"] == "o"
    assert si.to_photo({}, source="x", attribution="y") == {}


def test_rehost_one_chains_processor_then_r2():
    urls = si.rehost_one(b"BYTES", "ent1", processor=_fake_processor, r2_put=_fake_r2)
    assert urls["card"] == "https://img.bilinc.net/catalog/ent1/card.webp"


def test_enrich_refuses_without_write():
    with pytest.raises(SystemExit):
        si.enrich(_FakeProvider(), [{"id": "e1", "lat": 1, "lon": 2}], write=False)


def test_enrich_builds_photo_per_business_with_image():
    businesses = [
        {"id": "e1", "lat": 41.0, "lon": 29.0},
        {"id": "e2", "lat": None, "lon": None},   # no geo -> provider returns nothing
    ]
    out = si.enrich(_FakeProvider(), businesses, write=True,
                    processor=_fake_processor, r2_put=_fake_r2)
    assert set(out) == {"e1"}
    assert out["e1"]["source"] == "testcam"
    assert out["e1"]["primary"] is True
    assert out["e1"]["url"].endswith("/e1/card.webp")
    assert "CC-BY-SA" in out["e1"]["attribution"]


def test_enrich_skips_provider_with_no_bytes():
    class _NoBytes(_FakeProvider):
        def image_bytes(self, img):
            return b""
    out = si.enrich(_NoBytes(), [{"id": "e1", "lat": 1.0, "lon": 2.0}], write=True,
                    processor=_fake_processor, r2_put=_fake_r2)
    assert out == {}

"""Tests for kartaview_images — KartaView street-level storefront image adapter.

KartaView (formerly OpenStreetCam) exposes a documented nearby-photos endpoint
(POST /1.0/list/nearby-photos/ on api.kartaview.org) taking lat/lng/radius and
returning a `currentPageItems` list of photo records. Photos are CC BY-SA 4.0 and
require credit + a link back; image URLs are served from KartaView storage.

This adapter plugs into the provider-agnostic `street_imagery.enrich` loop. Only the
PURE parts are tested here: the request-param builder, the response->record parser
(best-image selection, distance sort, skips), URL normalisation, attribution, and
the provider methods via INJECTED fetch/download deps — so everything runs offline
with zero network/spend. The real HTTP calls sit behind injectable hooks that the
tests never exercise.
"""
import pytest

import kartaview_images as kv
import street_imagery as si


# --- a realistic nearby-photos payload, built from the documented API shapes ----
# Mixes the legacy 1.0 list shape (name / lth_name / th_name = full URLs) with the
# newer photo-object shape (fileurlProc / fileurl / fileurlLTh / fileurlTh).
def _payload():
    return {
        "status": {"apiCode": 600, "httpCode": 200, "httpMessage": "Success"},
        "currentPageItems": [
            {  # newer shape, processed full image present; nearer (sorts first)
                "id": 222,
                "sequence_id": 99,
                "sequence_index": 7,
                "lat": "41.00123",
                "lng": "29.01987",
                "username": "ayse",
                "distance": "3.0",
                "fileurl": "http://storage9.kartaview.org/files/photo/raw/222.jpg",
                "fileurlProc": "http://storage9.kartaview.org/files/photo/proc/222.jpg",
                "fileurlLTh": "http://storage9.kartaview.org/files/photo/lth/222.jpg",
                "fileurlTh": "http://storage9.kartaview.org/files/photo/th/222.jpg",
            },
            {  # legacy shape, full-size URL in `name`; farther
                "id": 111,
                "sequence_id": 50,
                "sequence_index": 3,
                "lat": "41.00111",
                "lng": "29.01900",
                "username": "mehmet",
                "distance": "12.5",
                "name": "https://storage6.kartaview.org/files/photo/proc/111.jpg",
                "lth_name": "https://storage6.kartaview.org/files/photo/lth/111.jpg",
                "th_name": "https://storage6.kartaview.org/files/photo/th/111.jpg",
            },
            {  # only a small thumbnail available -> still usable
                "id": 333,
                "lat": "41.0",
                "lng": "29.0",
                "distance": "30.0",
                "th_name": "https://storage6.kartaview.org/files/photo/th/333.jpg",
            },
            {  # no image fields at all -> skipped
                "id": 444,
                "lat": "41.0",
                "lng": "29.0",
                "distance": "1.0",
            },
        ],
        "totalFilteredItems": ["3"],
    }


# --- request param builder ------------------------------------------------------
def test_nearby_params_maps_lon_to_lng_and_carries_radius():
    p = kv.nearby_params(41.0, 29.0, radius_m=25)
    assert p["lat"] == 41.0
    assert p["lng"] == 29.0          # provider speaks "lng", caller speaks lon
    assert "lon" not in p
    assert p["radius"] == 25
    assert int(p["page"]) == 1       # pagination starts at 1


def test_nearby_params_uses_default_radius():
    p = kv.nearby_params(1.0, 2.0)
    assert p["radius"] == kv.DEFAULT_RADIUS_M


# --- URL normalisation ----------------------------------------------------------
def test_abs_url_forces_https_on_absolute():
    assert kv._abs_url("http://storage9.kartaview.org/x.jpg") == (
        "https://storage9.kartaview.org/x.jpg"
    )
    assert kv._abs_url("https://storage9.kartaview.org/x.jpg") == (
        "https://storage9.kartaview.org/x.jpg"
    )


def test_abs_url_prefixes_relative_path_with_storage_base():
    out = kv._abs_url("files/photo/proc/9.jpg")
    assert out == f"{kv.STORAGE_BASE}/files/photo/proc/9.jpg"
    assert out.startswith("https://")


def test_abs_url_empty_returns_empty():
    assert kv._abs_url("") == ""
    assert kv._abs_url(None) == ""


# --- best-image selection -------------------------------------------------------
def test_best_image_prefers_processed_full_over_raw_and_thumbs():
    rec = {
        "fileurl": "http://h/raw.jpg",
        "fileurlProc": "http://h/proc.jpg",
        "fileurlLTh": "http://h/lth.jpg",
        "fileurlTh": "http://h/th.jpg",
    }
    # processed full-size wins (privacy: faces/plates blurred), https-forced
    assert kv.best_image_url(rec) == "https://h/proc.jpg"


def test_best_image_legacy_name_is_full_size():
    rec = {
        "name": "https://h/full.jpg",
        "lth_name": "https://h/lth.jpg",
        "th_name": "https://h/th.jpg",
    }
    assert kv.best_image_url(rec) == "https://h/full.jpg"


def test_best_image_falls_back_to_thumbnail():
    assert kv.best_image_url({"th_name": "https://h/th.jpg"}) == "https://h/th.jpg"


def test_best_image_none_returns_empty():
    assert kv.best_image_url({"id": 1, "lat": "41"}) == ""


# --- response parser ------------------------------------------------------------
def test_parse_nearby_returns_records_with_image_urls():
    recs = kv.parse_nearby(_payload())
    # 4 raw items, one (444) has no image -> 3 usable
    assert len(recs) == 3
    assert all(r["image_url"] for r in recs)


def test_parse_nearby_sorts_nearest_first():
    recs = kv.parse_nearby(_payload())
    ids = [r["id"] for r in recs]
    # by distance: 222(3.0) < 111(12.5) < 333(30.0); 444 dropped (no image)
    assert ids == [222, 111, 333]
    # nearest record exposes the processed full image, normalised to https
    assert recs[0]["image_url"] == "https://storage9.kartaview.org/files/photo/proc/222.jpg"
    assert recs[0]["username"] == "ayse"


def test_parse_nearby_empty_envelope():
    assert kv.parse_nearby({}) == []
    assert kv.parse_nearby({"currentPageItems": []}) == []
    assert kv.parse_nearby(None) == []


# --- attribution (mandatory CC BY-SA credit + link back) ------------------------
def test_attribution_includes_username_license_and_link():
    a = kv.attribution({"username": "ayse"})
    assert "ayse" in a
    assert "CC BY-SA" in a
    assert "kartaview.org" in a
    assert "KartaView" in a


def test_attribution_without_username_still_credits_kartaview():
    a = kv.attribution({})
    assert "KartaView" in a
    assert "CC BY-SA" in a
    assert "kartaview.org" in a


# --- provider methods (injected deps -> offline) --------------------------------
def test_name_is_kartaview():
    assert kv.KartaViewProvider().name == "kartaview"


def test_search_returns_empty_when_lat_none_without_fetching():
    calls = []
    p = kv.KartaViewProvider(fetch=lambda *a, **k: calls.append(a) or _payload())
    assert p.search(None, None) == []
    assert calls == []               # short-circuits before any network


def test_search_uses_injected_fetcher_and_parses():
    seen = {}

    def fake_fetch(lat, lon, radius):
        seen.update(lat=lat, lon=lon, radius=radius)
        return _payload()

    p = kv.KartaViewProvider(fetch=fake_fetch, radius_m=40)
    recs = p.search(41.0, 29.0)
    assert seen == {"lat": 41.0, "lon": 29.0, "radius": 40}
    assert [r["id"] for r in recs] == [222, 111, 333]


def test_image_bytes_downloads_best_url_via_injected_getter():
    got = {}

    def fake_get(url):
        got["url"] = url
        return b"JPEGDATA"

    p = kv.KartaViewProvider(http_get=fake_get)
    rec = kv.parse_nearby(_payload())[0]
    assert p.image_bytes(rec) == b"JPEGDATA"
    assert got["url"] == "https://storage9.kartaview.org/files/photo/proc/222.jpg"


def test_image_bytes_empty_when_no_url():
    p = kv.KartaViewProvider(http_get=lambda u: b"X")
    assert p.image_bytes({"id": 1}) == b""


def test_image_bytes_returns_empty_on_download_error():
    def boom(url):
        raise RuntimeError("network down")

    p = kv.KartaViewProvider(http_get=boom)
    rec = kv.parse_nearby(_payload())[0]
    assert p.image_bytes(rec) == b""


def test_provider_attribution_delegates_to_module_helper():
    p = kv.KartaViewProvider()
    a = p.attribution({"username": "mehmet"})
    assert "mehmet" in a and "CC BY-SA" in a


# --- integration with the shared street_imagery.enrich loop ---------------------
def test_enrich_builds_kartaview_photo_per_business():
    def fake_fetch(lat, lon, radius):
        return _payload()

    def fake_get(url):
        return b"IMG:" + url.encode()

    provider = kv.KartaViewProvider(fetch=fake_fetch, http_get=fake_get)
    businesses = [
        {"id": "e1", "lat": 41.0, "lon": 29.0},
        {"id": "e2", "lat": None, "lon": None},   # no geo -> nothing
    ]

    def fake_processor(b):
        return {"thumb": b, "card": b, "detail": b, "original": b}

    def fake_r2(entity_id, variants):
        return {k: f"https://img.bilinc.net/catalog/{entity_id}/{k}.webp" for k in variants}

    out = si.enrich(provider, businesses, write=True,
                    processor=fake_processor, r2_put=fake_r2)

    assert set(out) == {"e1"}
    assert out["e1"]["source"] == "kartaview"
    assert out["e1"]["primary"] is True
    assert out["e1"]["url"].endswith("/e1/card.webp")
    assert "CC BY-SA" in out["e1"]["attribution"]
    assert "kartaview.org" in out["e1"]["attribution"]


# --- main() gating --------------------------------------------------------------
def test_main_refuses_without_write():
    # no --write -> street_imagery.enrich raises SystemExit (no network/spend)
    with pytest.raises(SystemExit):
        kv.main([])


def test_main_with_write_calls_enrich_with_write_true():
    captured = {}

    def spy_enrich(provider, businesses, *, write=False, **kw):
        captured["write"] = write
        captured["name"] = provider.name
        return {}

    orig = kv.street_imagery.enrich
    kv.street_imagery.enrich = spy_enrich
    try:
        kv.main(["--write"])
    finally:
        kv.street_imagery.enrich = orig

    assert captured["write"] is True
    assert captured["name"] == "kartaview"

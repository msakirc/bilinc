"""Tests for panoramax_images — Panoramax STAC street-level rehost adapter.

Panoramax exposes a STAC API (`/api/search?bbox=minLon,minLat,maxLon,maxLat`)
returning GeoJSON Features whose `assets` carry hd/sd/thumb JPEG hrefs and whose
`properties` carry datetime + a per-item `license` (often `etalab-2.0` or
CC-BY-SA 4.0) + `geovisio:producer`. This adapter plugs into the shared
`street_imagery` loop. The pure parts (bbox builder, STAC item parser, asset
picker, attribution) plus the provider plumbing are unit-tested offline with an
injected fetcher/downloader and a realistic STAC fixture — NO network is hit.
"""
import math

import pytest

import panoramax_images as px
import street_imagery as si


# --- realistic STAC fixture builders (mirrors api.panoramax.xyz item shape) ---

def _feature(fid, *, hd=None, sd=None, thumb=None, license=None, producer=None,
             coords=(2.35, 48.85), providers=None,
             dt="2021-06-01T10:00:00+00:00"):
    assets = {}
    if hd:
        assets["hd"] = {"href": hd, "type": "image/jpeg", "roles": ["data"],
                        "title": "HD picture"}
    if sd:
        assets["sd"] = {"href": sd, "type": "image/jpeg", "roles": ["visual"]}
    if thumb:
        assets["thumb"] = {"href": thumb, "type": "image/jpeg",
                           "roles": ["thumbnail"]}
    props = {"datetime": dt}
    if license is not None:
        props["license"] = license
    if producer is not None:
        props["geovisio:producer"] = producer
    feat = {
        "type": "Feature",
        "id": fid,
        "collection": "seq1",
        "geometry": {"type": "Point", "coordinates": list(coords)},
        "properties": props,
        "assets": assets,
    }
    if providers is not None:
        feat["providers"] = providers
    return feat


def _fc(*feats):
    return {"type": "FeatureCollection", "features": list(feats)}


def _full_feature(fid="img1", coords=(2.35, 48.85), license="etalab-2.0",
                  producer="geovelo"):
    return _feature(
        fid,
        hd=f"https://store/main/{fid}.jpg",
        sd=f"https://store/derivates/{fid}/sd.jpg",
        thumb=f"https://store/derivates/{fid}/thumb.jpg",
        license=license, producer=producer, coords=coords,
    )


# --- bbox builder ---------------------------------------------------------

def test_bbox_is_min_lon_lat_max_lon_lat_ordered():
    minlon, minlat, maxlon, maxlat = px.bbox(48.85, 2.35, 30)
    assert minlon < 2.35 < maxlon
    assert minlat < 48.85 < maxlat


def test_bbox_at_equator_is_square_in_degrees():
    minlon, minlat, maxlon, maxlat = px.bbox(0.0, 0.0, 111_320.0)
    # 111_320 m ~= 1 degree of latitude; at the equator lon scaling is 1:1
    assert minlat == pytest.approx(-1.0, abs=1e-3)
    assert maxlat == pytest.approx(1.0, abs=1e-3)
    assert minlon == pytest.approx(-1.0, abs=1e-3)
    assert maxlon == pytest.approx(1.0, abs=1e-3)


def test_bbox_lon_span_widens_with_latitude():
    # at 60 deg, cos = 0.5, so the lon span is ~2x the lat span
    minlon, minlat, maxlon, maxlat = px.bbox(60.0, 30.0, 1000.0)
    lat_span = maxlat - minlat
    lon_span = maxlon - minlon
    assert lon_span == pytest.approx(2 * lat_span, rel=1e-2)


def test_bbox_str_is_four_comma_separated_numbers():
    s = px.bbox_str(48.85, 2.35, 30)
    parts = s.split(",")
    assert len(parts) == 4
    assert all(float(p) for p in parts)  # all parse as floats, none zero here


# --- STAC item parser -----------------------------------------------------

def test_parse_items_extracts_assets_license_producer():
    items = px.parse_items(_fc(_full_feature("a1")))
    assert len(items) == 1
    rec = items[0]
    assert rec["id"] == "a1"
    assert rec["assets"]["hd"] == "https://store/main/a1.jpg"
    assert rec["assets"]["sd"] == "https://store/derivates/a1/sd.jpg"
    assert rec["assets"]["thumb"] == "https://store/derivates/a1/thumb.jpg"
    assert rec["license"] == "etalab-2.0"
    assert rec["producer"] == "geovelo"


def test_parse_items_skips_features_without_image_assets():
    naked = _feature("nope", coords=(2.0, 48.0))  # no hd/sd/thumb
    items = px.parse_items(_fc(naked, _full_feature("ok")))
    assert [i["id"] for i in items] == ["ok"]


def test_parse_items_reads_producer_from_providers_when_property_absent():
    feat = _feature(
        "p1", hd="https://store/p1.jpg",
        providers=[{"name": "ville de Paris", "roles": ["producer"]},
                   {"name": "host-co", "roles": ["host"]}],
    )
    rec = px.parse_items(_fc(feat))[0]
    assert rec["producer"] == "ville de Paris"


def test_parse_items_handles_empty_or_missing_input():
    assert px.parse_items(None) == []
    assert px.parse_items({}) == []
    assert px.parse_items({"features": []}) == []


# --- best asset picker (hd > sd > thumb) ----------------------------------

def test_best_asset_prefers_hd_then_sd_then_thumb():
    assert px.best_asset_href({"assets": {"hd": "H", "sd": "S", "thumb": "T"}}) == "H"
    assert px.best_asset_href({"assets": {"sd": "S", "thumb": "T"}}) == "S"
    assert px.best_asset_href({"assets": {"thumb": "T"}}) == "T"


def test_best_asset_empty_when_no_assets():
    assert px.best_asset_href({"assets": {}}) == ""
    assert px.best_asset_href({}) == ""


# --- attribution (reads the per-item license) -----------------------------

def test_attribution_reads_item_etalab_license():
    rec = px.parse_items(_fc(_full_feature("a", license="etalab-2.0",
                                           producer="geovelo")))[0]
    attr = px.build_attribution(rec)
    assert "Etalab" in attr
    assert "geovelo" in attr
    assert "Panoramax" in attr
    assert "panoramax" in attr.lower() and "://" in attr  # carries a link


def test_attribution_reads_cc_by_sa_item_license():
    rec = px.parse_items(_fc(_full_feature("a", license="CC-BY-SA-4.0")))[0]
    assert "CC-BY-SA 4.0" in px.build_attribution(rec)


def test_attribution_defaults_to_cc_by_sa_when_no_license():
    rec = px.parse_items(_fc(_feature("a", hd="https://store/a.jpg")))[0]
    attr = px.build_attribution(rec)
    assert px.DEFAULT_LICENSE in attr
    assert "Panoramax" in attr


def test_attribution_always_credits_and_links_even_without_producer():
    rec = px.parse_items(_fc(_feature("a", hd="https://store/a.jpg")))[0]
    attr = px.build_attribution(rec)
    assert "Panoramax" in attr
    assert "panoramax.xyz" in attr


# --- provider.search (injected fetcher, offline) --------------------------

def _capturing_fetch(fc):
    calls = {}

    def _fetch(url, params=None):
        calls["url"] = url
        calls["params"] = params
        return fc

    return _fetch, calls


def test_search_returns_empty_when_lat_is_none_without_fetching():
    def _boom(url, params=None):  # must NOT be called
        raise AssertionError("fetch should not run when lat is None")

    p = px.PanoramaxProvider(fetch=_boom)
    assert p.search(None, None) == []
    assert p.search(None, 2.35) == []


def test_search_builds_bbox_query_against_search_endpoint():
    fetch, calls = _capturing_fetch(_fc(_full_feature("a1")))
    p = px.PanoramaxProvider(base="https://api.panoramax.xyz", fetch=fetch,
                             limit=7)
    items = p.search(48.85, 2.35)
    assert calls["url"].endswith(px.SEARCH_PATH)
    assert "bbox" in calls["params"]
    assert len(calls["params"]["bbox"].split(",")) == 4
    assert calls["params"]["limit"] == 7
    assert items and items[0]["id"] == "a1"


def test_search_returns_empty_on_no_features():
    fetch, _ = _capturing_fetch(_fc())
    p = px.PanoramaxProvider(fetch=fetch)
    assert p.search(48.85, 2.35) == []


def test_search_sorts_nearest_first():
    near = _full_feature("near", coords=(2.3501, 48.8501))
    far = _full_feature("far", coords=(2.40, 48.90))
    fetch, _ = _capturing_fetch(_fc(far, near))  # far listed first in API order
    p = px.PanoramaxProvider(fetch=fetch)
    items = p.search(48.85, 2.35)
    assert [i["id"] for i in items] == ["near", "far"]


def test_search_swallows_fetch_errors():
    def _fetch(url, params=None):
        raise RuntimeError("network down")

    p = px.PanoramaxProvider(fetch=_fetch)
    assert p.search(48.85, 2.35) == []


# --- provider.image_bytes (injected downloader, offline) ------------------

def test_image_bytes_downloads_best_asset():
    seen = {}

    def _download(href):
        seen["href"] = href
        return b"JPEGDATA"

    p = px.PanoramaxProvider(download=_download)
    img = px.parse_items(_fc(_full_feature("a")))[0]
    assert p.image_bytes(img) == b"JPEGDATA"
    assert seen["href"] == "https://store/main/a.jpg"  # the hd asset


def test_image_bytes_empty_when_no_asset():
    p = px.PanoramaxProvider(download=lambda href: b"X")
    assert p.image_bytes({"assets": {}}) == b""


def test_image_bytes_swallows_download_errors():
    def _download(href):
        raise IOError("expired url")

    p = px.PanoramaxProvider(download=_download)
    img = px.parse_items(_fc(_full_feature("a")))[0]
    assert p.image_bytes(img) == b""


# --- provider identity + enrich integration -------------------------------

def test_provider_name_is_panoramax():
    assert px.PanoramaxProvider().name == "panoramax"
    assert si  # adapter targets the shared foundation


def _fake_processor(b):
    return {"thumb": b, "card": b, "detail": b, "original": b}


def _fake_r2(entity_id, variants):
    return {k: f"https://img.bilinc.net/catalog/{entity_id}/{k}.webp"
            for k in variants}


def test_enrich_integration_builds_panoramax_photo():
    fetch, _ = _capturing_fetch(_fc(_full_feature("a1", license="etalab-2.0",
                                                  producer="geovelo")))
    p = px.PanoramaxProvider(fetch=fetch, download=lambda href: b"JPEGDATA")
    businesses = [
        {"id": "ENTITY#x", "lat": 48.85, "lon": 2.35},
        {"id": "ENTITY#y", "lat": None, "lon": None},  # no geo -> skipped
    ]
    out = si.enrich(p, businesses, write=True,
                    processor=_fake_processor, r2_put=_fake_r2)
    assert set(out) == {"ENTITY#x"}
    photo = out["ENTITY#x"]
    assert photo["source"] == "panoramax"
    assert photo["primary"] is True
    assert photo["url"].endswith("/ENTITY#x/card.webp")
    assert "Etalab" in photo["attribution"]
    assert "Panoramax" in photo["attribution"]


def test_enrich_refuses_without_write():
    p = px.PanoramaxProvider(fetch=lambda u, params=None: _fc(),
                             download=lambda href: b"")
    with pytest.raises(SystemExit):
        si.enrich(p, [{"id": "e1", "lat": 1.0, "lon": 2.0}], write=False)

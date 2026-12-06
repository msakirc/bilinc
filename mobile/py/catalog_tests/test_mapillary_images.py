"""Tests for mapillary_images — the Mapillary `Provider` adapter for street_imagery.

Mapillary = street-level storefront photos (the only legal way to seed business
images before users crowdsource). The photo-building now lives in
street_imagery.to_photo; this suite tests the PARTS the adapter owns:

  * build_bbox        — tiny lon/lat box around a point (Graph API constraint)
  * parse_images      — Graph API JSON -> image records (largest thumb, geo, pano skip)
  * MapillaryProvider.attribution — mandatory CC BY-SA 4.0 credit + link back
  * MapillaryProvider.search      — bbox -> injected fetcher -> parsed records
  * MapillaryProvider.image_bytes — download via injected downloader, b"" on failure
  * enrich integration            — provider -> street_imagery.enrich with fake deps

All network sits behind injected `fetch`/`download`, so nothing here touches the
wire, needs a token, or spends. Fixtures mirror the real Graph API response shape.
"""
import pytest

import mapillary_images as mi


# --- realistic Graph API fixture (https://graph.mapillary.com/images?...) ---
# Shape per docs: {"data": [{id, thumb_*_url, captured_at, geometry(GeoJSON Point),
# compass_angle, is_pano}, ...]}. thumb URLs carry expiring signature query params.
def _img(img_id, *, t2048=None, t1024=None, captured=1609459200000,
         lon=28.9784, lat=41.0082, compass=270.5, is_pano=False):
    rec = {
        "id": img_id,
        "captured_at": captured,
        "geometry": {"type": "Point", "coordinates": [lon, lat]},
        "compass_angle": compass,
        "is_pano": is_pano,
    }
    if t2048 is not None:
        rec["thumb_2048_url"] = t2048
    if t1024 is not None:
        rec["thumb_1024_url"] = t1024
    return rec


def _resp(*imgs):
    return {"data": list(imgs)}


_SIGNED = ("https://scontent.mapillary.com/498763468214154/2048.jpg"
           "?stp=s2048x1536&oh=00_AfDEADBEEF&oe=66ABCD12")


# ----------------------------- build_bbox -----------------------------
def test_build_bbox_returns_minlon_minlat_maxlon_maxlat_order():
    lat, lon = 41.0082, 28.9784
    minlon, minlat, maxlon, maxlat = mi.build_bbox(lat, lon, radius_m=30)
    assert minlon < lon < maxlon
    assert minlat < lat < maxlat


def test_build_bbox_is_small_enough_for_graph_api():
    # Graph API requires the bbox area to be < 0.01 degrees square.
    minlon, minlat, maxlon, maxlat = mi.build_bbox(41.0082, 28.9784, radius_m=50)
    area = (maxlon - minlon) * (maxlat - minlat)
    assert 0 < area < 0.01


def test_build_bbox_lon_degree_span_scales_with_latitude():
    # A degree of longitude spans fewer metres as |lat| grows (cos(lat)), so covering
    # the same radius needs a *wider* degree span toward the poles. cos(60)=0.5 -> ~2x.
    span = lambda la: (lambda b: b[2] - b[0])(mi.build_bbox(la, 0.0, radius_m=40))
    assert span(60.0) > span(0.0)
    assert span(60.0) == pytest.approx(span(0.0) * 2, rel=0.01)


# ----------------------------- parse_images -----------------------------
def test_parse_images_extracts_record_with_largest_thumb_and_geo():
    out = mi.parse_images(_resp(_img("1", t2048=_SIGNED, t1024="x1024")))
    assert len(out) == 1
    rec = out[0]
    assert rec["id"] == "1"
    assert rec["url"] == _SIGNED            # prefers the 2048 thumb
    assert rec["lon"] == 28.9784 and rec["lat"] == 41.0082
    assert rec["captured_at"] == 1609459200000


def test_parse_images_falls_back_to_1024_when_no_2048():
    out = mi.parse_images(_resp(_img("2", t1024="only1024")))
    assert out[0]["url"] == "only1024"


def test_parse_images_skips_records_without_any_thumb():
    out = mi.parse_images(_resp(_img("3")))  # no thumb urls at all
    assert out == []


def test_parse_images_skips_panoramas():
    # 360° panos make poor storefront cards — drop them.
    out = mi.parse_images(_resp(_img("4", t2048="u", is_pano=True),
                                _img("5", t2048="v", is_pano=False)))
    assert [r["id"] for r in out] == ["5"]


def test_parse_images_handles_empty_and_missing_data():
    assert mi.parse_images({}) == []
    assert mi.parse_images({"data": []}) == []
    assert mi.parse_images(None) == []


# ----------------------------- attribution -----------------------------
def test_attribution_carries_ccbysa_credit_and_photo_link():
    attr = mi.MapillaryProvider().attribution({"id": "498763468214154"})
    assert "Mapillary" in attr
    assert "CC BY-SA 4.0" in attr
    assert "https://" in attr                      # link back (ToS §11)
    assert "498763468214154" in attr               # deep-links the source photo


def test_attribution_without_id_still_links_to_mapillary():
    attr = mi.MapillaryProvider().attribution({})
    assert "CC BY-SA 4.0" in attr
    assert "mapillary.com" in attr


# ----------------------------- search -----------------------------
def test_search_returns_empty_and_makes_no_call_when_lat_is_none():
    calls = []
    prov = mi.MapillaryProvider(token="T", fetch=lambda params: calls.append(params))
    assert prov.search(None, 28.9) == []
    assert calls == []


def test_search_builds_bbox_params_and_parses_response():
    captured = {}

    def fake_fetch(params):
        captured.update(params)
        return _resp(_img("1", t2048=_SIGNED))

    prov = mi.MapillaryProvider(token="SECRET", fetch=fake_fetch, radius_m=30, limit=7)
    recs = prov.search(41.0082, 28.9784)

    # token + fields + limit + a 4-number bbox went to the API
    assert captured["access_token"] == "SECRET"
    assert "thumb_2048_url" in captured["fields"]
    assert captured["limit"] == 7
    assert len(captured["bbox"].split(",")) == 4
    # and we parsed the response into records
    assert recs[0]["url"] == _SIGNED


def test_search_returns_empty_when_no_images_found():
    prov = mi.MapillaryProvider(token="T", fetch=lambda params: _resp())
    assert prov.search(41.0, 29.0) == []


# ----------------------------- image_bytes -----------------------------
def test_image_bytes_downloads_record_url():
    prov = mi.MapillaryProvider(download=lambda url: b"JPEGDATA" if url else b"")
    assert prov.image_bytes({"url": _SIGNED}) == b"JPEGDATA"


def test_image_bytes_empty_when_no_url():
    prov = mi.MapillaryProvider(download=lambda url: b"NEVER")
    assert prov.image_bytes({}) == b""


def test_image_bytes_swallows_download_failure():
    def boom(url):
        raise RuntimeError("expired URL / 403")
    prov = mi.MapillaryProvider(download=boom)
    assert prov.image_bytes({"url": _SIGNED}) == b""


# ----------------------------- provider identity -----------------------------
def test_provider_name_is_mapillary():
    # this string becomes serving photos[].source
    assert mi.MapillaryProvider().name == "mapillary"


# ----------------------------- enrich integration -----------------------------
def _fake_processor(b):
    return {"thumb": b, "card": b, "detail": b, "original": b}


def _fake_r2(entity_id, variants):
    return {k: f"https://img.bilinc.net/catalog/{entity_id}/{k}.webp" for k in variants}


def test_enrich_refuses_without_write():
    with pytest.raises(SystemExit):
        mi.enrich([{"id": "e1", "lat": 41.0, "lon": 29.0}], write=False)


def test_enrich_builds_photos_through_street_imagery_with_injected_deps():
    prov = mi.MapillaryProvider(
        token="T",
        fetch=lambda params: _resp(_img("img1", t2048=_SIGNED)),
        download=lambda url: b"JPEGBYTES",
    )
    businesses = [
        {"id": "e1", "lat": 41.0082, "lon": 28.9784},
        {"id": "e2", "lat": None, "lon": None},   # no geo -> skipped
    ]
    out = mi.enrich(businesses, write=True, provider=prov,
                    processor=_fake_processor, r2_put=_fake_r2)

    assert set(out) == {"e1"}
    assert out["e1"]["source"] == "mapillary"
    assert out["e1"]["primary"] is True
    assert out["e1"]["url"].endswith("/e1/card.webp")
    assert "CC BY-SA 4.0" in out["e1"]["attribution"]

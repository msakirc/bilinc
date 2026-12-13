"""Tests for panoramax_discovery — TR tile-scan + spatial-match + store-link (Handoff A).

The live job hotlinks Panoramax over the wire and writes Supabase, so every side
effect is injected; these exercise the pure orchestration offline with NO network:
  * geo maths       — haversine, bearing, angular_diff
  * tiling          — quad_subdivide, grid_tiles, subdivide-on-cap enumeration
  * STAC parse      — image points (compass/author/licence/page url), licence skip
  * attribution     — per-image page link, per-item licence, contract string
  * suppression     — special-category (health/religious/political) filter
  * SpatialGrid     — nearest-facing-within-radius match, facing preference
  * discover        — match/suppress/no-match tally, ledger resume, dry-run vs write
"""
import math

import pytest

import panoramax_discovery as pd


# ----------------------------------------------------------------- STAC fixtures
def _feature(fid, *, lon=32.85, lat=39.92, hd=None, sd=None, thumb=None,
             license="cc-by-sa-4.0", producer="tester", azimuth=None,
             providers=None, links=None):
    assets = {}
    if hd:
        assets["hd"] = {"href": hd, "type": "image/jpeg"}
    if sd:
        assets["sd"] = {"href": sd, "type": "image/jpeg"}
    if thumb:
        assets["thumb"] = {"href": thumb, "type": "image/jpeg"}
    props = {"datetime": "2024-01-01T00:00:00+00:00"}
    if license is not None:
        props["license"] = license
    if producer is not None:
        props["geovisio:producer"] = producer
    if azimuth is not None:
        props["view:azimuth"] = azimuth
    feat = {
        "type": "Feature", "id": fid,
        "geometry": {"type": "Point", "coordinates": [lon, lat]},
        "properties": props, "assets": assets,
    }
    if providers is not None:
        feat["providers"] = providers
    if links is not None:
        feat["links"] = links
    return feat


def _full(fid, **kw):
    kw.setdefault("sd", f"https://store/{fid}/sd.jpg")
    kw.setdefault("hd", f"https://store/{fid}/hd.jpg")
    kw.setdefault("thumb", f"https://store/{fid}/t.jpg")
    return _feature(fid, **kw)


def _fc(*feats):
    return {"type": "FeatureCollection", "features": list(feats)}


# ------------------------------------------------------------------- geo maths
def test_haversine_zero_and_known_distance():
    assert pd.haversine_m(39.0, 32.0, 39.0, 32.0) == pytest.approx(0.0, abs=1e-6)
    # 0.001 deg of latitude on a R=6371km sphere ~= 111.195 m
    assert pd.haversine_m(39.0, 32.0, 39.001, 32.0) == pytest.approx(111.195, rel=1e-3)


def test_bearing_cardinal_directions():
    assert pd.bearing_deg(0, 0, 1, 0) == pytest.approx(0.0, abs=1e-6)    # north
    assert pd.bearing_deg(0, 0, 0, 1) == pytest.approx(90.0, abs=1e-6)   # east
    assert pd.bearing_deg(1, 0, 0, 0) == pytest.approx(180.0, abs=1e-6)  # south


def test_angular_diff_wraps_around_360():
    assert pd.angular_diff(10, 350) == pytest.approx(20.0)
    assert pd.angular_diff(350, 10) == pytest.approx(20.0)
    assert pd.angular_diff(0, 180) == pytest.approx(180.0)
    assert pd.angular_diff(90, 90) == pytest.approx(0.0)


# --------------------------------------------------------------------- tiling
def test_quad_subdivide_covers_parent_exactly():
    box = (0.0, 0.0, 10.0, 8.0)
    quads = pd.quad_subdivide(box)
    assert len(quads) == 4
    # union of the 4 quadrants == parent bounds
    assert min(q[0] for q in quads) == 0.0 and max(q[2] for q in quads) == 10.0
    assert min(q[1] for q in quads) == 0.0 and max(q[3] for q in quads) == 8.0
    # they meet at the midpoint, no gap/overlap
    assert quads[0][2] == 5.0 and quads[0][3] == 4.0


def test_grid_tiles_covers_box_without_gap():
    tiles = list(pd.grid_tiles((0.0, 0.0, 2.0, 2.0), 1.0))
    assert len(tiles) == 4
    assert (0.0, 0.0, 1.0, 1.0) in tiles
    assert (1.0, 1.0, 2.0, 2.0) in tiles


def test_grid_tiles_clamps_ragged_edge_to_box():
    tiles = list(pd.grid_tiles((0.0, 0.0, 1.5, 1.0), 1.0))
    # 2 cols x 1 row; the last column is clamped to maxLon=1.5
    assert max(t[2] for t in tiles) == 1.5


# ----------------------------------------------------- subdivide-on-cap enumerate
def test_enumerate_no_cap_returns_all_points():
    fc = _fc(_full("a"), _full("b"))

    def fetch(box, limit):
        return fc

    out = pd.enumerate_images(fetch, (0, 0, 1, 1), limit=10)
    assert set(out) == {"a", "b"}


def test_enumerate_subdivides_when_cap_hit():
    calls = []

    def fetch(box, limit):
        calls.append(box)
        # parent hits the cap (>= limit=2); children each return one distinct pic
        if box == (0.0, 0.0, 1.0, 1.0):
            return _fc(_full("p1"), _full("p2"))  # 2 features == cap -> subdivide
        # give each quadrant a unique id keyed off its min-corner
        qid = f"q{box[0]:.2f}_{box[1]:.2f}"
        return _fc(_full(qid, lon=box[0] + 0.01, lat=box[1] + 0.01))

    out = pd.enumerate_images(fetch, (0.0, 0.0, 1.0, 1.0), limit=2)
    # parent + 4 quadrants fetched; result is the 4 child pics, deduped
    assert len(calls) == 5
    assert len(out) == 4
    assert all(k.startswith("q") for k in out)


def test_enumerate_dedupes_overlapping_tiles():
    def fetch(box, limit):
        return _fc(_full("dup"))  # every tile returns the same pic

    out = pd.enumerate_images(fetch, (0, 0, 1, 1), limit=100)
    assert list(out) == ["dup"]


def test_enumerate_stops_subdividing_at_max_depth():
    def fetch(box, limit):
        return _fc(_full("x"), _full("y"))  # always at cap

    # max_depth=0 -> never subdivide, keep what the single call returned
    out = pd.enumerate_images(fetch, (0, 0, 1, 1), limit=2, max_depth=0)
    assert set(out) == {"x", "y"}


# --------------------------------------------------------------- STAC parsing
def test_parse_image_points_extracts_fields():
    pts = pd.parse_image_points(_fc(_full("a", azimuth=123.0, producer="ıgn")))
    assert len(pts) == 1
    p = pts[0]
    assert p["image_id"] == "a"
    assert p["lat"] == 39.92 and p["lon"] == 32.85
    assert p["compass_angle"] == 123.0
    assert p["sd"].endswith("/a/sd.jpg")
    assert p["author"] == "ıgn"
    assert p["license"] == "cc-by-sa-4.0"
    assert "pic=a" in p["image_page_url"]


def test_parse_image_points_skips_no_asset_and_no_geo():
    naked = _feature("noasset")  # no hd/sd/thumb
    nogeo = _full("nogeo")
    nogeo["geometry"] = {}
    pts = pd.parse_image_points(_fc(naked, nogeo, _full("ok")))
    assert [p["image_id"] for p in pts] == ["ok"]


def test_parse_image_points_skips_proprietary_licence():
    pts = pd.parse_image_points(_fc(_full("a", license="proprietary"),
                                    _full("b", license="etalab-2.0")))
    assert [p["image_id"] for p in pts] == ["b"]


def test_parse_image_points_keeps_item_with_missing_licence():
    pts = pd.parse_image_points(_fc(_full("a", license=None)))
    assert [p["image_id"] for p in pts] == ["a"]


def test_parse_image_points_tolerates_malformed_licence_without_crashing():
    # a non-string licence on a live third-party record must be SKIPPED, not raise
    # (a raise would abort the whole tile's parse). N2 regression.
    bad_int = _full("i", license=123)
    bad_list = _full("l", license=["cc-by-sa"])
    good = _full("ok", license="cc-by-sa-4.0")
    pts = pd.parse_image_points(_fc(bad_int, bad_list, good))
    assert [p["image_id"] for p in pts] == ["ok"]


def test_compass_falls_back_across_heading_keys():
    feat = _full("a")
    feat["properties"].pop("view:azimuth", None)
    feat["properties"]["pers:heading"] = 45.0
    assert pd.parse_image_points(_fc(feat))[0]["compass_angle"] == 45.0


def test_serving_href_prefers_sd():
    assert pd.serving_href({"sd": "S", "hd": "H", "thumb": "T"}) == "S"
    assert pd.serving_href({"hd": "H", "thumb": "T"}) == "H"
    assert pd.serving_href({"thumb": "T"}) == "T"
    assert pd.serving_href({}) == ""


# ----------------------------------------------------------------- attribution
def test_build_attribution_contract_string():
    p = pd.parse_image_points(_fc(_full("a", producer="geovelo",
                                        license="cc-by-sa-4.0")))[0]
    attr = pd.build_attribution(p)
    assert attr.startswith("geovelo, ")
    assert "CC-BY-SA 4.0" in attr
    assert "Panoramax" in attr
    assert "pic=a" in attr  # per-image page link, not the bare site link


def test_build_attribution_etalab_and_default_author():
    p = pd.parse_image_points(_fc(_full("a", producer=None,
                                        license="etalab-2.0")))[0]
    attr = pd.build_attribution(p)
    assert "Etalab" in attr
    assert "Panoramax contributors" in attr


def test_image_page_url_uses_pic_id():
    assert pd.image_page_url("xyz", base="https://api.panoramax.xyz").endswith("pic=xyz")


# ----------------------------------------------------------------- suppression
def test_is_special_category_health_slugs():
    for slug in ("doktor-uzman", "eczane", "hastane-klinik", "veteriner"):
        assert pd.is_special_category(slug) is True


def test_is_special_category_prefix_covers_future_l2():
    assert pd.is_special_category("saglik-diger") is True
    assert pd.is_special_category("dini-yer") is True
    assert pd.is_special_category("siyasi-parti") is True


def test_is_special_category_allows_ordinary_and_false_positives():
    for slug in ("restoran-lokanta", "market-bakkal", "parti-kostum",
                 "dernekpazari", None, ""):
        assert pd.is_special_category(slug) is False


# ------------------------------------------------- name-based suppression (S3 gap)
def test_is_special_category_name_matches_health_stems_through_suffixes():
    for name in ("Lale Hastanesi", "Güneş Eczanesi", "Özel Diş Kliniği",
                 "Anadolu Polikliniği", "Veteriner Kliniği", "Diyaliz Merkezi"):
        assert pd.is_special_category_name(name) is True


def test_is_special_category_name_matches_religious_and_political():
    for name in ("Merkez Camii", "Örnek Kilisesi", "Örnek-Sen Sendikası",
                 "Kurgu Parti İlçe Başkanlığı"):
        assert pd.is_special_category_name(name) is True


def test_is_special_category_name_allows_ordinary_names():
    for name in ("Ali'nin Kahvesi", "Merkez Market", "Yılmaz Kuaför",
                 "Anadolu Restoran", None, ""):
        assert pd.is_special_category_name(name) is False


def test_is_special_category_name_matches_ALLCAPS_turkish():
    # REGRESSION: Python .lower() maps 'İ'->'i̇'(dotted) / 'I'->'i', so a naive lower()
    # of ALL-CAPS Turkish signage never substring-matched an ASCII stem. Fold-first fixes it.
    for name in ("ÖZEL DİŞ KLİNİĞİ", "SAĞLIK OCAĞI", "KURGU PARTİ İLÇE BAŞKANLIĞI",
                 "KOCATEPE CAMİİ", "MERKEZ ECZANESİ", "GÜVEN POLİKLİNİĞİ"):
        assert pd.is_special_category_name(name) is True, name


def test_is_special_category_name_allcaps_override_still_cancels():
    # the electronics-repair idiom must still cancel even in caps
    assert pd.is_special_category_name("BİLGİSAYAR HASTANESİ") is False


def test_is_special_category_name_cancels_computer_hospital_idiom():
    # "hastane"/"klinik" is Turkish slang for an electronics REPAIR shop -> NOT health
    for name in ("Örnek Bilişim Notebook Hastanesi", "Telefon Hastanesi",
                 "Cep Klinik", "Adana Bilgisayar Hastanesi",
                 "Kurgu İletişim Cep Telefonu Hastanesi"):
        assert pd.is_special_category_name(name) is False


def test_override_does_not_cancel_a_real_clinic():
    assert pd.is_special_category_name("Özel Anadolu Diş Kliniği") is True


def test_should_suppress_catches_slugless_by_name():
    # slug is None (the 80% case) but the NAME gives it away -> must suppress
    biz = {"id": "x", "lat": 39.0, "lon": 32.0, "name": "Merkez Eczanesi",
           "public": {"category_slug": None}}
    assert pd.should_suppress(biz) is True


def test_should_suppress_uses_slug_when_present():
    biz = {"id": "x", "name": "Bir İşletme", "public": {"category_slug": "hastane-klinik"}}
    assert pd.should_suppress(biz) is True


def test_should_suppress_passes_ordinary_business():
    biz = {"id": "x", "name": "Anadolu Restoran", "public": {"category_slug": None}}
    assert pd.should_suppress(biz) is False


def test_should_suppress_maps_raw_category_when_no_slug_or_tr_name():
    # slug-less, English/acronym name that the TR-keyword layer can't catch, but the RAW
    # public.category (filled on ~97% of slug-less rows) maps to a health slug -> suppress
    for raw in ("hospital", "pharmacy", "veterinarian", "doctor"):
        biz = {"id": "x", "name": "MedLife", "public": {"category": raw}}
        assert pd.should_suppress(biz) is True, raw


def test_should_suppress_raw_category_ordinary_not_suppressed():
    biz = {"id": "x", "name": "Sahil Cafe", "public": {"category": "restaurant"}}
    assert pd.should_suppress(biz) is False


# ----------------------------------------------------------------- SpatialGrid
def _point(iid, lat, lon, compass=None):
    return {"image_id": iid, "lat": lat, "lon": lon, "compass_angle": compass,
            "sd": f"https://store/{iid}/sd.jpg", "hd": None, "thumb": None,
            "author": "a", "license": "cc-by-sa-4.0",
            "image_page_url": f"https://p/#pic={iid}"}


def test_grid_match_returns_none_when_nothing_in_radius():
    grid = pd.SpatialGrid([_point("far", 40.0, 33.0)], radius_m=30)
    assert grid.match(39.0, 32.0) is None


def test_grid_match_nearest_within_radius():
    # both within 30 m of the business; "near" is closer
    near = _point("near", 39.00009, 32.0)   # ~10 m north
    far = _point("far", 39.00020, 32.0)     # ~22 m north
    grid = pd.SpatialGrid([far, near], radius_m=30)
    got = grid.match(39.0, 32.0)
    assert got["image_id"] == "near"


def test_grid_match_prefers_facing_over_slightly_nearer():
    # both images sit SOUTH of the business, so the bearing to the business is ~N (0).
    # 'blind' is nearer but its camera faces S (180, away); 'facing' is a touch farther
    # but its camera faces N (0, toward the business) -> facing must win.
    blind = _point("blind", 39.0 - 0.00008, 32.0, compass=180.0)   # ~9 m, faces away
    facing = _point("facing", 39.0 - 0.00012, 32.0, compass=0.0)   # ~13 m, faces business
    grid = pd.SpatialGrid([blind, facing], radius_m=30)
    got = grid.match(39.0, 32.0, fov_deg=60)
    assert got["image_id"] == "facing"


def test_grid_match_uses_nearest_when_none_face():
    # both south of the business but their cameras face S (away) -> nearest wins
    a = _point("a", 39.0 - 0.00008, 32.0, compass=180.0)
    b = _point("b", 39.0 - 0.00015, 32.0, compass=180.0)
    grid = pd.SpatialGrid([a, b], radius_m=30)
    assert grid.match(39.0, 32.0)["image_id"] == "a"


def test_grid_match_finds_point_across_cell_boundary():
    # business sits right at a grid-cell edge; the match is in the neighbouring cell
    biz_lat, biz_lon = 39.0, 32.0
    p = _point("nbr", biz_lat + 0.0001, biz_lon + 0.0001)  # ~15 m diagonal
    grid = pd.SpatialGrid([p], radius_m=30)
    assert grid.match(biz_lat, biz_lon) is not None


def test_grid_match_finds_due_east_point_at_any_lon_cell_position():
    # REGRESSION (B1): a lon cell is only cos(lat)*radius metres wide, so a point ~radius
    # due-east of a business near its cell's east edge lands 2+ cells over. A fixed 3x3
    # scan drops it; the dynamic lon span must find it for EVERY sub-cell position.
    grid = pd.SpatialGrid([], radius_m=30)
    cell = grid.cell
    lat = 42.4                                   # near max TR latitude (tightest lon cell)
    cos_lat = math.cos(math.radians(lat))
    east_deg = 29.0 / (111_320.0 * cos_lat)   # ~29 m east (< 30 m radius)
    base_j = 118000
    for frac in (0.0, 0.3, 0.6, 0.95, 0.999):
        biz_lon = (base_j + frac) * cell
        pt = _point(f"e{frac}", lat, biz_lon + east_deg)
        g = pd.SpatialGrid([pt], radius_m=30)
        assert g.match(lat, biz_lon) is not None, f"missed a 29 m point at frac={frac}"


def test_grid_match_still_rejects_just_outside_radius():
    # the widened scan must not start matching things beyond the radius
    lat, lon = 39.0, 32.0
    far = _point("far", lat, lon + 40.0 / (111_320.0 * math.cos(math.radians(lat))))
    grid = pd.SpatialGrid([far], radius_m=30)   # ~40 m east, outside 30 m
    assert grid.match(lat, lon) is None


# ----------------------------------------------------------------- photo row
def test_build_photo_row_matches_contract():
    p = pd.parse_image_points(_fc(_full("img7", producer="geovelo")))[0]
    biz = {"id": "biz1", "lat": 39.0, "lon": 32.0}
    row = pd.build_photo_row(biz, p)
    assert row["listing_id"] == "biz1"
    assert row["source"] == "panoramax"
    assert row["status"] == "active"
    assert row["is_primary"] is True
    assert row["url"].endswith("/img7/sd.jpg")   # sd hotlink per contract
    assert row["provider_image_id"] == "img7"
    assert row["captured_lat"] == 39.92 and row["captured_lon"] == 32.85
    assert "Panoramax" in row["attribution"]


# ------------------------------------------------------------------- discover
class _Ledger:
    """Minimal in-memory stand-in for seed_street_images.Ledger."""

    def __init__(self, done=()):
        self.done = set(done)
        self.records = []

    def is_done(self, eid):
        return eid in self.done

    def record(self, eid, status):
        self.records.append((eid, status))
        if status in ("ok", "none"):
            self.done.add(eid)


def _biz(bid, lat, lon, slug="restoran-lokanta"):
    return {"id": bid, "lat": lat, "lon": lon, "public": {"category_slug": slug}}


def test_discover_dry_run_matches_without_writing():
    pts = [_point("i1", 39.00008, 32.0)]
    businesses = [_biz("b1", 39.0, 32.0)]
    writes = []
    stats = pd.discover(businesses, pts, dry_run=True,
                        write_fn=lambda r: writes.append(r) or True)
    assert stats["matched"] == 1
    assert stats["written"] == 0 and writes == []   # dry run never writes
    assert stats["sample"]["listing_id"] == "b1"


def test_discover_write_calls_writer_and_records_ledger():
    pts = [_point("i1", 39.00008, 32.0)]
    businesses = [_biz("b1", 39.0, 32.0)]
    ledger = _Ledger()
    writes = []
    stats = pd.discover(businesses, pts, ledger=ledger, dry_run=False,
                        write_fn=lambda r: writes.append(r) or True)
    assert stats["matched"] == 1 and stats["written"] == 1
    assert len(writes) == 1 and writes[0]["source"] == "panoramax"
    assert ("b1", "ok") in ledger.records


def test_discover_suppresses_special_category_before_match():
    # an image is right on top of the clinic, but it must NOT be linked
    pts = [_point("i1", 39.00001, 32.0)]
    businesses = [_biz("clinic", 39.0, 32.0, slug="hastane-klinik")]
    ledger = _Ledger()
    stats = pd.discover(businesses, pts, ledger=ledger, dry_run=False,
                        write_fn=lambda r: True)
    assert stats["suppressed"] == 1 and stats["matched"] == 0
    assert ("clinic", "none") in ledger.records  # cached so a resume skips it


def test_discover_suppresses_slugless_special_by_name():
    # slug is None but the name reveals a pharmacy -> no Panoramax row (S3 gap fix)
    pts = [_point("i1", 39.00001, 32.0)]
    biz = {"id": "ecz", "lat": 39.0, "lon": 32.0, "name": "Sıhhat Eczanesi",
           "public": {"category_slug": None}}
    stats = pd.discover([biz], pts, dry_run=True)
    assert stats["suppressed"] == 1 and stats["matched"] == 0


def test_discover_records_no_match():
    businesses = [_biz("b1", 10.0, 10.0)]  # far from any image
    ledger = _Ledger()
    stats = pd.discover(businesses, [_point("i1", 39.0, 32.0)], ledger=ledger,
                        dry_run=False, write_fn=lambda r: True)
    assert stats["no_match"] == 1 and stats["matched"] == 0
    assert ("b1", "none") in ledger.records


def test_discover_skips_ledger_done_businesses():
    pts = [_point("i1", 39.00008, 32.0)]
    businesses = [_biz("b1", 39.0, 32.0), _biz("b2", 39.0, 32.0)]
    ledger = _Ledger(done={"b1"})
    stats = pd.discover(businesses, pts, ledger=ledger, dry_run=True)
    assert stats["skipped"] == 1 and stats["scanned"] == 1
    assert stats["matched"] == 1


def test_discover_ignores_businesses_without_geo():
    businesses = [{"id": "b1"}, _biz("b2", 39.0, 32.0)]
    stats = pd.discover(businesses, [_point("i1", 39.00008, 32.0)], dry_run=True)
    assert stats["scanned"] == 1 and stats["matched"] == 1


def test_discover_honours_limit():
    pts = [_point("i1", 39.00008, 32.0)]
    businesses = [_biz(f"b{i}", 39.0, 32.0) for i in range(5)]
    stats = pd.discover(businesses, pts, dry_run=True, limit=2)
    assert stats["scanned"] == 2


def test_discover_accepts_prebuilt_grid():
    grid = pd.SpatialGrid([_point("i1", 39.00008, 32.0)], radius_m=30)
    stats = pd.discover([_biz("b1", 39.0, 32.0)], grid, dry_run=True)
    assert stats["matched"] == 1


def test_discover_dry_run_never_touches_the_ledger():
    # REGRESSION (N1): a dry-run recording 'none'/'ok' would mark businesses 'done',
    # so a LATER real --write would skip them and write nothing. Dry-run must not
    # mutate the ledger at all — matched, suppressed and no-match alike.
    pts = [_point("i1", 39.00008, 32.0)]
    businesses = [
        _biz("hit", 39.0, 32.0),                       # matches
        _biz("clinic", 39.0, 32.0, slug="eczane"),     # suppressed
        _biz("miss", 10.0, 10.0),                      # no match
    ]
    ledger = _Ledger()
    stats = pd.discover(businesses, pts, ledger=ledger, dry_run=True)
    assert stats["matched"] == 1 and stats["suppressed"] == 1 and stats["no_match"] == 1
    assert ledger.records == []          # nothing written to the ledger on a dry-run
    assert ledger.done == set()


def test_discover_one_image_serves_multiple_nearby_businesses():
    # a single street image is allowed to become the primary for several nearby
    # listings (dedupe is per-business, not per-image) — guard against a 1:1 "fix".
    pts = [_point("shared", 39.00005, 32.0)]
    businesses = [_biz("b1", 39.0, 32.0), _biz("b2", 39.00009, 32.0)]
    stats = pd.discover(businesses, pts, dry_run=True)
    assert stats["matched"] == 2


# ------------------------------------------------- UUID normalisation (FK)
def test_to_listing_uuid_dashes_a_catalog_hex():
    assert (pd.to_listing_uuid("ea8b4f6cd9705622a6c967809a11e9be")
            == "ea8b4f6c-d970-5622-a6c9-67809a11e9be")


def test_to_listing_uuid_idempotent_on_dashed_and_passthrough_on_junk():
    dashed = "ea8b4f6c-d970-5622-a6c9-67809a11e9be"
    assert pd.to_listing_uuid(dashed) == dashed
    assert pd.to_listing_uuid("biz1") == "biz1"   # non-uuid returned unchanged
    assert pd.to_listing_uuid(None) is None


def test_build_photo_row_normalises_real_catalog_id_to_dashed():
    p = pd.parse_image_points(_fc(_full("i")))[0]
    row = pd.build_photo_row({"id": "ea8b4f6cd9705622a6c967809a11e9be"}, p)
    assert row["listing_id"] == "ea8b4f6c-d970-5622-a6c9-67809a11e9be"


# ------------------------------------------------- ensure_listing_row (mirror)
def test_ensure_listing_row_builds_valid_business_row():
    biz = {"id": "ea8b4f6cd9705622a6c967809a11e9be", "name": "Şık Kafe",
           "lat": 39.0, "lon": 32.0, "public": {"city_code": "06"}}
    row = pd.ensure_listing_row(biz)
    assert row["id"] == "ea8b4f6c-d970-5622-a6c9-67809a11e9be"
    assert row["entity_type"] == "business" and row["status"] == "active"
    assert row["source"] == "catalog" and row["city_code"] == "06"
    assert row["name"] == "Şık Kafe" and row["slug"]            # slug non-empty
    assert row["latitude"] == 39.0 and row["longitude"] == 32.0


def test_ensure_listing_row_none_without_city_or_id():
    # listings_location_check requires city_code for a business; no id -> no row
    assert pd.ensure_listing_row({"id": "x", "name": "n", "public": {}}) is None
    assert pd.ensure_listing_row({"name": "n", "public": {"city_code": "06"}}) is None


# ------------------------------------------------- discover: ensure_fn + reuse + split
def test_discover_ensure_fn_runs_before_write_on_match():
    order = []
    pts = [_point("i1", 39.00008, 32.0)]
    biz = _biz("b1", 39.0, 32.0)
    ledger = _Ledger()
    stats = pd.discover([biz], pts, ledger=ledger, dry_run=False,
                        ensure_fn=lambda b: order.append(("ensure", b["id"])) or True,
                        write_fn=lambda r: order.append(("write", r["listing_id"])) or True)
    assert order == [("ensure", "b1"), ("write", "b1")]  # listing mirrored first
    assert stats["written"] == 1 and ("b1", "ok") in ledger.records


def test_discover_ensure_failure_skips_write_and_leaves_unrecorded():
    pts = [_point("i1", 39.00008, 32.0)]
    ledger = _Ledger()
    writes = []
    stats = pd.discover([_biz("b1", 39.0, 32.0)], pts, ledger=ledger, dry_run=False,
                        ensure_fn=lambda b: False,           # mirror fails
                        write_fn=lambda r: writes.append(r) or True)
    assert stats["ensure_failed"] == 1 and stats["written"] == 0
    assert writes == []                       # no photo written without a parent row
    assert ledger.records == []               # unrecorded -> resume retries


def test_discover_splits_facing_vs_nearest():
    facing = _point("f", 39.0 - 0.00008, 32.0, compass=0.0)     # faces the shop
    blind = _point("n", 39.0 + 0.00008, 32.0, compass=0.0)      # faces away
    s1 = pd.discover([_biz("b1", 39.0, 32.0)], [facing], dry_run=True)
    s2 = pd.discover([_biz("b2", 39.0, 32.0)], [blind], dry_run=True)
    assert s1["facing"] == 1 and s1["nearest"] == 0
    assert s2["facing"] == 0 and s2["nearest"] == 1


def test_discover_reuse_cap_limits_one_image_and_counts_skips():
    pts = [_point("shared", 39.00005, 32.0)]
    businesses = [_biz(f"b{i}", 39.0, 32.0) for i in range(3)]
    stats = pd.discover(businesses, pts, dry_run=True, max_image_reuse=1)
    assert stats["matched"] == 1 and stats["reuse_skipped"] == 2  # one shop gets it


def test_discover_reuse_cap_falls_through_to_next_image():
    # b1 takes the nearer image; with cap=1 b2 falls through to the second candidate
    near = _point("near", 39.00003, 32.0)
    far = _point("far", 39.00009, 32.0)
    businesses = [_biz("b1", 39.0, 32.0), _biz("b2", 39.0, 32.0)]
    stats = pd.discover(businesses, [near, far], dry_run=True, max_image_reuse=1)
    assert stats["matched"] == 2 and stats["reuse_skipped"] == 0


# ------------------------------------------------- match_ranked
def test_match_ranked_orders_facing_then_distance():
    blind = _point("blind", 39.0 - 0.00006, 32.0, compass=180.0)   # near, faces away
    facing = _point("facing", 39.0 - 0.00012, 32.0, compass=0.0)   # far, faces shop
    grid = pd.SpatialGrid([blind, facing], radius_m=30)
    ranked = grid.match_ranked(39.0, 32.0, fov_deg=60)
    assert [r[2]["image_id"] for r in ranked] == ["facing", "blind"]
    assert ranked[0][0] is True  # facing flag


# ------------------------------------------------- request_with_retry
class _Resp:
    def __init__(self, status, headers=None):
        self.status_code = status
        self.headers = headers or {}

    def raise_for_status(self):
        if self.status_code >= 400:
            raise RuntimeError(f"HTTP {self.status_code}")


def test_retry_succeeds_after_transient_5xx():
    seq = iter([_Resp(503), _Resp(200)])
    slept = []
    resp = pd.request_with_retry(lambda: next(seq), sleep=slept.append)
    assert resp.status_code == 200 and len(slept) == 1


def test_retry_gives_up_and_returns_last_response():
    slept = []
    resp = pd.request_with_retry(lambda: _Resp(429), max_attempts=3, sleep=slept.append)
    assert resp.status_code == 429 and len(slept) == 2  # attempts-1 sleeps


def test_retry_retries_on_exception_then_succeeds():
    calls = {"n": 0}

    def do():
        calls["n"] += 1
        if calls["n"] < 3:
            raise ConnectionError("reset")
        return _Resp(200)

    resp = pd.request_with_retry(do, sleep=lambda s: None)
    assert resp.status_code == 200 and calls["n"] == 3


def test_retry_reraises_after_persistent_exception():
    def do():
        raise ConnectionError("down")

    with pytest.raises(ConnectionError):
        pd.request_with_retry(do, max_attempts=2, sleep=lambda s: None)


def test_retry_no_sleep_on_immediate_success():
    slept = []
    resp = pd.request_with_retry(lambda: _Resp(200), sleep=slept.append)
    assert resp.status_code == 200 and slept == []


def test_retry_honours_retry_after_header_as_floor():
    seq = iter([_Resp(429, {"Retry-After": "5"}), _Resp(200)])
    slept = []
    pd.request_with_retry(lambda: next(seq), base_delay=0.5, sleep=slept.append)
    assert slept == [5.0]   # Retry-After (5s) beats the 0.5s exp-backoff floor


# ------------------------------------------------- Throttle
def test_throttle_sleeps_the_remaining_interval():
    clock = {"t": 0.0}
    slept = []
    thr = pd.Throttle(1.0, now=lambda: clock["t"], sleep=slept.append)
    thr()                       # first call: no wait
    assert slept == []
    clock["t"] = 0.3
    thr()                       # 0.3s elapsed of a 1.0s interval -> sleep 0.7s
    assert slept == [pytest.approx(0.7)]


def test_throttle_zero_interval_never_sleeps():
    slept = []
    thr = pd.Throttle(0.0, now=lambda: 0.0, sleep=slept.append)
    thr(); thr()
    assert slept == []


# ------------------------------------------------- ScanCheckpoint resume
def _tile_fetch(crash_on=None):
    root = (0.0, 0.0, 1.0, 1.0)
    calls = []

    def fetch(box, limit):
        bk = pd._box_key(box)
        calls.append(bk)
        if crash_on is not None and bk == crash_on:
            raise RuntimeError("boom")
        if box == root:
            return _fc(_full("r1"), _full("r2"))     # 2 == limit -> capped, subdivide
        return _fc(_full("pic_" + bk[:12]))          # leaf: one unique pic per box

    return fetch, calls, root


def test_scan_checkpoint_resumes_without_refetching(tmp_path):
    cp_path = tmp_path / "scan.jsonl"
    root = (0.0, 0.0, 1.0, 1.0)
    c0 = pd._box_key(pd.quad_subdivide(root)[0])

    # pass 1: crash on the last-popped child (c0); root + 3 children get recorded
    f1, calls1, _ = _tile_fetch(crash_on=c0)
    cp1 = pd.ScanCheckpoint(str(cp_path))
    with pytest.raises(RuntimeError):
        pd.enumerate_images(f1, root, limit=2, checkpoint=cp1)
    cp1.close()

    # pass 2: reload checkpoint; only the un-finished child may be re-fetched
    f2, calls2, _ = _tile_fetch(crash_on=None)
    cp2 = pd.ScanCheckpoint(str(cp_path))
    out = pd.enumerate_images(f2, root, limit=2, checkpoint=cp2)
    cp2.close()

    assert calls2 == [c0]                       # ONLY the crashed box re-fetched
    assert len(out) == 4                         # all four child pics recovered


def test_scan_checkpoint_clean_rerun_refetches_nothing(tmp_path):
    cp_path = tmp_path / "scan.jsonl"
    f1, _, root = _tile_fetch()
    cp1 = pd.ScanCheckpoint(str(cp_path))
    out1 = pd.enumerate_images(f1, root, limit=2, checkpoint=cp1)
    cp1.close()
    assert len(out1) == 4

    def boom(box, limit):
        raise AssertionError("must not fetch on a completed resume")

    cp2 = pd.ScanCheckpoint(str(cp_path))
    out2 = pd.enumerate_images(boom, root, limit=2, checkpoint=cp2)
    cp2.close()
    assert len(out2) == 4                        # served entirely from the checkpoint


def test_enumerate_calls_throttle_before_each_fetch():
    fc = _fc(_full("a"))
    ticks = []
    thr = lambda: ticks.append(1)               # noqa: E731 - trivial spy
    pd.enumerate_images(lambda b, l: fc, (0, 0, 1, 1), limit=10, throttle=thr)
    assert ticks == [1]                          # one fetch -> one throttle call


def test_retry_does_not_retry_non_retryable_4xx():
    calls = []

    def do():
        calls.append(1)
        return _Resp(400)                        # bad request — must NOT retry

    slept = []
    resp = pd.request_with_retry(do, sleep=slept.append)
    assert resp.status_code == 400 and calls == [1] and slept == []


_NOSLEEP = lambda s: None                            # noqa: E731 - inject away real backoff


# ------------------------------------------------- insert_photo_row (S1 409-demote)
def test_insert_photo_row_success():
    posted = []
    ok = pd.insert_photo_row(lambda body: posted.append(body) or _Resp(201),
                             {"listing_id": "l", "is_primary": True}, sleep=_NOSLEEP)
    assert ok is True and len(posted) == 1


def test_insert_photo_row_demotes_primary_on_409():
    posted = []

    def post(body):
        posted.append(dict(body))
        return _Resp(409) if body.get("is_primary") else _Resp(201)

    ok = pd.insert_photo_row(post, {"listing_id": "l", "is_primary": True}, sleep=_NOSLEEP)
    assert ok is True
    assert posted[0]["is_primary"] is True          # first try primary
    assert posted[1]["is_primary"] is False         # S1: demoted on the 409 retry


def test_insert_photo_row_409_on_non_primary_raises():
    # a 409 on a non-primary row is a real error, not the primary collision -> raise
    with pytest.raises(RuntimeError):
        pd.insert_photo_row(lambda body: _Resp(409),
                            {"listing_id": "l", "is_primary": False}, sleep=_NOSLEEP)


def test_insert_photo_row_retries_transient_then_succeeds():
    seq = iter([_Resp(503), _Resp(201)])
    ok = pd.insert_photo_row(lambda body: next(seq),
                             {"listing_id": "l", "is_primary": True}, sleep=_NOSLEEP)
    assert ok is True


# ------------------------------------------------- upsert_listing_row
def test_upsert_listing_row_success():
    posted = []
    biz = {"id": "ea8b4f6cd9705622a6c967809a11e9be", "name": "X",
           "lat": 39.0, "lon": 32.0, "public": {"city_code": "06"}}
    ok = pd.upsert_listing_row(lambda body: posted.append(body) or _Resp(201), biz,
                               sleep=_NOSLEEP)
    assert ok is True and posted[0]["entity_type"] == "business"


def test_upsert_listing_row_false_without_valid_row_and_never_posts():
    posted = []
    ok = pd.upsert_listing_row(lambda body: posted.append(body) or _Resp(201),
                               {"id": "x", "public": {}}, sleep=_NOSLEEP)  # no city -> None
    assert ok is False and posted == []          # never hits the network


def test_upsert_listing_row_false_on_persistent_failure():
    biz = {"id": "ea8b4f6cd9705622a6c967809a11e9be", "name": "X",
           "lat": 39.0, "lon": 32.0, "public": {"city_code": "06"}}
    ok = pd.upsert_listing_row(lambda body: _Resp(500), biz, sleep=_NOSLEEP)
    assert ok is False                            # 500 retried then swallowed -> retried


# ------------------------------------------------- discover write-outcome fixes
def test_discover_falsy_write_is_not_recorded():
    # a write returning falsy (transient) must NOT mark the business done or count written
    pts = [_point("i1", 39.00008, 32.0)]
    ledger = _Ledger()
    stats = pd.discover([_biz("b1", 39.0, 32.0)], pts, ledger=ledger, dry_run=False,
                        ensure_fn=lambda b: True, write_fn=lambda r: False)
    assert stats["written"] == 0
    assert ledger.records == []                   # unrecorded -> resume retries


def test_discover_write_exception_is_non_fatal_and_unrecorded():
    # a persistent write failure (raise) must NOT crash the batch or mark the biz done —
    # count write_failed, leave unrecorded (retry), keep processing later businesses.
    pts = [_point("i1", 39.00008, 32.0)]
    businesses = [_biz("b1", 39.0, 32.0), _biz("b2", 39.0, 32.0)]
    ledger = _Ledger()

    def boom(row):
        raise RuntimeError("persistent 4xx")

    stats = pd.discover(businesses, pts, ledger=ledger, dry_run=False,
                        ensure_fn=lambda b: True, write_fn=boom)
    assert stats["write_failed"] == 2 and stats["written"] == 0  # both handled, none crashed
    assert stats["matched"] == 2                                  # loop kept going
    assert ledger.records == []                                   # unrecorded -> retried


def test_discover_reuse_skipped_is_not_cached():
    # a reuse-cap skip is a policy skip (cap could rise later) -> never cached as done
    pts = [_point("shared", 39.00005, 32.0)]
    businesses = [_biz("b1", 39.0, 32.0), _biz("b2", 39.0, 32.0)]
    ledger = _Ledger()
    stats = pd.discover(businesses, pts, ledger=ledger, dry_run=False,
                        ensure_fn=lambda b: True, write_fn=lambda r: True,
                        max_image_reuse=1)
    assert stats["matched"] == 1 and stats["reuse_skipped"] == 1
    assert [r for r in ledger.records if r[0] == "b2"] == []  # b2 not cached


def test_ensure_listing_row_truncates_long_name():
    biz = {"id": "ea8b4f6cd9705622a6c967809a11e9be", "name": "x" * 400,
           "lat": 39.0, "lon": 32.0, "public": {"city_code": "06"}}
    row = pd.ensure_listing_row(biz)
    assert len(row["name"]) == 255


# ------------------------------------------------- listing_photos CHECK compliance
def test_photo_row_satisfies_url_and_attribution_checks():
    p = pd.parse_image_points(_fc(_full("i", producer="A" * 5000)))[0]  # absurd producer
    row = pd.build_photo_row({"id": "ea8b4f6cd9705622a6c967809a11e9be"}, p)
    # listing_photos_url_valid + listing_photos_attribution_len (applied 2026-07-15)
    assert row["url"].startswith("https://") and len(row["url"]) <= pd.URL_MAXLEN
    assert len(row["attribution"]) <= pd.ATTRIBUTION_MAXLEN


def test_is_writable_url():
    assert pd.is_writable_url("https://a/b.jpg") is True
    assert pd.is_writable_url("http://a/b.jpg") is True
    assert pd.is_writable_url("/api/rel/sd.jpg") is False    # relative STAC href
    assert pd.is_writable_url("") is False
    assert pd.is_writable_url("https://" + "x" * 3000) is False   # over URL_MAXLEN


def test_discover_skips_image_with_relative_href():
    # a candidate whose only asset is a relative href can't be stored -> not matched
    rel = {"image_id": "rel", "lat": 39.00005, "lon": 32.0, "compass_angle": None,
           "sd": "/api/rel/sd.jpg", "hd": None, "thumb": None,
           "author": "a", "license": "cc-by-sa-4.0", "image_page_url": "https://p/#pic=rel"}
    stats = pd.discover([_biz("b1", 39.0, 32.0)], [rel], dry_run=True)
    assert stats["matched"] == 0 and stats["reuse_skipped"] == 1

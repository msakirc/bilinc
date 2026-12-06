"""District-qualification of bare civic place names + province/district resolution.

Catalog sources carry civic POIs under their bare generic name ("Kaymakamlık"),
so hundreds of rows are byte-identical on a list. These helpers qualify such names
with their district ("Konak Kaymakamlığı") and resolve province/district codes
offline — see catalog_common.qualify_place_name / province_code / *_district_*.
"""
import catalog_common as cc


# --- qualify_place_name ---------------------------------------------------

def test_qualifies_bare_kaymakamlik_with_district():
    assert cc.qualify_place_name("Kaymakamlık", "Konak") == "Konak Kaymakamlığı"


def test_qualifies_lowercase_and_diacritic_variants():
    assert cc.qualify_place_name("kaymakamlik", "Bornova") == "Bornova Kaymakamlığı"
    assert cc.qualify_place_name("Belediye", "Çankaya") == "Çankaya Belediyesi"
    assert cc.qualify_place_name("Muhtarlık", "Kadıköy") == "Kadıköy Muhtarlığı"


def test_strips_trailing_structural_word_before_lookup():
    assert cc.qualify_place_name("Kaymakamlık Binası", "Konak") == "Konak Kaymakamlığı"


def test_idempotent_when_district_already_present():
    # Re-running a scrape must not double-prefix.
    assert cc.qualify_place_name("Konak Kaymakamlığı", "Konak") == "Konak Kaymakamlığı"


def test_noop_without_district():
    assert cc.qualify_place_name("Kaymakamlık", None) == "Kaymakamlık"
    assert cc.qualify_place_name("Kaymakamlık", "") == "Kaymakamlık"


def test_noop_for_non_civic_name():
    # A real, already-distinct name is never touched.
    assert cc.qualify_place_name("Lezzet Lokantası", "Konak") == "Lezzet Lokantası"


def test_noop_for_empty_name():
    assert cc.qualify_place_name("", "Konak") == ""


# --- province_code --------------------------------------------------------

def test_province_code_resolves_diacritic_names():
    assert cc.province_code("İzmir") == "35"
    assert cc.province_code("Istanbul") == "34"   # ascii fold
    assert cc.province_code("İstanbul") == "34"
    assert cc.province_code("Şanlıurfa") == "63"


def test_province_code_unknown_is_none():
    assert cc.province_code("Konak") is None       # a district, not a province
    assert cc.province_code(None) is None
    assert cc.province_code("") is None


# --- district resolution --------------------------------------------------

DISTRICTS = [
    {"code": "35", "name": "Konak", "slug": "konak"},
    {"code": "35", "name": "Bornova", "slug": "bornova"},
    {"code": "34", "name": "Kadıköy", "slug": "kadikoy"},
]


def test_resolve_district_slug_within_city():
    idx = cc.index_districts(DISTRICTS)
    assert cc.resolve_district_slug(idx, "35", "Konak") == "konak"
    assert cc.resolve_district_slug(idx, "34", "Kadıköy") == "kadikoy"
    assert cc.resolve_district_slug(idx, "34", "kadikoy") == "kadikoy"   # folded


def test_resolve_district_slug_wrong_city_is_none():
    idx = cc.index_districts(DISTRICTS)
    assert cc.resolve_district_slug(idx, "34", "Konak") is None          # Konak is in 35
    assert cc.resolve_district_slug(idx, "35", "Nonexistent") is None
    assert cc.resolve_district_slug(idx, None, "Konak") is None


# --- district_province_code (ilçe -> il, offline from db/districts.sql) ----

def test_district_province_code_resolves_unambiguous_districts():
    assert cc.district_province_code("Çeşme") == "35"     # İzmir
    assert cc.district_province_code("Konak") == "35"
    assert cc.district_province_code("Kadıköy") == "34"   # İstanbul
    assert cc.district_province_code("kadikoy") == "34"   # ascii fold


def test_district_province_code_ambiguous_or_unknown_is_none():
    # 'Merkez' is a district in dozens of provinces -> must NOT guess a city.
    assert cc.district_province_code("Merkez") is None
    assert cc.district_province_code("Nonexistent") is None
    assert cc.district_province_code(None) is None
    assert cc.district_province_code("") is None


def test_district_province_index_is_nonempty_and_drops_collisions():
    idx = cc._district_province_index()
    assert len(idx) > 500          # ~872 unambiguous of 973 total
    assert "merkez" not in idx     # collision dropped


# --- province_code_from_latlon (spatial last-resort fallback) --------------

def test_province_code_from_latlon_nearest_province():
    assert cc.province_code_from_latlon(41.0, 29.0) == "34"   # İstanbul
    assert cc.province_code_from_latlon(38.42, 27.14) == "35" # İzmir
    assert cc.province_code_from_latlon(39.93, 32.86) == "06" # Ankara
    assert cc.province_code_from_latlon(36.9, 30.7) == "07"   # Antalya


def test_province_code_from_latlon_missing_or_invalid_is_none():
    assert cc.province_code_from_latlon(None, 29.0) is None
    assert cc.province_code_from_latlon(41.0, None) is None
    assert cc.province_code_from_latlon("x", "y") is None

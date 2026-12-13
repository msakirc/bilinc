from ministry_facts.core.matcher import CatalogMatcher
from ministry_facts.core.models import MinistryEntry

def _e(marka="Ülfet", firma="Ülfet Gıda San. A.Ş.", gtin=None, province=None):
    return MinistryEntry(source="tarim:liste1", firma=firma, marka=marka, urun="X",
        violation="v", category_hint="", province=province, district=None, batch=None,
        announced_at=None, source_url="", raw={}, gtin=gtin)

def test_matches_existing_brand_diacritic_insensitive():
    cands = [{"id": "L9", "name": "ÜLFET", "entity_type": "brand"}]
    m = CatalogMatcher(lambda name: cands)
    assert m.match(_e(marka="Ülfet")) == "L9"

def test_prefers_brand_entity_type_over_others():
    cands = [{"id": "Lb", "name": "Ülfet", "entity_type": "business"},
             {"id": "Lr", "name": "Ülfet", "entity_type": "brand"}]
    m = CatalogMatcher(lambda name: cands)
    assert m.match(_e(marka="Ülfet")) == "Lr"

def test_no_match_returns_none():
    m = CatalogMatcher(lambda name: [{"id": "X", "name": "Başka Marka", "entity_type": "brand"}])
    assert m.match(_e(marka="Ülfet")) is None

def test_falls_back_to_firma_when_marka_unmatched():
    # marka="Acme" finds nothing; the firma (a longer legal name) is the one in catalog.
    def fetch(name):
        if name == "Acme": return []
        return [{"id": "Lf", "name": "Acme Gıda", "entity_type": "business"}]
    m = CatalogMatcher(fetch)
    e = _e(marka="Acme", firma="Acme Gıda San. ve Tic. Ltd. Şti.")
    assert m.match(e) == "Lf"

def test_short_name_not_matched():
    m = CatalogMatcher(lambda name: [{"id": "L1", "name": "AB", "entity_type": "brand"}])
    e = _e(marka="AB", firma="AB")
    assert m.match(e) is None


def test_gtin_exact_match_takes_priority_over_name():
    # The barcode identifies the exact product; gtin wins even when a name match exists.
    name_fetch = lambda name: [{"id": "Lname", "name": "Ülfet", "entity_type": "brand"}]
    gtin_fetch = lambda g: "Pgtin" if g == "8690000000142" else None
    m = CatalogMatcher(name_fetch, fetch_gtin=gtin_fetch)
    assert m.match(_e(marka="Ülfet", gtin="8690000000142")) == "Pgtin"


def test_falls_back_to_name_when_gtin_unmatched():
    m = CatalogMatcher(
        lambda name: [{"id": "L9", "name": "Ülfet", "entity_type": "brand"}],
        fetch_gtin=lambda g: None)
    assert m.match(_e(marka="Ülfet", gtin="8690000000142")) == "L9"


def test_gtin_ignored_when_no_fetch_gtin_configured():
    # Back-compat: a matcher built without a gtin fetcher uses name only.
    m = CatalogMatcher(lambda name: [{"id": "L9", "name": "Ülfet", "entity_type": "brand"}])
    assert m.match(_e(marka="Ülfet", gtin="8690000000142")) == "L9"


def test_gtin_fetch_failure_falls_back_to_name():
    def boom(g):
        raise RuntimeError("dynamo down")
    m = CatalogMatcher(
        lambda name: [{"id": "L9", "name": "Ülfet", "entity_type": "brand"}],
        fetch_gtin=boom)
    assert m.match(_e(marka="Ülfet", gtin="8690000000142")) == "L9"


# ---- Tier 1b: significant-token name match (no barcode) ------------------

def test_brand_matches_when_it_is_a_token_of_a_longer_catalog_name():
    # marka "Ülfet" should attach to the catalog "Ülfet Gıda Sanayi" entry
    # (generic nouns gıda/sanayi dropped -> {ulfet} == {ulfet}).
    cands = [{"id": "Lg", "name": "Ülfet Gıda Sanayi", "entity_type": "brand"}]
    m = CatalogMatcher(lambda name: cands)
    assert m.match(_e(marka="Ülfet", firma="Ülfet Gıda San. A.Ş.")) == "Lg"


def test_multiword_brand_matches_variant_spacing_and_suffix():
    cands = [{"id": "Lc", "name": "Toka-Kola İçecek A.Ş.", "entity_type": "brand"}]
    m = CatalogMatcher(lambda name: cands)
    assert m.match(_e(marka="Toka Kola", firma="Toka Kola Satış A.Ş.")) == "Lc"


def test_does_not_match_on_shared_generic_token_only():
    # "Acme Gıda" vs "Zeta Gıda": only the generic noun overlaps -> no match.
    cands = [{"id": "Lz", "name": "Zeta Gıda", "entity_type": "business"}]
    m = CatalogMatcher(lambda name: cands)
    assert m.match(_e(marka=None, firma="Acme Gıda San. ve Tic. Ltd. Şti.")) is None


def test_does_not_match_on_single_short_distinctive_token():
    # A 4-char distinctive token alone is too weak to merge different entities.
    cands = [{"id": "Lh", "name": "Acme Holding", "entity_type": "business"}]
    m = CatalogMatcher(lambda name: cands)
    assert m.match(_e(marka=None, firma="Acme Gıda Ltd. Şti.")) is None


def test_does_not_match_when_neither_token_set_is_subset():
    # {ulfet, cikolata} vs {ulfet, su}: intersect on ulfet but neither is a subset.
    cands = [{"id": "Ls", "name": "Ülfet Su", "entity_type": "brand"}]
    m = CatalogMatcher(lambda name: cands)
    assert m.match(_e(marka="Ülfet Çikolata", firma="Ülfet Çikolata A.Ş.")) is None


# ---- match tier (confidence) exposed via last_tier ----------------------

def test_last_tier_is_gtin_on_barcode_hit():
    m = CatalogMatcher(lambda n: [{"id": "L", "name": "Ülfet", "entity_type": "brand"}],
                       fetch_gtin=lambda g: "Pg")
    m.match(_e(marka="Ülfet", gtin="8690000000142"))
    assert m.last_tier == "gtin"


def test_last_tier_is_exact_on_exact_name():
    m = CatalogMatcher(lambda n: [{"id": "L9", "name": "ÜLFET", "entity_type": "brand"}])
    m.match(_e(marka="Ülfet"))
    assert m.last_tier == "exact"


def test_last_tier_is_fuzzy_on_significant_token_match():
    m = CatalogMatcher(lambda n: [{"id": "Lg", "name": "Ülfet Gıda Sanayi", "entity_type": "brand"}])
    m.match(_e(marka="Ülfet", firma="Ülfet Gıda A.Ş."))
    assert m.last_tier == "fuzzy"


def test_last_tier_none_when_unmatched():
    m = CatalogMatcher(lambda n: [{"id": "X", "name": "Başka", "entity_type": "brand"}])
    assert m.match(_e(marka="Ülfet")) is None
    assert m.last_tier is None


# ---- province disambiguation among same-name candidates -----------------

def test_province_picks_candidate_in_matching_city():
    cands = [{"id": "Lia", "name": "Acme", "entity_type": "business", "city_code": "34"},
             {"id": "Lib", "name": "Acme", "entity_type": "business", "city_code": "35"}]
    m = CatalogMatcher(lambda n: cands)
    # province İzmir -> code 35
    assert m.match(_e(marka=None, firma="Acme", province="İzmir")) == "Lib"


def test_province_ignored_when_candidates_have_no_city_code():
    cands = [{"id": "L1", "name": "Acme", "entity_type": "business"},
             {"id": "L2", "name": "Acme", "entity_type": "business"}]
    m = CatalogMatcher(lambda n: cands)
    # no city_code on candidates -> first preferred wins (back-compat)
    assert m.match(_e(marka=None, firma="Acme", province="İzmir")) == "L1"

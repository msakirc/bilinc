"""Raw Overture/FSQ category -> Bilinç taxonomy slug map.

Guards the contract the search index + serving builder both depend on: every mapped
slug is a real `categories` row (else the GSI1 `CAT#<slug>` browse silently returns
nothing), stale legacy slugs get repaired, and non-commercial POIs map to None.
"""
import catalog_categories as cat


def test_exact_and_keyword_map_to_valid_slugs():
    # exact entries
    assert cat.map_category_slug("turkish_restaurant") == "restoran-lokanta"
    assert cat.map_category_slug("coffee_shop") == "kafe-bar"
    assert cat.map_category_slug("elementary_school") == "okul"
    assert cat.map_category_slug("gas_station") == "benzin-istasyonu"
    # keyword fallback (NOT in EXACT)
    assert cat.map_category_slug("vegan_restaurant") == "restoran-lokanta"
    assert cat.map_category_slug("childrens_clothing_outlet") == "giyim-magazasi"
    assert cat.map_category_slug("private_dental_clinic") == "doktor-uzman"


def test_stale_legacy_slugs_are_repaired():
    # values older scraper maps wrote that are NOT in the live taxonomy
    assert cat.map_category_slug("otel-konaklama") == "otel"
    assert cat.map_category_slug("akaryakit") == "benzin-istasyonu"
    assert cat.map_category_slug("oto-servis") == "oto-tamir"
    assert cat.map_category_slug("egitim") == "okul"


def test_valid_slug_passes_through():
    assert cat.map_category_slug("restoran-lokanta") == "restoran-lokanta"
    assert cat.map_category_slug("kuafor-berber") == "kuafor-berber"


def test_every_map_target_is_a_valid_business_slug():
    """A target outside the seed taxonomy = a dead category browse. Catch it here."""
    targets = (set(cat.EXACT.values())
               | set(cat.SLUG_ALIASES.values())
               | {slug for _, slug in cat.KEYWORD_RULES})
    assert targets <= cat.VALID_BUSINESS_SLUGS, targets - cat.VALID_BUSINESS_SLUGS


def test_noncommercial_maps_to_none_and_flags():
    for raw in ("mosque", "park", "central_government_office",
                "software_development", "taxi_service", "machine_shop"):
        assert cat.map_category_slug(raw) is None, raw
        assert cat.is_noncommercial(raw) is True, raw


def test_added_categories_close_top_taxonomy_gaps():
    # the 4 buckets added 2026-06-27 for the biggest unmapped-commercial groups
    assert cat.map_category_slug("flowers_and_gifts_shop") == "cicekci"
    assert cat.map_category_slug("souvenir_shop") == "hediyelik"
    assert cat.map_category_slug("sporting_goods") == "spor-magazasi"
    assert cat.map_category_slug("arts_and_crafts") == "hobi"


def test_residue_routes_to_parent_diger_bucket():
    # a commercial row with no precise slug lands in its L1 parent's "Diğer" bucket
    eff = cat.effective_category_slug
    # a precise slug still beats the router
    assert eff({"public": {"category": "hair_salon"}}) == "kuafor-berber"
    # non-commercial is None, never bucketed into a Diğer
    assert eff({"public": {"category": "central_government_office"}}) is None


def test_owner_l2_promotions_map_to_precise_slugs():
    """Owner-approved promotions: 7 raw categories that used to land in a Diğer bucket
    now have their own precise L2 slug (3-place edit: VALID_BUSINESS_SLUGS + EXACT + SQL)."""
    cases = {
        "surgical_appliances_and_supplies": "medikal-malzeme",
        "medical_supply": "medikal-malzeme",
        "musical_instrument_store": "muzik-aletleri",
        "gun_and_ammo": "av-malzemeleri",
        "home_security": "guvenlik-sistemleri",
        "music_and_dvd_store": "muzik-market",
        "rv_park": "karavan-alani",
        "party_supply": "parti-kostum",
        "costume_store": "parti-kostum",
    }
    for raw, slug in cases.items():
        assert cat.map_category_slug(raw) == slug, f"map_category_slug({raw!r}) should be {slug!r}"
        assert slug in cat.VALID_BUSINESS_SLUGS, f"{slug!r} missing from VALID_BUSINESS_SLUGS"


def test_parent_bucket_targets_are_valid_and_cover_every_l1():
    assert cat.DIGER_SLUGS <= cat.VALID_BUSINESS_SLUGS
    assert {l1 for _, l1 in cat.PARENT_KEYWORDS} <= set(cat.L1_DIGER)


def test_empty_and_none_are_safe():
    assert cat.map_category_slug(None) is None
    assert cat.map_category_slug("") is None
    assert cat.is_noncommercial(None) is False


def test_effective_category_prefers_raw_then_existing_slug():
    # raw category wins over a (possibly stale) stored slug
    rec = {"public": {"category": "hair_salon", "category_slug": "restoran-lokanta"}}
    assert cat.effective_category_slug(rec) == "kuafor-berber"
    # raw missing/unmappable -> fall back to mapping the stored slug
    rec2 = {"public": {"category": None, "category_slug": "restoran-lokanta"}}
    assert cat.effective_category_slug(rec2) == "restoran-lokanta"
    # neither precise nor router-classifiable -> None
    assert cat.effective_category_slug({"public": {"category": "zzz_unknown_42"}}) is None


def test_effective_district():
    assert cat.effective_district({"public": {"district": "Kadıköy"}}) == "Kadıköy"
    assert cat.effective_district({"public": {}}) is None
    assert cat.effective_district({"public": {"district": "  "}}) is None

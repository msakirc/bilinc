import catalog_common as cc

def biz(name, lat=None, lon=None):
    return {"entity_type": cc.ENTITY_BUSINESS, "name": name, "lat": lat, "lon": lon, "attrs": {}}

def test_business_same_name_within_radius_matches():
    a = biz("Fincanzade Kadıköy", 40.9901, 29.0270)
    b = biz("Fincanzade", 40.9902, 29.0271)
    assert cc.match_business(a, b) is True

def test_business_far_apart_no_match():
    a = biz("Fincanzade", 40.9901, 29.0270)
    b = biz("Fincanzade", 41.0150, 28.9790)  # ~5km
    assert cc.match_business(a, b) is False

def test_business_no_geo_does_not_match_when_require_geo():
    a = biz("Fincanzade")
    b = biz("Fincanzade", 40.99, 29.02)
    assert cc.match_business(a, b) is False  # online: geo required (m2)


def test_business_generic_only_tokens_do_not_merge():
    # Two different law offices ~50m apart sharing only the generic "hukuk bürosu"
    # must NOT merge -- generic business-type tokens + geo is the over-merge driver.
    a = biz("Ata Hukuk Bürosu", 41.0000, 29.0000)
    b = biz("Bek Hukuk Bürosu", 41.0000, 29.00060)  # ~50m east
    assert cc.match_business(a, b) is False


def test_business_generic_guzellik_salonu_no_merge():
    a = biz("Yağmur Güzellik Salonu", 41.0, 29.0)
    b = biz("Dilara Güzellik Salonu", 41.0, 29.0003)
    assert cc.match_business(a, b) is False


def test_business_shared_brand_token_still_merges():
    # Shares a real (non-generic) token "voltas" -> legitimate same-place merge stays.
    a = biz("Voltaş", 41.0, 29.0)
    b = biz("Voltaş Mega", 41.0, 29.0002)
    assert cc.match_business(a, b) is True


def prod(name, brand=None, gtin=None):
    r = {"entity_type": cc.ENTITY_PRODUCT, "name": name, "attrs": {}, "keys": {}}
    if brand:
        r["attrs"]["brand"] = brand
    if gtin:
        r["keys"]["gtin"] = gtin
    return r


def test_same_name_size_variants_same_brand_merge():
    # brand-products.py dropped its Supabase-only _collapse_variants(); merge-catalog's product
    # matcher must now fold same-name, same-brand, keyless (no-GTIN) size variants into one
    # canonical (name jaccard 1.0 + brand gate). This is the replacement for that dedup.
    a = prod("Ülfet Çikolatalı Gofret", brand="Ülfet")
    b = prod("Ülfet Çikolatalı Gofret", brand="Ülfet")
    assert cc.match_product(a, b) is True


def test_same_name_different_brand_products_do_not_merge():
    # Generic product-type names are identical across companies -> the brand gate must keep
    # different brands' products apart (else one brand's facts land on another's).
    a = prod("Doğal Kaynak Suyu", brand="Hayat")
    b = prod("Doğal Kaynak Suyu", brand="Pınarköy")
    assert cc.match_product(a, b) is False


def test_dealer_brand_bare_name_does_not_merge():
    # 1,600+ independent "Yeltek" dealer/service shops carry NO brand key -- the brand
    # is their only shared token, so two distinct shops in one district must NOT merge
    # (else one bad dealer's review smears the brand + every other dealer). Same-shop
    # dupes dedupe via location strong keys (gers/osm/fsq), not fuzzy name.
    a = biz("Yeltek", 41.0, 29.0)
    b = biz("Yeltek", 41.0, 29.0003)
    assert cc.match_business(a, b) is False
    # even with shared generic service words, still only the brand discriminates -> no merge
    c = biz("Yeltek Yetkili Servis", 41.0, 29.0)
    d = biz("Yeltek Yetkili Servis", 41.0, 29.0003)
    assert cc.match_business(c, d) is False


def test_dealer_brand_with_distinctive_token_still_merges():
    # A dealer WITH its own distinctive token (owner/trade name) still dedupes correctly --
    # the guard only blocks when the brand is the SOLE discriminating token.
    a = biz("Yeltek Yılmaz Ticaret", 41.0, 29.0)
    b = biz("Yeltek Yılmaz", 41.0, 29.0002)
    assert cc.match_business(a, b) is True


def test_retail_chain_not_treated_as_dealer_brand():
    # Retail chains (Sepetçi/Voltaş) are NOT in the dealer-brand set: sparse branches,
    # legit same-branch fuzzy dedup preserved (a different design problem, deferred).
    a = biz("Sepetçi Şişli", 41.06, 28.98)
    b = biz("Sepetçi", 41.06, 28.9801)
    assert cc.match_business(a, b) is True


def test_business_pure_name_variant_still_merges():
    # Same token set, reordered -> still a variant of the same place.
    a = biz("Seher Hotel", 41.0, 29.0)
    b = biz("Hotel Seher", 41.0, 29.0001)
    assert cc.match_business(a, b) is True


def test_capital_dotted_i_folds_to_ascii_i_not_a_fragment():
    # Python str.lower() turns 'İ' (U+0130) into 'i' + U+0307 (combining dot above),
    # a TWO-char sequence. tr_fold must strip the stray combining mark, else name_tokens'
    # regex splits the word on it -> the leading 'i' is dropped (len<=1) -> a fragment.
    assert cc.name_tokens("İstanbul") == {"istanbul"}
    assert cc.name_tokens("İzmir") == {"izmir"}
    assert cc.name_tokens("İnferno") == {"inferno"}
    # all-caps splits at EVERY capital İ: 'DENİZLİ'.lower() -> 'deni̇zli̇'
    assert cc.name_tokens("DENİZLİ") == {"denizli"}


def test_tr_fold_handles_both_lower_first_and_fold_first_paths():
    # lower()-then-fold path (name_tokens/slugify): combining dot must be stripped.
    assert cc.tr_fold("İ".lower()) == "i"
    # fold()-then-lower path (district/province lookups): precomposed İ -> ascii I unchanged.
    assert cc.tr_fold("İ") == "I"


def test_capital_i_distinctive_name_merges_after_fold_fix():
    # "İnferno" is a distinctive business name, not a generic geo/venue fragment.
    # Pre-fix it folded to the stoplisted fragment 'nferno' (generic-only -> no merge).
    a = biz("İnferno", 41.0, 29.0)
    b = biz("İnferno", 41.0, 29.0002)
    assert cc.match_business(a, b) is True


def test_tr_fold_recomposes_decomposed_turkish_letters():
    # Some source feeds (~800 Overture names) carry NFD/DECOMPOSED Turkish chars:
    # 'ç' as c + U+0327 (combining cedilla), 'ü' as u + U+0308. Left decomposed,
    # TR_MAP's precomposed rules miss them and name_tokens' regex splits the word on
    # the stray combining mark (same fragment bug as capital-İ). tr_fold NFC-normalizes.
    import unicodedata
    alacati_nfd = unicodedata.normalize("NFD", "Alaçatı")
    assert alacati_nfd != "Alaçatı"                 # sanity: input really is decomposed
    assert cc.name_tokens(alacati_nfd) == {"alacati"}
    guzel_nfd = unicodedata.normalize("NFD", "Güzel Salon")
    assert cc.name_tokens(guzel_nfd) == {"guzel", "salon"}

def test_product_same_brand_name_jaccard():
    a = {"name": "Kola Zero 330ml", "attrs": {"brand": "TokaKola"}}
    b = {"name": "Kola Zero", "attrs": {"brand": "tokakola"}}
    assert cc.match_product(a, b) is True


def test_product_brandless_generic_names_do_not_merge():
    # Different companies' products with an identical GENERIC name but no brand attr
    # must NOT merge -- else one brand's facts land on another brand's product.
    a = {"name": "Doğal Kaynak Suyu", "attrs": {}}
    b = {"name": "Doğal Kaynak Suyu", "attrs": {}}
    assert cc.match_product(a, b) is False


def test_product_one_brand_missing_does_not_merge():
    a = {"name": "Karışık Meyve Suyu", "attrs": {"brand": "Meyvem"}}
    b = {"name": "Karışık Meyve Suyu", "attrs": {}}
    assert cc.match_product(a, b) is False


def test_product_different_brands_do_not_merge():
    a = {"name": "Taze Kaşar", "attrs": {"brand": "Sütköy"}}
    b = {"name": "Taze Kaşar", "attrs": {"brand": "Yayla"}}
    assert cc.match_product(a, b) is False


def test_product_different_gtin_does_not_fuzzy_merge():
    # Same brand, Jaccard >= 0.6 names, but DISTINCT barcodes = distinct SKUs (flavor/size).
    # The barcode is authoritative; the strong-key tier already merges same-gtin pairs.
    a = {"name": "Ülfet Bitter Çikolata 60", "attrs": {"brand": "Ülfet"}, "keys": {"gtin": "08690000000011"}}
    b = {"name": "Ülfet Bitter Çikolata 80", "attrs": {"brand": "Ülfet"}, "keys": {"gtin": "08690000000022"}}
    assert cc.name_jaccard(a["name"], b["name"]) >= cc.PRODUCT_JACCARD   # would merge w/o the gtin guard
    assert cc.match_product(a, b) is False


def test_product_brandless_gtin_one_side_still_merges():
    # When a gtin is absent on a side, fall back to brand+name fuzzy (can't decide by barcode).
    a = {"name": "Kola Zero 330ml", "attrs": {"brand": "TokaKola"}, "keys": {"gtin": "08690000000011"}}
    b = {"name": "Kola Zero", "attrs": {"brand": "tokakola"}, "keys": {}}
    assert cc.match_product(a, b) is True

def test_business_single_token_venue_hub_does_not_subset_merge():
    # A bare venue/district POI ("Kanyon") must NOT subset-merge into every tenant that
    # contains it -- that single-token hub is what chains a mall's distinct tenants.
    a = biz("Kanyon", 41.0, 29.0)
    b = biz("Büyükşef Kanyon", 41.0, 29.00005)  # ~5m, subset only via the venue token
    assert cc.match_business(a, b) is False


def test_business_brand_with_district_still_merges():
    # "Fincanzade" <- "Fincanzade Kadıköy": shares the BRAND token; Jaccard 0.5 keeps it.
    a = biz("Fincanzade", 41.0, 29.0)
    b = biz("Fincanzade Kadıköy", 41.0, 29.00005)
    assert cc.match_business(a, b) is True


def test_business_two_token_venue_hub_does_not_merge():
    # A bare "<Mall> Center/AVM/Forum" record jaccard-matches every tenant containing the
    # venue name (0.5) and hubs the whole mall. A pure venue name has no real token -> blocked.
    mall = biz("Kurgu Center", 41.0, 29.0)
    tenant = biz("Elmatek Kurgu Center", 41.0, 29.00005)  # ~5m, same mall
    assert cc.match_business(mall, tenant) is False
    assert cc.match_business(biz("Marmara Plaza", 41.0, 29.0),
                             biz("Sporla Store Marmara Plaza", 41.0, 29.00005)) is False


def test_business_category_word_hub_does_not_merge():
    # bare "Shoes" / "Pırlanta" (category word) must not hub all "X Shoes" tenants
    assert cc.match_business(biz("Shoes", 41.0, 29.0),
                             biz("Anduz Shoes", 41.0, 29.00005)) is False
    # and two different shops sharing only the category word never merge
    assert cc.match_business(biz("Anduz Shoes", 41.0, 29.0),
                             biz("Ayten Shoes", 41.0, 29.00005)) is False


def test_business_distinct_mall_tenants_do_not_merge():
    # Apple and Zümrüt in the same mall share only the venue tokens -> distinct entities.
    assert cc.match_business(biz("Elmatek Kurgu Center", 41.0, 29.0),
                             biz("Zümrüt Kurgu Center", 41.0, 29.00005)) is False


def test_bbox_diameter_m():
    assert cc.bbox_diameter_m((41.0, 29.0, 41.0, 29.0)) == 0.0
    wide = (41.0, 29.0, 41.0, 29.0024)   # ~200 m east-west at lat 41
    assert 180 < cc.bbox_diameter_m(wide) < 220


def test_matcher_for_returns_callable():
    assert callable(cc.matcher_for(cc.ENTITY_BRAND))
    assert cc.matcher_for("nope") is None


import pytest


@pytest.fixture
def extra_generic():
    """Set cc.EXTRA_GENERIC for one test and ALWAYS reset it (mutable module global —
    otherwise it bleeds into the default-empty pure-matcher tests)."""
    saved = cc.EXTRA_GENERIC
    def _set(tokens):
        cc.set_extra_generic(tokens)   # setter keeps the precomputed _EFFECTIVE_GENERIC in sync
    yield _set
    cc.set_extra_generic(saved)


def test_district_hub_blocked_when_geo_token_is_generic(extra_generic):
    # 'gebze' is a district -> in EXTRA_GENERIC. Two different-brand tenants sharing only
    # the place tokens must NOT merge.
    extra_generic({"gebze"})
    a = biz("Ekranmarkt Gebze Plaza", 40.80, 29.43)
    b = biz("Vitrinkent Gebze Plaza", 40.80, 29.4301)
    assert cc.match_business(a, b) is False


def test_mined_mall_hub_blocked(extra_generic):
    # 'camlipark' is NOT in GENERIC_BIZ_TOKENS, so this genuinely exercises the EXTRA_GENERIC
    # injection (not the empty-real early return).
    extra_generic({"camlipark"})
    a = biz("Elmatek Çamlıpark", 41.0, 29.0)
    b = biz("Vitrinkent Çamlıpark", 41.0, 29.00005)
    assert cc.match_business(a, b) is False


def test_legit_chain_still_merges_with_extra_generic_set(extra_generic):
    # 'kumru' is exempted (single-token brand) so it is NOT in EXTRA_GENERIC -> still merges.
    extra_generic({"gebze", "palladium"})
    assert cc.match_business(biz("Kumru", 41.0, 29.0),
                             biz("Kumru Kadıköy", 41.0, 29.00005)) is True


def test_residual_mall_tokens_do_not_hub_tenants():
    # 2026-07 hand top-up: newly-stoplisted un-listed malls must not fuzzy-merge distinct
    # tenants (each tenant's only shared real token is the venue name, now generic).
    assert cc.match_business(biz("Özkurgu Torium AVM", 41.0, 29.0),
                             biz("Sporla Torium AVM", 41.0, 29.00005)) is False
    assert cc.match_business(biz("Parlaktek Bahçekent AVM", 41.0, 29.0),
                             biz("Tevo Bahçekent AVM", 41.0, 29.00005)) is False

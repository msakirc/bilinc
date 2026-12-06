"""Data-driven hub mining (offline, deterministic, pre-merge). Two products:
SINGLE_TOKEN_BRANDS (raw single-token brand names -> protected from stoplisting) and
MINED_HUBS (un-listed venue tokens that hub tenants, caught by a support ratio =
distinct-standalone-cobrands / sole_count >= 2.0). See spec §1.3/§1.5."""
import catalog_common as cc
import catalog_hubs as ch


def _brand(name):
    return {"entity_type": cc.ENTITY_BRAND, "name": name}


def test_single_token_brand_names_only_single_token():
    # NB use brands WITHOUT Turkish 'İ' — name_tokens("Ucuzcu") folds to {"bi"} (İ -> i +
    # combining dot, stripped; leftover 'm' is len-1 and dropped). "Pamukça" folds cleanly.
    raw = [_brand("Kumru"), _brand("Köfteci Mahir"), _brand("Pamukça")]
    stb = ch.single_token_brand_names(raw)
    assert "kumru" in stb
    assert "pamukca" in stb
    assert "yusuf" not in stb and "kofteci" not in stb   # multi-token brand contributes nothing


def test_mine_hubs_flags_a_mall_not_a_chain():
    # Use 'camlipark' — a synthetic token NOT in GENERIC_BIZ_TOKENS and not a district,
    # so it survives base-generic subtraction and can be mined. (Named-mall list in
    # GENERIC_BIZ_TOKENS stays; mining is ADDITIVE for genuinely un-listed hubs.)
    # 'camlipark' stands alone twice, embeds with 6 distinct tenant brands -> 6/2 = 3.0 -> hub.
    names = ["Çamlıpark", "Çamlıpark AVM",
             "Elmatek Çamlıpark", "Vitrinkent Çamlıpark", "Ayva Çamlıpark",
             "Tevo Çamlıpark", "Kadife Çamlıpark", "Sporla Çamlıpark"]
    hubs = ch.mine_hubs(names, single_token_brands=frozenset())
    assert "camlipark" in hubs

    # 'voltas' stands alone 3x but embeds with only 1 distinct extra token -> ratio 0.33 -> not a hub.
    chain = ["Voltaş", "Voltaş", "Voltaş", "Voltaş Mega"]
    assert "voltas" not in ch.mine_hubs(chain, single_token_brands=frozenset())


def test_mine_hubs_respects_single_token_brand_exemption():
    # Without exemption 'kumru' WOULD be mined (sole=2, 5 distinct multi-char cobrands, 5/2=2.5>=2);
    # the exemption keeps it out.
    names = ["Kumru", "Kumru", "Pamukça Kumru", "Ayva Kumru", "Tevo Kumru", "Kadife Kumru", "Sporla Kumru"]
    assert "kumru" in ch.mine_hubs(names, single_token_brands=frozenset())          # would-be hub
    assert "kumru" not in ch.mine_hubs(names, single_token_brands=frozenset({"kumru"}))  # exempted


def test_build_extra_generic_is_geo_minus_brands():
    # build_extra_generic ships GEO_STOPWORDS only (MINED_HUBS is deliberately unwired —
    # noise-dominated at full-corpus scale; see catalog_hubs docstring). mine_hubs stays
    # unit-tested above for future use.
    extra = ch.build_extra_generic(single_token_brands=frozenset({"kumru"}))
    assert "gebze" in extra              # district gazetteer token present
    assert "kumru" not in extra           # single-token brand exempted (a Sivas district)
    assert "camlipark" not in extra       # mined hubs are NOT included

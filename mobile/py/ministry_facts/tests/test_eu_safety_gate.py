"""EU Safety Gate weekly-report XML source (revived 2026-07-21).

normalize_to_entry now maps a flat dict of a notification's XML child tags (brand/product/
barcode/countryOfOrigin/danger/riskType/caseNumber). Plus pure-parser tests over real
weekly-report LIST/DETAIL XML shapes (no network)."""
from ministry_facts.sources import eu_safety_gate as eu
from ministry_facts.sources.eu_safety_gate import (
    normalize_to_entry, parse_report_list, parse_report_detail, _iso_date, _first_gtin,
)
from ministry_facts.core.category import map_category


# --- normalize_to_entry (flat notification dict) ---------------------------------------

def _note(**kw):
    base = {"brand": "ToyCo", "product": "Oyuncak Ayı", "countryOfOrigin": "Türkiye",
            "riskType": "Chemical", "danger": "Yüksek kurşun", "caseNumber": "A12345",
            "report_date": "2026-02-01"}
    base.update(kw)
    return base


def test_maps_notification_to_entry_for_turkey_origin():
    e = normalize_to_entry(_note())
    assert e is not None
    assert e.source == "eu_safety_gate"
    assert e.marka == "ToyCo" and e.urun == "Oyuncak Ayı"
    # violation is the mapped Turkish riskType phrase; category_hint keeps the raw
    # English riskType (category.py._eu_risk classifies off it).
    assert e.category_hint == "Chemical" and e.violation == "Kimyasal risk"
    assert e.announced_at == "2026-02-01"
    assert e.raw["alert_id"] == "A12345"


# --- riskType -> Turkish violation (Safety Gate export is English; Türkiye isn't an EU
#     language, so the statement's violation is built from the mapped risk type) ---------

def test_risk_type_tr_mapping():
    assert eu.risk_type_tr("Chemical") == "Kimyasal risk"
    assert eu.risk_type_tr("Injuries") == "Yaralanma riski"
    assert eu.risk_type_tr("Fire") == "Yangın riski"
    assert eu.risk_type_tr("Electric shock") == "Elektrik çarpması riski"
    # slash-joined multi-risk value -> unique phrases joined
    assert eu.risk_type_tr("Chemical / Choking") == "Kimyasal risk / Boğulma riski (küçük parçalar)"
    # empty / unknown -> generic Turkish, never English
    assert eu.risk_type_tr("") == "Güvenli olmayan ürün"
    assert eu.risk_type_tr("Something Novel") == "Güvenli olmayan ürün"


def test_risk_type_tr_preserves_source_order():
    # the authority lists the primary risk first — mapping must NOT reorder to _RISK_TR order
    assert eu.risk_type_tr("Choking / Chemical") == "Boğulma riski (küçük parçalar) / Kimyasal risk"
    assert eu.risk_type_tr("Chemical / Choking") == "Kimyasal risk / Boğulma riski (küçük parçalar)"


def test_risk_type_tr_specific_beats_generic_damage():
    # "damage" is a last-resort key; a more specific hazard in the same token still wins
    assert eu.risk_type_tr("Damage to hearing") == "İşitme hasarı riski"
    assert eu.risk_type_tr("Damages") == "Maddi hasar riski"


def test_pages_default_and_env_override(monkeypatch):
    monkeypatch.delenv("SAFETYGATE_PAGES", raising=False)
    assert eu.EuSafetyGateSource().pages == 20            # default
    assert eu.EuSafetyGateSource(pages=5).pages == 5      # explicit wins
    monkeypatch.setenv("SAFETYGATE_PAGES", "40")
    assert eu.EuSafetyGateSource().pages == 40            # env override (backfill)
    assert eu.EuSafetyGateSource(pages=5).pages == 5      # explicit still wins over env


def test_violation_ignores_english_danger():
    # the English free-text <danger> is discarded; violation comes from the mapped riskType
    e = normalize_to_entry(_note(riskType="Injuries", danger="The item can break under load."))
    assert e is not None and e.violation == "Yaralanma riski"


def test_raw_persists_source_fields_for_backfill():
    # riskType/danger/brand/product must survive into raw (fact_sources.raw_json) so a
    # statement rebuild is possible without re-scraping.
    e = normalize_to_entry(_note(riskType="Chemical", danger="Yüksek kurşun"))
    assert e.raw["riskType"] == "Chemical" and e.raw["danger"] == "Yüksek kurşun"
    assert e.raw["brand"] == "ToyCo" and e.raw["product"] == "Oyuncak Ayı"
    assert e.raw["alert_id"] == "A12345"


def test_map_category_still_classifies_off_english_hint():
    # violation is now Turkish; category must still classify via the English category_hint
    assert map_category(normalize_to_entry(_note(riskType="Chemical"))) == "health"
    assert map_category(normalize_to_entry(_note(riskType="Choking"))) == "health"
    assert map_category(normalize_to_entry(_note(riskType="Environment"))) == "environmental"
    assert map_category(normalize_to_entry(_note(riskType="Injuries"))) == "safety"


def test_skips_non_turkey_origin():
    assert normalize_to_entry(_note(countryOfOrigin="China")) is None


def test_does_not_false_match_austria_or_australia():
    for origin in ("Austria", "Australia", "Central African Republic"):
        assert normalize_to_entry(_note(countryOfOrigin=origin)) is None


def test_matches_turkey_variants_and_iso_code():
    for origin in ("Türkiye", "Turkey", "TURKIYE", "tr", "TR"):
        assert normalize_to_entry(_note(countryOfOrigin=origin)) is not None


def test_falls_back_to_product_when_brand_missing():
    e = normalize_to_entry(_note(brand="", product="Table"))
    assert e is not None and e.firma == "Table" and e.marka is None and e.urun == "Table"


def test_skips_when_no_brand_and_no_product():
    assert normalize_to_entry(_note(brand="", product="", name="")) is None


def test_captures_barcode_as_gtin():
    assert normalize_to_entry(_note(barcode="8690000000142")).gtin == "8690000000142"


def test_invalid_barcode_yields_no_gtin():
    assert normalize_to_entry(_note(barcode="nan")).gtin is None


def test_no_barcode_yields_no_gtin():
    assert normalize_to_entry(_note()).gtin is None


def test_concatenated_barcodes_yield_no_false_gtin():
    # run-together multi-GTIN blob (no separator) must NOT become a bogus gtin
    assert normalize_to_entry(_note(barcode="50558623440025055862344408539154")).gtin is None


def test_separated_barcodes_take_first_valid():
    assert normalize_to_entry(_note(barcode="8690000000142, 8690504080022")).gtin == "8690000000142"


# --- helpers ---------------------------------------------------------------------------

def test_iso_date_conversions():
    assert _iso_date("17/07/2026") == "2026-07-17"
    assert _iso_date("2026-07-17") == "2026-07-17"
    assert _iso_date("") is None
    assert _iso_date("garbage") is None


def test_first_gtin_variants():
    assert _first_gtin("8690000000142") == "8690000000142"
    assert _first_gtin("8690000000142 8690504080022") == "8690000000142"
    assert _first_gtin("") is None
    assert _first_gtin("nan") is None


# --- pure XML parsers (real export shapes) ---------------------------------------------

_LIST_XML = """<?xml version="1.0" encoding="UTF-8"?><Safety-Gate>
  <weeklyReport><reference>Report-2026-28</reference><publicationDate>17/07/2026</publicationDate>
    <URL>https://ec.europa.eu/safety-gate-alerts/api/download/weeklyReport/detail/xml/10000314?language=2005&amp;search=WEB_REPORT%7C:%7C10000314,</URL></weeklyReport>
  <weeklyReport><reference>Report-2026-27</reference><publicationDate>10/07/2026</publicationDate>
    <URL>https://ec.europa.eu/safety-gate-alerts/api/download/weeklyReport/detail/xml/10000313?language=2005&amp;search=WEB_REPORT%7C:%7C10000313,</URL></weeklyReport>
</Safety-Gate>"""

_DETAIL_XML = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Safety-Gate>
  <report_date>17/07/2026</report_date><report_week>28</report_week>
  <notifications><order>1</order><caseNumber>SR/00001/26</caseNumber>
    <category>Furniture</category><product>Table</product><brand></brand>
    <barcode>86999990000124</barcode><riskType>Injuries</riskType>
    <danger>The table can easily break under weight.</danger>
    <countryOfOrigin>Türkiye</countryOfOrigin></notifications>
  <notifications><order>2</order><caseNumber>SR/09999/26</caseNumber>
    <product>Widget</product><brand> AcmeCN </brand>
    <countryOfOrigin>China</countryOfOrigin></notifications>
</Safety-Gate>"""


def test_parse_report_list():
    rows = parse_report_list(_LIST_XML)
    assert rows == [("10000314", "2026-07-17"), ("10000313", "2026-07-10")]


def test_parse_report_detail_and_end_to_end_filter():
    report_date, notes = parse_report_detail(_DETAIL_XML)
    assert report_date == "2026-07-17"
    assert len(notes) == 2
    entries = [normalize_to_entry({**n, "report_date": report_date}) for n in notes]
    kept = [e for e in entries if e is not None]
    # only the Türkiye-origin row survives; China dropped
    assert len(kept) == 1
    e = kept[0]
    assert e.urun == "Table" and e.firma == "Table" and e.gtin == "86999990000124"
    assert e.announced_at == "2026-07-17" and e.raw["alert_id"] == "SR/00001/26"

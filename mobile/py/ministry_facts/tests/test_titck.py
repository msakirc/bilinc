import re
from pathlib import Path

import pytest

from ministry_facts.sources.titck import parse_table, extract_gtin, _clean_product_name
from ministry_facts.sources.base import SchemaError

FIX = Path(__file__).parent / "fixtures" / "titck_113.html"


def test_parses_rows_into_entries():
    html = FIX.read_text(encoding="utf-8")
    entries = list(parse_table(html, "titck:113"))
    assert len(entries) > 0
    e = entries[0]
    assert e.source == "titck:113"
    assert e.firma            # non-empty firm
    assert e.violation        # non-empty reason


# ---- in-text barcode -> gtin (enables the GTIN match tier) ---------------

def test_extract_gtin_from_labelled_barcode_either_order():
    assert extract_gtin("8690000000104 Barkod numaralı ÖRNEKSAÇ") == "8690000000104"
    assert extract_gtin("Kurgulux Serum - Barkod: 8690000000111") == "8690000000111"


def test_extract_gtin_rejects_lot_and_short_numbers():
    assert extract_gtin("Lot 1183722A SKT:04.2027") is None
    assert extract_gtin("Parti 12345") is None


def test_parse_table_populates_gtin_for_rows_with_barcode():
    html = FIX.read_text(encoding="utf-8")
    gtins = [e.gtin for e in parse_table(html, "titck:113") if e.gtin]
    assert "8690000000104" in gtins


# ---- barcode noise stripped from product name ---------------------------

def test_clean_product_name_leading_barcode_label():
    assert (
        _clean_product_name("8690000000104 Barkod numaralı ÖRNEKSAÇ - Hair Mask")
        == "ÖRNEKSAÇ - Hair Mask"
    )


def test_clean_product_name_trailing_barcode_label():
    assert (
        _clean_product_name("Kurgulux Serum - Barkod: 8690000000111")
        == "Kurgulux Serum"
    )


def test_clean_product_name_both_label_orders_and_trailing_empty_label():
    assert (
        _clean_product_name(
            "8690000000104  Barkod numaralı ÖRNEKSAÇ - Altın Paket - Barkod:"
        )
        == "ÖRNEKSAÇ - Altın Paket"
    )


def test_clean_product_name_barkod_no_variant():
    assert (
        _clean_product_name("8690000000128 Barkod No: Masalcilt Skin Care Spray 200 ml")
        == "Masalcilt Skin Care Spray 200 ml"
    )


def test_clean_product_name_nbsp_collapsed():
    assert (
        _clean_product_name("8690000000135 Barkod Numaralı\xa0SENARYO - SHAMPOO TANGERINE")
        == "SENARYO - SHAMPOO TANGERINE"
    )


def test_clean_product_name_empty_after_clean_is_none():
    assert _clean_product_name("8690000000104 Barkod numaralı") is None
    assert _clean_product_name("Barkod: 8690000000111") is None
    assert _clean_product_name("") is None
    assert _clean_product_name(None) is None


def test_parse_table_urun_cleaned_for_known_row():
    html = FIX.read_text(encoding="utf-8")
    entries = list(parse_table(html, "titck:113"))
    by_gtin = {e.gtin: e for e in entries if e.gtin}
    assert "ÖRNEKSAÇ" in by_gtin["8690000000104"].urun
    # gtin still extracted despite the name being cleaned
    assert by_gtin["8690000000104"].gtin == "8690000000104"


def test_parse_table_no_barcode_noise_in_any_urun():
    html = FIX.read_text(encoding="utf-8")
    digit_run = re.compile(r"\b\d{8,14}\b")
    for e in parse_table(html, "titck:113"):
        if not e.urun:
            continue
        assert "Barkod" not in e.urun, e.urun
        assert "barkod" not in e.urun, e.urun
        assert not digit_run.search(e.urun), e.urun


# ---- A1: schema-drift guard ---------------------------------------------

def test_parse_table_raises_schema_error_on_unknown_headers():
    # Headers found, but none recognised -> every row would silently yield 0
    # firma. That is drift, not "empty list"; must raise loudly.
    html = (
        "<table><thead><tr><th>Foo</th><th>Bar</th></tr></thead>"
        "<tbody><tr><td>x</td><td>y</td></tr></tbody></table>"
    )
    with pytest.raises(SchemaError):
        list(parse_table(html, "titck:113"))


def test_parse_table_no_raise_on_known_headers_zero_data_rows():
    # Recognised headers but legitimately no data rows -> empty, NO raise.
    html = (
        "<table><thead><tr><th>Firma</th><th>Ürün</th><th>Gerekçe</th></tr>"
        "</thead><tbody></tbody></table>"
    )
    assert list(parse_table(html, "titck:113")) == []


def test_real_fixture_still_parses_without_schema_error():
    html = FIX.read_text(encoding="utf-8")
    entries = list(parse_table(html, "titck:113"))
    assert len(entries) > 300

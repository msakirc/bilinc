"""Strong-key validation in make_record.

A NaN/sentinel/non-numeric gtin must NOT survive into a record's keys. If it does,
merge-catalog's tier-1 strong-key union collapses EVERY barcodeless product onto a
single ("gtin","nan") cluster -- silent catastrophic false-merge. The contract layer
(make_record) is the one place to enforce this so every scraper benefits.
"""
import math
import catalog_common as cc


def _product(keys):
    return cc.make_record(
        entity_type=cc.ENTITY_PRODUCT, source="off", source_id="x",
        name="Some Product", keys=keys,
    )


def test_make_record_drops_nan_float_gtin():
    # float('nan') is truthy and str(nan) == "nan" -> the old `if v` kept it.
    rec = _product({"gtin": float("nan")})
    assert "gtin" not in rec["keys"]


def test_make_record_drops_string_sentinel_gtins():
    for bad in ("nan", "none", "null", "", "  ", "N/A"):
        rec = _product({"gtin": bad})
        assert "gtin" not in rec["keys"], f"kept bad gtin {bad!r}"


def test_make_record_drops_non_numeric_gtin():
    rec = _product({"gtin": "abc123"})
    assert "gtin" not in rec["keys"]


def test_make_record_drops_too_short_gtin():
    rec = _product({"gtin": "123"})  # GTIN is 8-14 digits
    assert "gtin" not in rec["keys"]


def test_make_record_keeps_valid_gtin():
    rec = _product({"gtin": "8690504080268"})
    assert rec["keys"]["gtin"] == "8690504080268"


def test_make_record_recovers_pandas_float_gtin():
    # A numeric pandas column stringifies a barcode as "8690504080268.0".
    rec = _product({"gtin": "8690504080268.0"})
    assert rec["keys"]["gtin"] == "8690504080268"


def test_make_record_keeps_non_gtin_keys_non_numeric():
    # gtin-specific numeric rule must NOT reject other strong keys.
    rec = cc.make_record(
        entity_type=cc.ENTITY_BRAND, source="wd", source_id="x",
        name="Some Brand", keys={"wikidata": "Q12345"},
    )
    assert rec["keys"]["wikidata"] == "Q12345"

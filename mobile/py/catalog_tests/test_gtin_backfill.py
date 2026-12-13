"""Offline tests for catalog_gtin_backfill.backfill (no AWS, no network).

Drives the reconcile core against the catalog suite's composite-schema FakeTable
(the same twin test_catalog_gtin_lookup uses), feeding an explicit in-memory list
of product items instead of a live DynamoDB scan. The live --write / boto3 scan
path is NEVER exercised here.
"""
from catalog_tests.test_dynamostore_shaping import FakeTable
from catalog_store import DynamoStore
from ministry_facts.core import stores
from catalog_gtin_backfill import backfill


def _product(cid, gtin, name="P"):
    """A catalog PRODUCT item as it lives on the table (gtin under keys)."""
    return {"PK": f"ENTITY#{cid}", "SK": "META", "entity_type": "product",
            "name": name, "_cid": cid, "keys": {"gtin": gtin}}


# --- valid gtin, no index row: dry-run reports, write creates the index ---

def test_valid_gtin_missing_index_dry_run_reports_no_write():
    t = FakeTable()
    items = [_product("Pcid", "8690504080015")]
    stats = backfill(items, DynamoStore(table=t), write=False)
    assert stats["scanned"] == 1
    assert stats["products"] == 1
    assert stats["indexed"] == 1        # would be indexed
    assert stats["already_ok"] == 0
    assert stats["skipped_invalid"] == 0
    # dry-run wrote nothing: the index is still absent
    assert stores.catalog_gtin_id("8690504080015", table=t) is None


def test_valid_gtin_missing_index_write_creates_index():
    t = FakeTable()
    items = [_product("Pcid", "8690504080015")]
    stats = backfill(items, DynamoStore(table=t), write=True)
    assert stats["indexed"] == 1
    # write mode created the strong-key row -> reader resolves the canonical id
    assert stores.catalog_gtin_id("8690504080015", table=t) == "Pcid"


# --- index already points correctly: already_ok, no write ---

def test_index_already_correct_counted_already_ok():
    t = FakeTable()
    s = DynamoStore(table=t)
    s.put_key("product", "gtin", "8690504080015", "Pcid")  # pre-existing correct row
    stats = backfill([_product("Pcid", "8690504080015")], s, write=True)
    assert stats["already_ok"] == 1
    assert stats["indexed"] == 0
    assert stats["skipped_invalid"] == 0
    assert stores.catalog_gtin_id("8690504080015", table=t) == "Pcid"


# --- invalid / nan / empty barcode: skipped_invalid, never indexed ---

def test_invalid_barcodes_skipped_never_indexed():
    t = FakeTable()
    items = [
        _product("A", "nan"),
        _product("B", ""),
        _product("C", "123"),          # too short for a gtin
        _product("D", "abcdefgh"),     # non-numeric
    ]
    stats = backfill(items, DynamoStore(table=t), write=True)
    assert stats["scanned"] == 4
    assert stats["products"] == 4
    assert stats["skipped_invalid"] == 4
    assert stats["indexed"] == 0
    assert stats["already_ok"] == 0
    # nothing was written
    assert t._items == {}


# --- non-product items are scanned but not counted as products ---

def test_non_product_items_ignored():
    t = FakeTable()
    items = [
        {"PK": "ENTITY#B1", "SK": "META", "entity_type": "business",
         "name": "Shop", "keys": {"osm": "123"}},
        _product("Pcid", "8690504080015"),
    ]
    stats = backfill(items, DynamoStore(table=t), write=True)
    assert stats["scanned"] == 2
    assert stats["products"] == 1
    assert stats["indexed"] == 1
    assert stores.catalog_gtin_id("8690504080015", table=t) == "Pcid"


# --- pandas float artifact ".0" is cleaned, then indexed ---

def test_float_artifact_gtin_cleaned_and_indexed():
    t = FakeTable()
    stats = backfill([_product("Pcid", "8690504080015.0")], DynamoStore(table=t), write=True)
    assert stats["indexed"] == 1
    assert stats["skipped_invalid"] == 0
    assert stores.catalog_gtin_id("8690504080015", table=t) == "Pcid"


# --- write is idempotent: a second reconcile pass finds everything already_ok ---

def test_rerun_is_idempotent():
    t = FakeTable()
    s = DynamoStore(table=t)
    items = [_product("Pcid", "8690504080015")]
    backfill(list(items), s, write=True)
    stats = backfill(list(items), s, write=True)
    assert stats["indexed"] == 0
    assert stats["already_ok"] == 1

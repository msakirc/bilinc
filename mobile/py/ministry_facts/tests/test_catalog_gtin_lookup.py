"""stores.catalog_gtin_id over a real DynamoStore (FakeTable twin, no AWS).

Reuses the catalog suite's composite-schema FakeTable so the gtin tier is
exercised against the actual get_keys/resolve_alias path, not a stubbed lookup.
"""
from catalog_tests.test_dynamostore_shaping import FakeTable
from catalog_store import DynamoStore
from ministry_facts.core import stores


def _product(name, gtin):
    return {"entity_type": "product", "name": name, "keys": {"gtin": gtin},
            "sources": {}, "fuzzy_pending": False, "mint_ts": 1.0}


def test_returns_canonical_id_for_known_gtin():
    t = FakeTable()
    DynamoStore(table=t).put_key("product", "gtin", "8690504080015", "Pcid")
    assert stores.catalog_gtin_id("8690504080015", table=t) == "Pcid"


def test_missing_gtin_returns_none():
    assert stores.catalog_gtin_id("8690504080015", table=FakeTable()) is None


def test_chases_merge_redirect_to_live_survivor():
    # The gtin's first canonical was merged away; the fact must attach to the
    # survivor id, never the tombstoned loser.
    t = FakeTable()
    s = DynamoStore(table=t)
    s.put_key("product", "gtin", "8690504080015", "loser")
    s.put_entity("loser", _product("X", "8690504080015"))
    s.put_key("product", "gtin", "0000000000017", "surv")
    s.put_entity("surv", _product("Y", "0000000000017"))
    s.merge("surv", "loser")
    assert stores.catalog_gtin_id("8690504080015", table=t) == "surv"

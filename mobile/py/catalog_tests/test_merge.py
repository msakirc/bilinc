# mobile/py/catalog_tests/test_merge.py
from catalog_tests.fakes import FakeStore
from catalog_identity import merge_canonicals

def _seed(s, cid, ts, keys):
    for k, v in keys.items():
        s.put_key("brand", k, v, cid)
    s.put_entity(cid, {"entity_type": "brand", "name": "X", "mint_ts": ts,
                       "keys": keys, "sources": {f"s#{cid}": {"source": "s", "source_id": cid}}})

def test_survivor_is_smallest_id_regardless_of_mint_ts():
    s = FakeStore()
    # 'aaa' has the NEWER mint_ts; the deterministic rule still keeps it (smallest id),
    # so the survivor does not depend on wall-clock ordering.
    _seed(s, "aaa", 999.0, {"gtin": "A"})
    _seed(s, "zzz", 100.0, {"wikidata": "Q1"})
    surv = merge_canonicals(s, "aaa", "zzz")
    assert surv == "aaa"
    assert s.resolve_alias("zzz") == "aaa"
    assert s.get_keys([("brand", "gtin", "A")]) == {("brand", "gtin", "A"): "aaa"}

def test_merge_is_idempotent():
    s = FakeStore()
    _seed(s, "a", 100.0, {"gtin": "A"})
    _seed(s, "b", 200.0, {"gtin": "B"})
    surv1 = merge_canonicals(s, "a", "b")
    surv2 = merge_canonicals(s, "a", "b")  # again
    assert surv1 == surv2 == "a"

def test_merge_three_way():
    s = FakeStore()
    _seed(s, "a", 300.0, {"gtin": "A"})
    _seed(s, "b", 100.0, {"gtin": "B"})
    _seed(s, "c", 200.0, {"gtin": "C"})
    surv = merge_canonicals(s, "a", "b", "c")
    assert surv == "a"   # smallest id wins; b/c redirect (nothing lost)
    assert s.resolve_alias("b") == "a" and s.resolve_alias("c") == "a"

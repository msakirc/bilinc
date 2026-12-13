"""Canonical ids must be deterministic + reproducible across rebuilds.

Two non-determinism defects this pins down:
  - _mint used uuid4() -> a fresh random id every run; rebuilding the catalog
    re-ids every entity.
  - merge_canonicals chose the survivor by wall-clock mint_ts -> the winner of a
    merge depended on WHEN it ran, so rebuilds were non-reproducible by construction.

Fix: mint via uuid5 seeded on the record's strong key (or own source identity when
keyless); pick the merge survivor by smallest id. Same inputs -> same ids, forever.
"""
import catalog_common as cc
from catalog_tests.fakes import FakeStore
from catalog_identity import resolve, merge_canonicals


def _ent(mint_ts):
    return {"entity_type": cc.ENTITY_BRAND, "name": "X", "sources": {}, "keys": {},
            "aliases": [], "links": [], "public": {}, "private": {}, "attrs": {},
            "lat": None, "lon": None, "fuzzy_pending": False, "mint_ts": mint_ts}


def test_mint_keyed_is_deterministic_across_fresh_stores():
    rec = cc.make_record(entity_type=cc.ENTITY_PRODUCT, source="off", source_id="1",
                         name="Cola", keys={"gtin": "08690000000001"})
    assert resolve(rec, FakeStore()) == resolve(rec, FakeStore())


def test_mint_keyless_is_deterministic_across_fresh_stores():
    rec = cc.make_record(entity_type=cc.ENTITY_BUSINESS, source="osm", source_id="42",
                         name="Cafe", lat=1.0, lon=2.0)  # no strong key
    a = resolve(rec, FakeStore(), candidates=None)   # keyless -> fuzzy_pending mint
    b = resolve(rec, FakeStore(), candidates=None)
    assert a == b


def test_mint_keyed_id_matches_batch_canonical_id():
    # The live resolver and the offline backfill must agree on a single-key entity's
    # id, so a go-forward scrape and a full rebuild land on the SAME id.
    from catalog_backfill import canonical_id_for
    rec = cc.make_record(entity_type=cc.ENTITY_PRODUCT, source="off", source_id="1",
                         name="Cola", keys={"gtin": "08690000000001"})
    live = resolve(rec, FakeStore())
    batch = canonical_id_for([{**rec, "_pk": "L#1"}])
    assert live == batch


def test_merge_survivor_is_smallest_id_not_oldest_timestamp():
    s = FakeStore()
    # 'aaa' minted LATER (bigger mint_ts) than 'zzz'. The wall-clock rule kept 'zzz';
    # the deterministic rule keeps the smallest id, 'aaa', regardless of timestamp.
    s.put_entity("zzz", _ent(mint_ts=1.0))
    s.put_entity("aaa", _ent(mint_ts=99.0))
    surv = merge_canonicals(s, "zzz", "aaa")
    assert surv == "aaa"
    assert s.resolve_alias("zzz") == "aaa"   # loser redirects, nothing lost

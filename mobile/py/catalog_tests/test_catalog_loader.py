"""Load the deduped local catalog (data/catalog/*.jsonl) into a Store.

The canonical catalog is ALREADY deduped with deterministic ids, so the loader writes
entities AS-IS (it does NOT re-run resolve()/dedup, which could re-merge or re-id).
It registers each entity's strong keys in the index and writes the entity, converting
the catalog's sources LIST into the store's sources DICT. Idempotent.
"""
import catalog_common as cc
from catalog_tests.fakes import FakeStore
from catalog_loader import load_catalog


def _canon(**kw):
    base = {"id": "e1", "entity_type": "product", "name": "Cola",
            "keys": {"gtin": "08690000000001"}, "lat": None, "lon": None,
            "public": {}, "private": {}, "attrs": {}, "aliases": [],
            "sources": [{"source": "off", "source_id": "off:1"}]}
    base.update(kw)
    return base


def test_load_writes_strong_key_index_and_entity():
    store = FakeStore()
    n = load_catalog([_canon(public={"website": "cola.example"}, aliases=["Toka Kola"])], store)
    assert n == 1
    assert store.get_keys([("product", "gtin", "08690000000001")]) == {
        ("product", "gtin", "08690000000001"): "e1"}
    e = store.get_entity("e1")
    assert e["name"] == "Cola"
    assert e["public"]["website"] == "cola.example"
    assert "Toka Kola" in e["aliases"]


def test_load_converts_sources_list_to_dict():
    # catalog writes sources as a LIST; the store expects a DICT keyed source#source_id.
    store = FakeStore()
    load_catalog([_canon(sources=[{"source": "off", "source_id": "off:1"},
                                  {"source": "opf", "source_id": "opf:9"}])], store)
    assert store.get_entity("e1")["sources"] == {
        "off#off:1": {"source": "off", "source_id": "off:1"},
        "opf#opf:9": {"source": "opf", "source_id": "opf:9"}}


def test_load_is_idempotent():
    store = FakeStore()
    rec = _canon()
    load_catalog([rec], store)
    load_catalog([rec], store)
    assert list(store.entities) == ["e1"]   # same deterministic id, no duplicate


def test_load_only_indexes_strong_keys():
    store = FakeStore()
    load_catalog([_canon(entity_type="business", keys={"gers": "g1", "note": "ignore"},
                         sources=[{"source": "ov", "source_id": "1"}])], store)
    assert store.get_keys([("business", "gers", "g1")]) == {("business", "gers", "g1"): "e1"}
    assert store.get_keys([("business", "note", "ignore")]) == {}   # non-strong key not indexed

"""Merging two canonical ids must lose NO data attached to EITHER id.

Owner requirement: when two ids collapse, everything connected to either id must
survive -- catalog fields here, and (via the durable redirect) external user
content (votes/facts/comments/responses/owners) keyed on the loser id.

Two guarantees:
  1. The loser stays a PERMANENT redirect to the survivor (never deleted) -> any
     external row still pointing at the loser resolves to the survivor.
  2. The merge UNIONS the loser's catalog fields into the survivor (sources, keys,
     aliases, links AND public/private/attrs/geo) -- filling gaps, never dropping.
"""
import catalog_common as cc
from catalog_tests.fakes import FakeStore
from catalog_identity import merge_canonicals


def _entity(name, *, sources, keys=None, public=None, private=None, attrs=None,
            lat=None, lon=None, etype=cc.ENTITY_PRODUCT):
    return {
        "entity_type": etype, "name": name, "aliases": [], "links": [],
        "lat": lat, "lon": lon, "public": public or {}, "private": private or {},
        "attrs": attrs or {}, "keys": keys or {}, "sources": sources,
        "fuzzy_pending": False, "mint_ts": 1.0,
    }


def test_merge_preserves_loser_public_private_attrs():
    s = FakeStore()
    # survivor is sparse; loser carries the website, phone and brand.
    s.put_entity("surv", _entity("Cola", sources={"a#1": {}},
                                 keys={"gtin": "08690000000001"}))
    s.put_entity("lose", _entity("Cola", sources={"b#2": {}},
                                 keys={"wikidata": "Q9"},
                                 public={"website": "cola.example"},
                                 private={"phone": "+90..."},
                                 attrs={"brand": "TokaKola"}))
    s.merge("surv", "lose")
    surv = s.get_entity(s.resolve_alias("surv"))
    assert surv["public"].get("website") == "cola.example"   # not dropped
    assert surv["private"].get("phone") == "+90..."          # not dropped
    assert surv["attrs"].get("brand") == "TokaKola"          # not dropped
    # and the fields it already had via union still present
    assert surv["sources"] == {"a#1": {}, "b#2": {}}
    assert surv["keys"] == {"gtin": "08690000000001", "wikidata": "Q9"}


def test_merge_keeps_loser_as_permanent_redirect():
    s = FakeStore()
    s.put_entity("surv", _entity("Cola", sources={"a#1": {}}))
    s.put_key("product", "wikidata", "Q9", "lose")   # loser owns this strong key
    s.put_entity("lose", _entity("Cola", sources={"b#2": {}},
                                 keys={"wikidata": "Q9"}))
    s.merge("surv", "lose")
    # external row keyed on the loser id must still find the survivor
    assert s.resolve_alias("lose") == "surv"
    # the loser's strong key now resolves to the survivor too
    assert s.get_keys([("product", "wikidata", "Q9")]) == {
        ("product", "wikidata", "Q9"): "surv"}

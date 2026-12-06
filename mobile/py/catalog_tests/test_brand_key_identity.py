"""A brand-level wikidata QID must never serve as a BUSINESS POI's identity.

`brand:wikidata` / `operator:wikidata` (and a known-brand resolver) identify the BRAND,
not the specific shop. When that QID is used as a business strong key, the global
strong-key union (merge-catalog Tier-1, uncapped) collapses every same-brand branch —
and the geo-less brand entity — into ONE blob (measured: 18 records swallowed ~1,484
OSM POIs; Mavihat alone = 486). These tests pin the fix at every identity touchpoint:
identity_keys, mint_id, canonical_id_for.
"""
import catalog_common as cc
from catalog_backfill import canonical_id_for


def test_identity_keys_drops_wikidata_for_business_keeps_for_abstract_types():
    keys = {"osm": "123", "wikidata": "Q9000010"}
    assert cc.identity_keys(cc.ENTITY_BUSINESS, keys) == {"osm": "123"}
    assert cc.identity_keys(cc.ENTITY_BRAND, keys) == keys
    assert cc.identity_keys(cc.ENTITY_PRODUCT, {"gtin": "8", "wikidata": "Q1"}) \
        == {"gtin": "8", "wikidata": "Q1"}
    assert cc.identity_keys(cc.ENTITY_BUSINESS, {}) == {}


def test_two_branches_sharing_only_brand_wikidata_get_distinct_ids():
    # Mavihat branch A and B: same brand QID, different osm ids -> DISTINCT businesses.
    a = cc.mint_id(cc.ENTITY_BUSINESS, {"osm": "1", "wikidata": "Q9000010"}, "openstreetmap", "osm_node_1")
    b = cc.mint_id(cc.ENTITY_BUSINESS, {"osm": "2", "wikidata": "Q9000010"}, "openstreetmap", "osm_node_2")
    assert a != b


def test_business_id_invariant_to_brand_wikidata_presence():
    # Same shop (same osm id) mints the SAME id whether or not a brand QID rode along,
    # so cleaning the contaminated key does not re-id the record.
    with_wd = cc.mint_id(cc.ENTITY_BUSINESS, {"osm": "9", "wikidata": "Q9000010"}, "openstreetmap", "osm_node_9")
    without = cc.mint_id(cc.ENTITY_BUSINESS, {"osm": "9"}, "openstreetmap", "osm_node_9")
    assert with_wd == without


def test_brands_sharing_wikidata_still_collapse():
    # Two NSI brand records of the SAME brand QID ARE the same entity -> same id.
    a = cc.mint_id(cc.ENTITY_BRAND, {"wikidata": "Q9000013"}, "nsi", "nsi:sok-x")
    b = cc.mint_id(cc.ENTITY_BRAND, {"wikidata": "Q9000013"}, "nsi", "nsi:sok-y")
    assert a == b


def test_canonical_id_for_business_seeds_on_location_not_brand_wikidata():
    a = canonical_id_for([{"entity_type": "business", "name": "Mavihat A",
                           "keys": {"osm": "1", "wikidata": "Q9000010"}, "source_id": "osm_node_1"}])
    b = canonical_id_for([{"entity_type": "business", "name": "Mavihat B",
                           "keys": {"osm": "2", "wikidata": "Q9000010"}, "source_id": "osm_node_2"}])
    assert a != b

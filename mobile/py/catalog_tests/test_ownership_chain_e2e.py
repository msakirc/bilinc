"""Composed offline check: link_ownership_edges -> serving_item yields a walkable
Tevo -> Demirçe -> Güç chain (the shape Phase 2's reader ancestor-walk consumes)."""
from catalog_links import link_ownership_edges
from catalog_serving import serving_item


def _node(cid, name, qid, org_kind, is_brand, owners_raw=None):
    return {"id": cid, "entity_type": "brand", "name": name,
            "keys": {"wikidata": qid}, "lat": None, "lon": None,
            "public": {}, "private": {}, "sources": [{"source": "wikidata", "source_id": f"wikidata:{qid}"}],
            "attrs": {"org_kind": org_kind, "is_brand": is_brand,
                      **({"owners_raw": owners_raw} if owners_raw else {})},
            "aliases": []}


def _raw(qid):
    return {"owner_wikidata": qid, "edge_kind": "parent_org", "proportion": None,
            "valid_from": None, "valid_to": None, "rank": "normal"}


def test_three_level_chain_resolves_and_serves():
    guc = _node("b_guc", "Güç Holding", "Q9000003", "holding", False)
    demirce = _node("b_arc", "Demirçe", "Q9000001", "company", True, [_raw("Q9000003")])
    tevo = _node("b_tevo", "Tevo", "Q9000002", "brand", True, [_raw("Q9000001")])
    records = [guc, demirce, tevo]

    stats = link_ownership_edges(records)
    assert stats["owner_edges"] == 2

    items = {r["id"]: serving_item(r) for r in records}

    # Tevo -> Demirçe
    assert items["b_tevo"]["owners"][0]["owner_id"] == "b_arc"
    # Demirçe -> Güç
    assert items["b_arc"]["owners"][0]["owner_id"] == "b_guc"
    # Güç is top-of-chain (no owners) + partitioned OUT of brand browse
    assert "owners" not in items["b_guc"]
    assert items["b_guc"]["GSI3PK"] == "TYPE#holding"
    # dual-role Demirçe + leaf Tevo stay in the consumer brand rail
    assert items["b_arc"]["GSI3PK"] == "TYPE#brand"
    assert items["b_tevo"]["GSI3PK"] == "TYPE#brand"
    # tier labels present for the reader to render
    assert items["b_guc"]["orgKind"] == "holding"
    assert items["b_arc"]["orgKind"] == "company"


import catalog_common as cc


def test_enriched_attrs_survive_make_record():
    # The scraper builds attrs then calls make_record; owners_raw + facets must pass through verbatim.
    owners_raw = [{"owner_wikidata": "Q9000001", "edge_kind": "parent_org", "proportion": None,
                   "valid_from": None, "valid_to": None, "rank": "normal"}]
    rec = cc.make_record(
        entity_type=cc.ENTITY_BRAND, source="wikidata", source_id="wikidata:Q9000002",
        name="Tevo", keys={"wikidata": "Q9000002"},
        attrs={"owners_raw": owners_raw, "org_kind": "brand", "is_brand": True, "is_company": True},
    )
    assert rec["attrs"]["owners_raw"] == owners_raw
    assert rec["attrs"]["org_kind"] == "brand"
    assert rec["attrs"]["is_brand"] is True


def test_missing_is_brand_key_reads_as_false_downstream():
    # Contract (Task 3 gotcha): a canonical record MAY lack is_brand (merge drops literal False).
    # serving_item must treat absent ≡ False -> a facet-less holding still leaves brand browse
    # provided org_kind says so. Here org_kind=holding + NO is_brand key -> TYPE#holding.
    rec = {"id": "b_guc", "entity_type": "brand", "name": "Güç Holding",
           "keys": {"wikidata": "Q9000003"}, "lat": None, "lon": None,
           "public": {}, "private": {}, "sources": [{"source": "wikidata", "source_id": "wikidata:Q9000003"}],
           "attrs": {"org_kind": "holding"}}   # is_brand ABSENT (dropped by merge)
    assert serving_item(rec)["GSI3PK"] == "TYPE#holding"

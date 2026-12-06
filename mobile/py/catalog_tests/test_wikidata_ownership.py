"""Offline tests for Wikidata ownership-edge parsing + org-facet derivation.

Fixtures are trimmed real EntityData entities captured 2026-07-17 (probe).
"""
from wikidata_ownership import parse_owners, derive_facets, ASSET_MANAGER_QIDS


def _stmt(pid, qid, rank="normal", qualifiers=None):
    s = {"mainsnak": {"datavalue": {"value": {"id": qid}}}, "rank": rank}
    if qualifiers:
        s["qualifiers"] = qualifiers
    return s


def _entity(**claims):
    return {"claims": {k: v for k, v in claims.items()}}


# ---- parse_owners ---------------------------------------------------------

def test_parses_p749_parent_edge():
    # Tevo -P749-> Demirçe
    e = _entity(P749=[_stmt("P749", "Q9000001")])
    owners = parse_owners(e)
    assert owners == [{
        "owner_wikidata": "Q9000001", "edge_kind": "parent_org",
        "proportion": None, "valid_from": None, "valid_to": None, "rank": "normal",
    }]


def test_parses_p127_owned_by_when_no_p749():
    # Yeltek -P127-> Kurgu (no P749 present)
    e = _entity(P127=[_stmt("P127", "Q9000005")])
    owners = parse_owners(e)
    assert len(owners) == 1
    assert owners[0]["owner_wikidata"] == "Q9000005"
    assert owners[0]["edge_kind"] == "owned_by"


def test_prefers_p749_and_suppresses_p127_when_both_present():
    # spec §12a: prefer parent_org; a node with P749 does NOT emit its P127 shareholding edges.
    e = _entity(P749=[_stmt("P749", "Q9000001")], P127=[_stmt("P127", "Q9000009")])
    owners = parse_owners(e)
    assert [o["owner_wikidata"] for o in owners] == ["Q9000001"]


def test_drops_asset_manager_owner_noise():
    # spec §12a: BlackRock (Q9000009) P127 shareholding is not corporate ownership.
    e = _entity(P127=[_stmt("P127", "Q9000009"), _stmt("P127", "Q9000005")])
    owners = parse_owners(e)
    assert [o["owner_wikidata"] for o in owners] == ["Q9000005"]


def test_carries_qualifiers_proportion_and_temporal():
    quals = {
        "P1107": [{"datavalue": {"value": {"amount": "+0.5"}}}],
        "P580": [{"datavalue": {"value": {"time": "+2008-01-01T00:00:00Z"}}}],
        "P582": [{"datavalue": {"value": {"time": "+2019-01-01T00:00:00Z"}}}],
    }
    e = _entity(P127=[_stmt("P127", "Q1", qualifiers=quals)])
    o = parse_owners(e)[0]
    assert o["proportion"] == 0.5
    assert o["valid_from"] == "+2008-01-01T00:00:00Z"
    assert o["valid_to"] == "+2019-01-01T00:00:00Z"


def test_multi_parent_list_preserved_and_deduped():
    # Yankı -P749-> Demirçe AND Tevo (real multi-parent case).
    e = _entity(P749=[_stmt("P749", "Q9000001"), _stmt("P749", "Q9000002"),
                      _stmt("P749", "Q9000001")])  # dup dropped
    owners = parse_owners(e)
    assert [o["owner_wikidata"] for o in owners] == ["Q9000001", "Q9000002"]


def test_no_ownership_statements_returns_empty():
    assert parse_owners(_entity()) == []


def test_p749_all_somevalue_falls_back_to_p127():
    # P749 exists but is unusable (somevalue, no QID) -> must fall back to the valid P127 parent.
    e = {"claims": {
        "P749": [{"mainsnak": {"snaktype": "somevalue"}, "rank": "normal"}],
        "P127": [_stmt("P127", "Q9000005")],
    }}
    owners = parse_owners(e)
    assert [o["owner_wikidata"] for o in owners] == ["Q9000005"]
    assert owners[0]["edge_kind"] == "owned_by"


def test_p749_only_asset_manager_falls_back_to_p127():
    # P749 is only an asset-manager (noise) -> fall back to the real P127 parent.
    e = _entity(P749=[_stmt("P749", "Q9000009")], P127=[_stmt("P127", "Q9000005")])
    owners = parse_owners(e)
    assert [o["owner_wikidata"] for o in owners] == ["Q9000005"]


# ---- derive_facets --------------------------------------------------------

def test_holding_owns_others_no_brand_face():
    # Güç Holding: company-sourced, owns others (P1830), no brand face -> holding.
    e = _entity(P1830=[_stmt("P1830", "Q9000001")])
    f = derive_facets(e, wd_source_kind="company")
    assert f == {"org_kind": "holding", "is_brand": False, "is_company": True}


def test_dual_role_company_is_brand_and_owns():
    # Demirçe: brand-sourced, owns Tevo+Yankı -> org_kind company, is_brand True.
    e = _entity(P749=[_stmt("P749", "Q9000003")],
                P1830=[_stmt("P1830", "Q9000002"), _stmt("P1830", "Q9000006")])
    f = derive_facets(e, wd_source_kind="brand")
    assert f == {"org_kind": "company", "is_brand": True, "is_company": True}


def test_owned_brand_with_parent_stays_brand():
    # Yeltek/Tevo: brand-sourced, has a parent, owns nothing -> stays a brand (label), is_company True.
    e = _entity(P127=[_stmt("P127", "Q9000005")])
    f = derive_facets(e, wd_source_kind="brand")
    assert f == {"org_kind": "brand", "is_brand": True, "is_company": True}


def test_plain_brand_no_edges_is_brand():
    f = derive_facets(_entity(), wd_source_kind="brand")
    assert f == {"org_kind": "brand", "is_brand": True, "is_company": False}


def test_operating_company_no_brand_face_no_owns():
    f = derive_facets(_entity(), wd_source_kind="company")
    assert f == {"org_kind": "company", "is_brand": False, "is_company": True}


def test_blackrock_is_in_asset_manager_blocklist():
    assert "Q9000009" in ASSET_MANAGER_QIDS


def test_fetch_ownership_uses_injected_getter_and_fails_soft():
    from wikidata_ownership import fetch_ownership
    calls = []

    def fake_get(qid):
        calls.append(qid)
        if qid == "Q_BAD":
            raise RuntimeError("HTTP 404")
        return {"claims": {"P749": [{"mainsnak": {"datavalue": {"value": {"id": "QP"}}},
                                     "rank": "normal"}]}}

    out = fetch_ownership(["Q1", "Q_BAD", "Q2"], get_json=fake_get, sleep=0)
    assert set(out.keys()) == {"Q1", "Q2"}          # bad QID skipped (fail-soft)
    assert out["Q1"]["claims"]["P749"][0]["mainsnak"]["datavalue"]["value"]["id"] == "QP"
    assert calls == ["Q1", "Q_BAD", "Q2"]

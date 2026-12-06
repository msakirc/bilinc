#!/usr/bin/env python3
"""Bilinc -- Wikidata ownership-edge extraction + org facet derivation (pure).

Sits between the brand/company scrape (wikidata-brands.py) and the merge's edge
resolution (catalog_links.link_ownership_edges). Given a raw Wikidata EntityData
JSON entity, extract corporate ownership statements (P127 owned_by / P749 parent_org)
as `attrs.owners_raw`, and derive the non-exclusive org facets (org_kind / is_brand /
is_company) that LABEL the node. Design spec 2026-07-17-company-ownership-graph-design.md
§4.1 / §5.1 / §12a.

Two coverage-driven refinements (spec §12a) live here:
  - PREFER P749 (parent_org): a node with any P749 does NOT emit its P127 edges -- P127
    "owned by" is often shareholding/asset-manager, not corporate control.
  - DROP asset-manager / index-fund / custodian-trust owners: shareholding != ownership.

Pure (no network). The thin EntityData REST fetch that feeds it is fetch_ownership() --
EntityData is proven safe vs the WDQS rate-limit (see [[wikidata_works_wdqs_gotcha]]).
"""

USER_AGENT = "BilinçApp/1.0 (https://bilinc.app; data import)"

# QIDs of asset managers / index funds / custodian trust banks whose P127 "owned by" edges
# are shareholdings, not corporate ownership -- dropped as noise (spec §12a). Extend as found.
ASSET_MANAGER_QIDS = frozenset({
    "Q9000009",    # BlackRock
    "Q849363",    # The Vanguard Group
    "Q6157881",   # Japan Trustee Services Bank
    "Q2412772",   # The Master Trust Bank of Japan
})


def _claim_qid(claim: dict):
    v = ((claim.get("mainsnak") or {}).get("datavalue") or {}).get("value")
    return v.get("id") if isinstance(v, dict) else None


def _qual_time(qualifiers: dict, prop: str):
    q = (qualifiers or {}).get(prop)
    if not q:
        return None
    v = (q[0].get("datavalue") or {}).get("value")
    return v.get("time") if isinstance(v, dict) else None


def _qual_amount(qualifiers: dict, prop: str):
    q = (qualifiers or {}).get(prop)
    if not q:
        return None
    v = (q[0].get("datavalue") or {}).get("value")
    amt = v.get("amount") if isinstance(v, dict) else None
    try:
        return float(amt) if amt is not None else None
    except (TypeError, ValueError):
        return None


def _statements(entity: dict, prop: str) -> list:
    return (entity.get("claims") or {}).get(prop) or []


def parse_owners(entity: dict) -> list[dict]:
    """Extract ownership edges (owners_raw shape, spec §4.2 pre-resolution) from an
    EntityData entity. Prefer P749 (parent_org) over P127 (owned_by); drop asset-manager
    noise; de-dupe by owner. If P749 yields no USABLE owner (only somevalue/novalue snaks or
    asset-manager QIDs), fall back to P127 so a valid real parent is not lost."""
    def _collect(prop: str, edge_kind: str) -> list[dict]:
        seen, out = set(), []
        for c in _statements(entity, prop):
            qid = _claim_qid(c)
            if not qid or qid in ASSET_MANAGER_QIDS or qid in seen:
                continue
            seen.add(qid)
            qual = c.get("qualifiers") or {}
            out.append({
                "owner_wikidata": qid,
                "edge_kind": edge_kind,
                "proportion": _qual_amount(qual, "P1107"),
                "valid_from": _qual_time(qual, "P580"),
                "valid_to": _qual_time(qual, "P582"),
                "rank": c.get("rank", "normal"),
            })
        return out

    return _collect("P749", "parent_org") or _collect("P127", "owned_by")


def derive_facets(entity: dict, wd_source_kind: str) -> dict:
    """Non-exclusive org facets (spec §4.1). wd_source_kind in {'brand','company'} = which
    scrape query surfaced the node. owns_others = has P1830 (owner_of); has_parent = P749/P127.

    org_kind (primary label):
      owns_others & not brand-face -> holding  (Güç/Kurgu: owns others, no consumer face)
      owns_others & brand-face     -> company  (dual-role: Demirçe owns AND sells)
      brand-face (may have parent) -> brand    (Yeltek/Tevo: owned, no children)
      else (company-sourced, no children/parent) -> company
    """
    owns_others = bool(_statements(entity, "P1830"))
    has_parent = bool(_statements(entity, "P749") or _statements(entity, "P127"))
    is_brand = (wd_source_kind == "brand")
    is_company = (wd_source_kind == "company") or owns_others or has_parent
    if owns_others and not is_brand:
        org_kind = "holding"
    elif owns_others and is_brand:
        org_kind = "company"
    elif is_brand:
        org_kind = "brand"
    else:
        org_kind = "company"
    return {"org_kind": org_kind, "is_brand": is_brand, "is_company": is_company}


def fetch_ownership(qids, get_json=None, sleep: float = 0.12) -> dict:
    """Fetch each brand QID's EntityData entity -> {qid: entity}. Fail-soft (a per-QID
    error skips that QID). `get_json` is injectable for tests; default hits the EntityData
    REST endpoint (NOT WDQS -- see [[wikidata_works_wdqs_gotcha]]) with a polite delay."""
    import time
    if get_json is None:
        import requests

        def get_json(qid):
            r = requests.get(
                f"https://www.wikidata.org/wiki/Special:EntityData/{qid}.json",
                headers={"User-Agent": USER_AGENT}, timeout=30,
            )
            r.raise_for_status()
            return r.json()["entities"][qid]

    out = {}
    for q in qids:
        try:
            out[q] = get_json(q)
        except Exception:
            continue
        if sleep:
            time.sleep(sleep)
    return out

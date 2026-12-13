"""Full offline end-to-end integration: product → brand → company → holding.

Runs the REAL pipeline functions (link_brand_edges, link_ownership_edges, serving_item,
search_record / search_priority) over four synthetic canonical records that form:

    Product P  ──parent_id──►  Brand B (Tevo)
                                    │ owners_raw → C
    Brand B   ──owners_raw──►  Company C (Demirçe)
                                    │ owners_raw → H
    Company C ──owners_raw──►  Holding H (Güç Holding)

Assertions cover:
  1. link_brand_edges resolves P → B (product→brand parent edge).
  2. link_ownership_edges resolves B → C → H (two corporate owner edges).
  3. serving_item for each node: orgKind, owners, GSI3PK partition, GSI4PK reverse edge,
     parentId (product breadcrumb), GSI4SK format, L# prefix invariant.
  4. search_priority: H=0 (pure holding), C=0 (pure company), B=1 (is_brand=True), P=1.
  5. Reader ancestor-walk simulation: starting from P, follow parent_id → B, then B's
     current owner → C, then C's current owner → H, assembling the chain
     [B(brand), C(company), H(holding)].  Confirms orgKind at each tier.

No network, no boto3, no Turso — pure in-process function calls.
"""
import pytest

import catalog_common as cc
from catalog_links import link_brand_edges, link_ownership_edges
from catalog_serving import serving_item
from search_index import search_priority, search_record

# ---------------------------------------------------------------------------
# Stable ids for the four synthetic records.
# Use simple hex strings (same length / format as real catalog ids) so that
# GSI4SK assertions (which carry the full id) are readable in test output.
# ---------------------------------------------------------------------------
P_ID = "aaaa0001aaaa0001aaaa0001aaaa0001"   # product
B_ID = "bbbb0002bbbb0002bbbb0002bbbb0002"   # Tevo (brand, is_brand=True)
C_ID = "cccc0003cccc0003cccc0003cccc0003"   # Demirçe (company, dual-role: is_brand=True)
H_ID = "dddd0004dddd0004dddd0004dddd0004"   # Güç Holding (pure holding, is_brand=False)

# Wikidata QIDs for the corporate nodes (real QIDs, offline use only).
B_QID = "Q9000002"    # Tevo
C_QID = "Q9000001"    # Demirçe
H_QID = "Q9000003"   # Güç Holding


def _raw_ownership(owner_qid):
    """Minimal owners_raw entry mirroring catalog_tests.test_catalog_links._raw."""
    return {
        "owner_wikidata": owner_qid,
        "edge_kind": "parent_org",
        "proportion": None,
        "valid_from": None,
        "valid_to": None,
        "rank": "normal",
    }


def _make_brand_node(cid, name, qid, org_kind, is_brand, owners_raw=None):
    """Full canonical brand record shape (mirrors existing _node helper in test_ownership_chain_e2e.py)."""
    return {
        "id": cid,
        "entity_type": "brand",
        "name": name,
        "keys": {"wikidata": qid},
        "lat": None,
        "lon": None,
        "public": {},
        "private": {},
        "sources": [{"source": "wikidata", "source_id": f"wikidata:{qid}"}],
        "attrs": {
            "org_kind": org_kind,
            "is_brand": is_brand,
            **({"owners_raw": owners_raw} if owners_raw else {}),
        },
        "aliases": [],
    }


def _make_product_node():
    """Canonical product record.  attrs.brand_wikidata points at Tevo's QID so
    link_brand_edges can resolve it by QID (the highest-priority link path)."""
    return {
        "id": P_ID,
        "entity_type": "product",
        "name": "Tevo WTK 72011",
        "keys": {"gtin": "12345678901234"},
        "lat": None,
        "lon": None,
        "public": {},
        "private": {},
        "sources": [{"source": "off", "source_id": "off:12345678901234"}],
        "attrs": {
            "brand": "Tevo",
            "brand_wikidata": B_QID,   # QID resolution path: bypasses name fuzzy-match
        },
        "aliases": [],
    }


# ---------------------------------------------------------------------------
# Shared fixture: four records built fresh per test so mutations don't bleed.
# ---------------------------------------------------------------------------

@pytest.fixture()
def four_records():
    """Return (product P, brand B, company C, holding H) pre-linked by BOTH passes."""
    P = _make_product_node()
    B = _make_brand_node(B_ID, "Tevo", B_QID, "brand", True,
                         owners_raw=[_raw_ownership(C_QID)])
    C = _make_brand_node(C_ID, "Demirçe", C_QID, "company", True,
                         owners_raw=[_raw_ownership(H_QID)])
    H = _make_brand_node(H_ID, "Güç Holding", H_QID, "holding", False)

    records = [P, B, C, H]
    link_brand_edges(records)
    link_ownership_edges(records)
    return P, B, C, H


# ===========================================================================
# 1.  link_brand_edges: P → B
# ===========================================================================

class TestLinkBrandEdges:

    def test_product_gets_parent_id_pointing_to_brand(self):
        P = _make_product_node()
        B = _make_brand_node(B_ID, "Tevo", B_QID, "brand", True)
        stats = link_brand_edges([P, B])
        assert P["attrs"]["parent_id"] == B_ID, (
            "Product must receive attrs.parent_id = B's canonical id after link_brand_edges"
        )

    def test_product_linked_stat_is_one(self):
        P = _make_product_node()
        B = _make_brand_node(B_ID, "Tevo", B_QID, "brand", True)
        stats = link_brand_edges([P, B])
        assert stats["product_linked"] == 1

    def test_brand_nodes_never_get_parent_id(self):
        P = _make_product_node()
        B = _make_brand_node(B_ID, "Tevo", B_QID, "brand", True)
        C = _make_brand_node(C_ID, "Demirçe", C_QID, "company", True)
        H = _make_brand_node(H_ID, "Güç Holding", H_QID, "holding", False)
        link_brand_edges([P, B, C, H])
        for rec in (B, C, H):
            assert "parent_id" not in rec["attrs"], (
                f"Brand node '{rec['name']}' must never receive attrs.parent_id from link_brand_edges"
            )

    def test_product_brand_wikidata_backfill_is_idempotent_on_rerun(self):
        """Re-running link_brand_edges on an already-linked product must not alter parent_id."""
        P = _make_product_node()
        B = _make_brand_node(B_ID, "Tevo", B_QID, "brand", True)
        link_brand_edges([P, B])
        assert P["attrs"]["parent_id"] == B_ID
        # second run: idempotent (pre-existing parent_id is preserved unchanged)
        stats2 = link_brand_edges([P, B])
        assert stats2["product_linked"] == 0
        assert P["attrs"]["parent_id"] == B_ID


# ===========================================================================
# 2.  link_ownership_edges: B → C, C → H
# ===========================================================================

class TestLinkOwnershipEdges:

    def test_two_ownership_edges_created(self):
        B = _make_brand_node(B_ID, "Tevo", B_QID, "brand", True,
                             owners_raw=[_raw_ownership(C_QID)])
        C = _make_brand_node(C_ID, "Demirçe", C_QID, "company", True,
                             owners_raw=[_raw_ownership(H_QID)])
        H = _make_brand_node(H_ID, "Güç Holding", H_QID, "holding", False)
        stats = link_ownership_edges([B, C, H])
        assert stats["owner_edges"] == 2

    def test_tevo_owner_is_demirce(self, four_records):
        _, B, C, H = four_records
        owners = B["attrs"].get("owners", [])
        assert len(owners) >= 1, "Tevo must have at least one owner"
        assert owners[0]["owner_id"] == C_ID, (
            f"Tevo's owner_id must be Demirçe's canonical id ({C_ID}), got {owners[0]['owner_id']!r}"
        )
        assert owners[0]["valid_to"] is None, "Current owner edge must have valid_to=None"

    def test_demirce_owner_is_guc(self, four_records):
        _, B, C, H = four_records
        owners = C["attrs"].get("owners", [])
        assert len(owners) >= 1, "Demirçe must have at least one owner"
        assert owners[0]["owner_id"] == H_ID, (
            f"Demirçe's owner_id must be Güç Holding's id ({H_ID}), got {owners[0]['owner_id']!r}"
        )
        assert owners[0]["valid_to"] is None

    def test_holding_has_no_owners(self, four_records):
        _, B, C, H = four_records
        assert "owners" not in H["attrs"], (
            "Güç Holding has no owners_raw, so attrs.owners must remain absent"
        )

    def test_owner_id_is_bare_uuid_no_prefix(self, four_records):
        """owner_id must be the bare canonical id (no 'L#' prefix).
        The reader adds the 'L#' prefix when building DynamoDB keys."""
        _, B, C, H = four_records
        for edge in B["attrs"]["owners"]:
            oid = edge["owner_id"]
            assert not oid.startswith("L#"), (
                f"owner_id '{oid}' must be a bare uuid, not prefixed with 'L#'"
            )
        for edge in C["attrs"]["owners"]:
            oid = edge["owner_id"]
            assert not oid.startswith("L#"), (
                f"owner_id '{oid}' must be a bare uuid, not prefixed with 'L#'"
            )

    def test_owner_wikidata_carried_through(self, four_records):
        _, B, C, H = four_records
        # Tevo's owner edge should carry Demirçe's QID for future reference
        b_owner = B["attrs"]["owners"][0]
        assert b_owner["owner_wikidata"] == C_QID, (
            f"owner_wikidata must carry the QID ({C_QID}) from owners_raw"
        )


# ===========================================================================
# 3.  serving_item: GSI3, GSI4, orgKind, owners, parentId, L# prefix
# ===========================================================================

class TestServingItems:

    @pytest.fixture(autouse=True)
    def _items(self, four_records):
        P, B, C, H = four_records
        self.P, self.B, self.C, self.H = P, B, C, H
        self.iP = serving_item(P)
        self.iB = serving_item(B)
        self.iC = serving_item(C)
        self.iH = serving_item(H)

    # --- orgKind ---

    def test_orgkind_brand_on_tevo(self):
        assert self.iB.get("orgKind") == "brand"

    def test_orgkind_company_on_demirce(self):
        assert self.iC.get("orgKind") == "company"

    def test_orgkind_holding_on_guc(self):
        assert self.iH.get("orgKind") == "holding"

    def test_product_has_no_orgkind(self):
        assert "orgKind" not in self.iP

    # --- GSI3 partition ---

    def test_gsi3_holding_partitioned_out_of_brand_browse(self):
        assert self.iH["GSI3PK"] == "TYPE#holding", (
            "A pure holding (is_brand=False) must partition to TYPE#holding, "
            "leaving the brand browse rail"
        )

    def test_gsi3_demirce_stays_in_brand_browse_dual_role(self):
        # Demirçe is company + is_brand=True (dual-role); it must stay in TYPE#brand
        assert self.iC["GSI3PK"] == "TYPE#brand", (
            "Dual-role node (org_kind=company + is_brand=True) must remain in TYPE#brand"
        )

    def test_gsi3_tevo_is_type_brand(self):
        assert self.iB["GSI3PK"] == "TYPE#brand"

    def test_gsi3_product_is_type_product(self):
        assert self.iP["GSI3PK"] == "TYPE#product"

    # --- owners projected onto items ---

    def test_owners_present_on_tevo_item(self):
        assert "owners" in self.iB, "Tevo's serving item must carry the owners list"

    def test_owners_present_on_demirce_item(self):
        assert "owners" in self.iC, "Demirçe's serving item must carry the owners list"

    def test_owners_absent_on_holding_item(self):
        assert "owners" not in self.iH, (
            "Güç Holding has no owners, so its serving item must not have an owners key"
        )

    def test_owners_absent_on_product_item(self):
        assert "owners" not in self.iP

    # --- GSI4 reverse edge (ownership) ---

    def test_tevo_gsi4_points_to_demirce(self):
        """Tevo's GSI4PK must be PARENT#L#<Demirçe-id> so the Demirçe page can query
        its subsidiary list via DynamoDB (design §3b)."""
        expected = f"PARENT#L#{C_ID}"
        assert self.iB.get("GSI4PK") == expected, (
            f"Tevo's GSI4PK should be {expected!r}, got {self.iB.get('GSI4PK')!r}"
        )

    def test_demirce_gsi4_points_to_guc(self):
        expected = f"PARENT#L#{H_ID}"
        assert self.iC.get("GSI4PK") == expected, (
            f"Demirçe's GSI4PK should be {expected!r}, got {self.iC.get('GSI4PK')!r}"
        )

    def test_product_gsi4_points_to_tevo(self):
        """Product uses attrs.parent_id (set by link_brand_edges); GSI4PK should
        point to Tevo so the brand page's product list resolves."""
        expected = f"PARENT#L#{B_ID}"
        assert self.iP.get("GSI4PK") == expected, (
            f"Product's GSI4PK should be {expected!r}, got {self.iP.get('GSI4PK')!r}"
        )

    def test_holding_has_no_gsi4(self):
        """Güç Holding is the top of chain — no parent — so no GSI4PK."""
        assert "GSI4PK" not in self.iH, (
            "Top-of-chain holding must not have a GSI4PK"
        )

    # --- GSI4SK format ---

    def test_gsi4sk_format_tevo(self):
        """GSI4SK = '<entity_type>#<full_id>' — type-grouped, full id, unique."""
        assert self.iB.get("GSI4SK") == f"brand#{B_ID}"

    def test_gsi4sk_format_demirce(self):
        assert self.iC.get("GSI4SK") == f"brand#{C_ID}"

    def test_gsi4sk_format_product(self):
        assert self.iP.get("GSI4SK") == f"product#{P_ID}"

    # --- L# prefix invariant ---

    def test_gsi4pk_has_l_prefix_exactly_once(self):
        """'PARENT#L#<id>' must contain 'L#' exactly once, and the id that follows
        must NOT itself start with 'L#' (would double-prefix the key)."""
        for label, item in (("Tevo", self.iB), ("Demirçe", self.iC), ("Product", self.iP)):
            pk = item.get("GSI4PK", "")
            if not pk:
                continue
            # Strip the 'PARENT#' prefix, leaving 'L#<id>'
            rest = pk[len("PARENT#"):]
            assert rest.startswith("L#"), f"{label}: remainder of GSI4PK should start with L#, got {rest!r}"
            bare_id = rest[len("L#"):]
            assert not bare_id.startswith("L#"), (
                f"{label}: bare id in GSI4PK must NOT be prefixed with 'L#' again, got {bare_id!r}"
            )

    # --- parentId (product breadcrumb, TRUE hierarchy only) ---

    def test_product_has_parentid_l_prefix(self):
        """Product has a TRUE parent (brand), so parentId = L#<brand_id>."""
        expected = f"L#{B_ID}"
        assert self.iP.get("parentId") == expected, (
            f"Product parentId should be {expected!r}, got {self.iP.get('parentId')!r}"
        )

    def test_brand_nodes_have_no_parentid(self):
        """Brand/company/holding nodes get ownership edges, NOT product-hierarchy parentId.
        The ownership reverse-edge is corporate; parentId is reserved for product→brand."""
        for label, item in (("Tevo", self.iB), ("Demirçe", self.iC), ("Holding", self.iH)):
            assert "parentId" not in item, (
                f"{label}: brand/company/holding must not carry parentId "
                "(ownership is a corporate edge, not product hierarchy)"
            )

    # --- PK / SK invariants ---

    def test_all_items_have_correct_pk_sk(self):
        for cid, item in ((P_ID, self.iP), (B_ID, self.iB), (C_ID, self.iC), (H_ID, self.iH)):
            assert item["PK"] == f"L#{cid}"
            assert item["SK"] == "META"


# ===========================================================================
# 4.  search_priority
# ===========================================================================

class TestSearchPriority:

    def test_holding_is_floored_to_zero(self, four_records):
        _, _, _, H = four_records
        pub = H.get("public") or {}
        assert search_priority(H, pub) == 0, (
            "Pure holding (is_brand=False, org_kind=holding) must have search_priority=0 "
            "(excluded from nearby browse per design §3c)"
        )

    def test_pure_company_is_floored_to_zero(self):
        """A pure company (is_brand=False, org_kind=company) is also excluded from browse."""
        C_pure = _make_brand_node("c_pure_" + "0" * 26, "Pure Corp",
                                  "Q9999999", "company", False)
        pub = C_pure.get("public") or {}
        assert search_priority(C_pure, pub) == 0

    def test_dual_role_demirce_is_searchable(self, four_records):
        _, _, C, _ = four_records
        pub = C.get("public") or {}
        assert search_priority(C, pub) == 1, (
            "Dual-role brand (is_brand=True, org_kind=company) must remain searchable "
            "(it has a real consumer face)"
        )

    def test_brand_tevo_is_searchable(self, four_records):
        _, B, _, _ = four_records
        pub = B.get("public") or {}
        assert search_priority(B, pub) == 1

    def test_product_is_searchable(self, four_records):
        P, _, _, _ = four_records
        pub = P.get("public") or {}
        assert search_priority(P, pub) == 1, (
            "Products are real search targets regardless of org_kind"
        )

    def test_search_record_emits_correct_priority_for_each_node(self, four_records):
        P, B, C, H = four_records
        # search_record delegates to search_priority internally
        assert search_record(P)["search_priority"] == 1
        assert search_record(B)["search_priority"] == 1
        assert search_record(C)["search_priority"] == 1
        assert search_record(H)["search_priority"] == 0


# ===========================================================================
# 5.  Reader ancestor-walk simulation (pure Python, no DynamoDB)
# ===========================================================================

def _walk_ancestors(records_by_id: dict, start_id: str) -> list[dict]:
    """Replicate the reader's collectAncestors walk:
      1. From a product: follow attrs.parent_id → brand node.
      2. From a brand/company node: follow attrs.owners[first where valid_to is None].owner_id.
      Stop when the node has no current owner or the depth cap (10) is hit.
    Returns the list of ancestor records in order [immediate parent, ..., root].
    """
    visited = {start_id}
    chain = []
    depth = 0
    MAX_DEPTH = 10

    current = records_by_id.get(start_id)
    if current is None:
        return chain

    # Step 1: product→brand via parent_id
    pid = (current.get("attrs") or {}).get("parent_id")
    if pid and pid not in visited:
        parent = records_by_id.get(pid)
        if parent:
            chain.append(parent)
            visited.add(pid)
            current = parent

    # Step 2: follow current-owner edges up the corporate ladder
    while depth < MAX_DEPTH:
        owners = (current.get("attrs") or {}).get("owners") or []
        # Current owner = first edge with valid_to is None (mirrors reader rule)
        owner_edge = next((e for e in owners if e.get("valid_to") is None), None)
        if not owner_edge:
            break
        oid = owner_edge.get("owner_id")
        if not oid or oid in visited:
            break
        owner_node = records_by_id.get(oid)
        if not owner_node:
            break
        chain.append(owner_node)
        visited.add(oid)
        current = owner_node
        depth += 1

    return chain


class TestAncestorWalk:

    @pytest.fixture(autouse=True)
    def _setup(self, four_records):
        P, B, C, H = four_records
        self.records_by_id = {r["id"]: r for r in (P, B, C, H)}
        self.P, self.B, self.C, self.H = P, B, C, H

    def test_walk_from_product_yields_three_ancestors(self):
        chain = _walk_ancestors(self.records_by_id, P_ID)
        assert len(chain) == 3, (
            f"Product walk should yield [Brand, Company, Holding]; got {[r['name'] for r in chain]}"
        )

    def test_walk_chain_order_brand_company_holding(self):
        chain = _walk_ancestors(self.records_by_id, P_ID)
        assert chain[0]["id"] == B_ID, f"Immediate parent must be Tevo, got {chain[0]['name']!r}"
        assert chain[1]["id"] == C_ID, f"Next ancestor must be Demirçe, got {chain[1]['name']!r}"
        assert chain[2]["id"] == H_ID, f"Root ancestor must be Güç Holding, got {chain[2]['name']!r}"

    def test_walk_chain_orgkind_tier_labels(self):
        chain = _walk_ancestors(self.records_by_id, P_ID)
        assert chain[0]["attrs"]["org_kind"] == "brand"
        assert chain[1]["attrs"]["org_kind"] == "company"
        assert chain[2]["attrs"]["org_kind"] == "holding"

    def test_walk_from_brand_yields_two_ancestors(self):
        """Starting walk at Tevo (not from the product) should give [Demirçe, Güç]."""
        chain = _walk_ancestors(self.records_by_id, B_ID)
        assert len(chain) == 2, (
            f"Brand walk should yield [Company, Holding]; got {[r['name'] for r in chain]}"
        )
        assert chain[0]["id"] == C_ID
        assert chain[1]["id"] == H_ID

    def test_walk_from_company_yields_one_ancestor(self):
        chain = _walk_ancestors(self.records_by_id, C_ID)
        assert len(chain) == 1
        assert chain[0]["id"] == H_ID

    def test_walk_from_holding_yields_empty_chain(self):
        chain = _walk_ancestors(self.records_by_id, H_ID)
        assert chain == [], "Top of chain walk should return no ancestors"

    def test_walk_does_not_revisit_nodes(self):
        """Guard: the visited set must prevent any node appearing twice in the chain."""
        chain = _walk_ancestors(self.records_by_id, P_ID)
        ids = [r["id"] for r in chain]
        assert len(ids) == len(set(ids)), f"Duplicate node in ancestor chain: {ids}"

    def test_walk_agrees_with_serving_gsi4_topology(self):
        """The ancestor walk chain must be consistent with the GSI4PK reverse edges:
        each ancestor (except the root) should emit a GSI4PK pointing to its OWN
        current owner.  This proves the serving and walking agree on topology."""
        chain = _walk_ancestors(self.records_by_id, P_ID)
        # chain = [B, C, H]
        # B's GSI4PK should point to C; C's GSI4PK should point to H
        iB = serving_item(self.B)
        iC = serving_item(self.C)
        assert iB.get("GSI4PK") == f"PARENT#L#{chain[1]['id']}", (
            "Tevo's GSI4PK must match the second ancestor (Demirçe)"
        )
        assert iC.get("GSI4PK") == f"PARENT#L#{chain[2]['id']}", (
            "Demirçe's GSI4PK must match the third ancestor (Güç Holding)"
        )


# ===========================================================================
# 6.  Cross-cutting L# format invariants (regression guard)
# ===========================================================================

class TestLHashInvariants:
    """These assertions are standalone (no fixture) so they serve as regression
    guards that can run independently from the full e2e fixture."""

    def test_gsi4pk_always_has_parent_l_prefix(self):
        B = _make_brand_node(B_ID, "Tevo", B_QID, "brand", True,
                             owners_raw=[_raw_ownership(C_QID)])
        C = _make_brand_node(C_ID, "Demirçe", C_QID, "company", True)
        link_ownership_edges([B, C])
        item = serving_item(B)
        pk = item.get("GSI4PK", "")
        assert pk.startswith("PARENT#L#"), f"GSI4PK {pk!r} must start with 'PARENT#L#'"

    def test_parentid_always_has_l_prefix(self):
        P = _make_product_node()
        B = _make_brand_node(B_ID, "Tevo", B_QID, "brand", True)
        link_brand_edges([P, B])
        item = serving_item(P)
        pid = item.get("parentId", "")
        assert pid.startswith("L#"), f"parentId {pid!r} must start with 'L#'"
        # and the bare id after the prefix must NOT itself start with L#
        assert not pid[2:].startswith("L#"), (
            f"parentId {pid!r} must not double-prefix (bare id after L# starts with L# again)"
        )

    def test_gsi4pk_contains_l_prefix_exactly_once(self):
        """'PARENT#L#<id>' — the string 'L#' must appear exactly once."""
        B = _make_brand_node(B_ID, "Tevo", B_QID, "brand", True,
                             owners_raw=[_raw_ownership(C_QID)])
        C = _make_brand_node(C_ID, "Demirçe", C_QID, "company", True)
        link_ownership_edges([B, C])
        item = serving_item(B)
        pk = item.get("GSI4PK", "")
        assert pk.count("L#") == 1, (
            f"GSI4PK {pk!r} must contain 'L#' exactly once (no double-prefix)"
        )

"""Offline tests for the post-merge brand-linking pass (catalog_links.link_brand_edges).

The pass stamps a DIRECTED, NON-MERGING edge attrs.parent_id (brand canonical id) onto
products + dealer POIs so brand->product / brand->dealer browse (serving GSI4, reader
getBrandProducts) resolves -- without ever pooling a dealer's reviews onto the brand.
"""
from catalog_links import link_brand_edges, _is_appliance_dealer, _brand_indexes


def _brand(cid, name, qid=None, aliases=None):
    r = {"id": cid, "entity_type": "brand", "name": name, "keys": {}, "attrs": {},
         "aliases": aliases or []}
    if qid:
        r["keys"]["wikidata"] = qid
    return r


def _product(cid, name, brand=None, brand_qid=None, gtin="1"):
    attrs = {}
    if brand:
        attrs["brand"] = brand
    if brand_qid:
        attrs["brand_wikidata"] = brand_qid
    return {"id": cid, "entity_type": "product", "name": name, "keys": {"gtin": gtin},
            "attrs": attrs}


def _dealer(cid, name, category="elektronik-magazasi", brand_qid=None):
    attrs = {}
    if brand_qid:
        attrs["brand_wikidata"] = brand_qid
    return {"id": cid, "entity_type": "business", "name": name, "keys": {"osm": cid},
            "lat": 41.0, "lon": 29.0,
            "public": {"category": category, "category_slug": category}, "attrs": attrs}


# ---- products -------------------------------------------------------------

def test_product_links_to_brand_by_name():
    brand = _brand("b_yeltek", "Yeltek", qid="Q9000004")
    prod = _product("p1", "Yeltek 43UA9600", brand="Yeltek")
    stats = link_brand_edges([brand, prod])
    assert prod["attrs"]["parent_id"] == "b_yeltek"
    assert stats["product_linked"] == 1


def test_product_links_to_brand_by_slug():
    # brand-products.py stamps attrs.brand_slug; a brand entity named "Ülfet" slugifies to
    # "ulfet" -> the product resolves even if the display-name string differs in diacritics.
    brand = _brand("b_ulfet", "Ülfet", qid="Q1")
    prod = _product("p_u", "Ülfet Çikolatalı Gofret", brand="Ulfet")
    prod["attrs"]["brand_slug"] = "ulfet"
    stats = link_brand_edges([brand, prod])
    assert prod["attrs"]["parent_id"] == "b_ulfet"
    assert stats["product_linked"] == 1


def test_product_resolves_via_slug_fallback_when_fold_fails():
    # attrs.brand carries punctuation the fold keeps ("tevo!") but slugify strips ("tevo"),
    # so the `by_name.get(...) or by_slug.get(...)` fallback is what lands the link.
    brand = _brand("b_tevo", "Tevo", qid="Q9000002")
    prod = _product("p_b", "Tevo Washer", brand="Tevo!")   # no brand_slug set
    link_brand_edges([brand, prod])
    assert prod["attrs"]["parent_id"] == "b_tevo"


def test_product_brand_qid_takes_precedence_over_name():
    # brand_wikidata resolves even if the NAME string is missing/mismatched.
    brand = _brand("b_mond", "Dünyagıda", qid="Q9000007")
    prod = _product("p2", "Dağçiko", brand="Ustagıda", brand_qid="Q9000007")
    link_brand_edges([brand, prod])
    assert prod["attrs"]["parent_id"] == "b_mond"


def test_product_with_no_matching_brand_stays_orphan():
    prod = _product("p3", "Generic Cola", brand="NoSuchBrand")
    stats = link_brand_edges([prod])
    assert "parent_id" not in prod["attrs"]
    assert stats["product_linked"] == 0


# ---- dealers --------------------------------------------------------------

def test_dealer_links_via_nav_edge_not_parent_when_appliance():
    # §5.4: a dealer is INDEPENDENT -> it gets attrs.brand_id (nav edge), NEVER parent_id
    # (which would render it a child "Yeltek > shop"). electronics category clears the gate.
    brand = _brand("b_yeltek", "Yeltek", qid="Q9000004")
    dealer = _dealer("d1", "Yeltek Yetkili Servisi", category="electronics")
    stats = link_brand_edges([brand, dealer])
    assert dealer["attrs"]["brand_id"] == "b_yeltek"
    assert dealer["attrs"]["brand_slug"] == "yeltek"
    assert dealer["attrs"]["brand_wikidata"] == "Q9000004"   # backfilled from the matched brand
    assert "parent_id" not in dealer["attrs"]                # NOT a child of the brand
    assert stats["dealer_linked"] == 1


def test_dealer_appliance_repair_raw_category_still_links():
    # appliance_repair_service currently remaps to `ev-tadilat` (not an appliance slug), but
    # the RAW-category "appliance" hint catches it -- a genuine white-goods service shop.
    brand = _brand("b_yeltek", "Yeltek", qid="Q9000004")
    dealer = _dealer("d1b", "Yeltek Servisi", category="appliance_repair_service")
    link_brand_edges([brand, dealer])
    assert dealer["attrs"]["brand_id"] == "b_yeltek"


def test_dealer_not_linked_when_category_not_appliance():
    # "Yeltek Cafe" in a food category shares the token but is NOT an appliance dealer.
    brand = _brand("b_yeltek", "Yeltek", qid="Q9000004")
    dealer = _dealer("d2", "Yeltek Cafe", category="restoran-lokanta")
    stats = link_brand_edges([brand, dealer])
    assert "brand_id" not in dealer["attrs"]
    assert stats["dealer_linked"] == 0


def test_automotive_shop_sharing_brand_token_is_not_linked():
    # Kuvvet/Şimşek/Işıltı make CAR parts too. A "Kuvvet Oto Servisi" / car_repair POI must
    # NOT link to the Kuvvet APPLIANCE brand. Excluded by raw category AND the "oto" name token.
    brand = _brand("b_kuvvet", "Kuvvet", qid="Q9000008")
    d_cat = _dealer("d_auto1", "Kuvvet Car Service", category="car_repair")
    d_name = _dealer("d_auto2", "Kuvvet Oto Servisi", category="")   # no category, name says auto
    stats = link_brand_edges([brand, d_cat, d_name])
    assert "brand_id" not in d_cat["attrs"]
    assert "brand_id" not in d_name["attrs"]
    assert stats["dealer_linked"] == 0


def test_dealer_with_parked_brand_qid_links_regardless_of_category():
    # An explicit source brand:wikidata tag is authoritative -> link even off-category.
    brand = _brand("b_tevo", "Tevo", qid="Q9000002")
    dealer = _dealer("d3", "Some Store", category="restoran-lokanta", brand_qid="Q9000002")
    link_brand_edges([brand, dealer])
    assert dealer["attrs"]["brand_id"] == "b_tevo"


def test_dealer_with_two_brand_tokens_is_ambiguous_and_skipped():
    # "Yeltek Tevo Servis" -> two brand tokens -> can't pick one -> no link (conservative).
    vb = _brand("b_yeltek", "Yeltek", qid="Q9000004")
    bb = _brand("b_tevo", "Tevo", qid="Q9000002")
    dealer = _dealer("d4", "Yeltek Tevo Servis", category="beyaz-esya")
    link_brand_edges([vb, bb, dealer])
    assert "brand_id" not in dealer["attrs"]


def test_bare_brand_dealer_with_no_brand_entity_stays_orphan():
    # If no Yeltek brand node exists in the catalog, there is no cid to point at -> orphan.
    dealer = _dealer("d5", "Yeltek", category="elektronik-magazasi")
    stats = link_brand_edges([dealer])
    assert "brand_id" not in dealer["attrs"]
    assert stats["dealer_linked"] == 0


# ---- invariants -----------------------------------------------------------

def test_brand_records_are_never_given_a_parent():
    brand = _brand("b_yeltek", "Yeltek", qid="Q9000004")
    link_brand_edges([brand])
    assert "parent_id" not in brand["attrs"]


def test_idempotent_preexisting_parent_is_preserved():
    brand = _brand("b_yeltek", "Yeltek", qid="Q9000004")
    prod = _product("p1", "Yeltek TV", brand="Yeltek")
    prod["attrs"]["parent_id"] = "manual_override"
    stats = link_brand_edges([brand, prod])
    assert prod["attrs"]["parent_id"] == "manual_override"
    assert stats["product_linked"] == 0


def test_ambiguous_brand_name_collision_drops_name_match():
    # Two distinct brands fold to the same name -> name lookup is dropped (can't disambiguate).
    b1 = _brand("b_a", "Acme", qid="Q1")
    b2 = _brand("b_b", "Açme", qid="Q2")   # tr-folds to "acme" too
    prod = _product("p1", "Acme Widget", brand="Acme")
    link_brand_edges([b1, b2, prod])
    assert "parent_id" not in prod["attrs"]


def test_is_appliance_dealer_hints():
    assert _is_appliance_dealer(_dealer("x", "Yeltek", category="electronics"))
    assert _is_appliance_dealer(_dealer("x", "Yeltek", category="appliance_store"))
    assert not _is_appliance_dealer(_dealer("x", "Yeltek", category="restoran-lokanta"))


# ---- ownership edges ------------------------------------------------------
from catalog_links import link_ownership_edges


def _brand_owned(cid, name, qid, owners_raw):
    return {"id": cid, "entity_type": "brand", "name": name,
            "keys": {"wikidata": qid}, "attrs": {"owners_raw": owners_raw}, "aliases": []}


def _raw(qid, edge_kind="parent_org", **kw):
    base = {"owner_wikidata": qid, "edge_kind": edge_kind, "proportion": None,
            "valid_from": None, "valid_to": None, "rank": "normal"}
    base.update(kw)
    return base


def test_owner_edge_resolves_qid_to_canonical_id():
    demirce = _brand("b_arc", "Demirçe", qid="Q9000001")
    tevo = _brand_owned("b_tevo", "Tevo", "Q9000002", [_raw("Q9000001")])
    stats = link_ownership_edges([demirce, tevo])
    assert tevo["attrs"]["owners"] == [{
        "owner_id": "b_arc", "owner_wikidata": "Q9000001", "edge_kind": "parent_org",
        "proportion": None, "valid_from": None, "valid_to": None, "rank": "normal",
    }]
    assert stats["owner_edges"] == 1


def test_open_world_drop_when_owner_absent_from_catalog():
    # Owner QID not in the catalog (foreign parent we didn't scrape) -> edge dropped, slot open.
    tevo = _brand_owned("b_tevo", "Tevo", "Q9000002", [_raw("Q_FOREIGN")])
    stats = link_ownership_edges([tevo])
    assert "owners" not in tevo["attrs"]
    assert stats["owner_edges"] == 0


def test_self_edge_is_dropped():
    # Bad data: a node owning itself -> never emit a self-referential owner edge.
    b = _brand_owned("b_x", "X", "Q1", [_raw("Q1")])
    link_ownership_edges([b])
    assert "owners" not in b["attrs"]


def test_direct_cycle_is_broken():
    # A owns B, B owns A. Each resolves the other, but neither may point back to form a 2-cycle.
    a = _brand_owned("b_a", "A", "Q1", [_raw("Q2")])
    b = _brand_owned("b_b", "B", "Q2", [_raw("Q1")])
    stats = link_ownership_edges([a, b])
    # Exactly one direction survives; the back-edge that would close the cycle is dropped.
    edged = [r for r in (a, b) if r["attrs"].get("owners")]
    assert len(edged) == 1
    assert stats["owner_edges"] == 1


def test_multi_parent_all_resolvable_kept():
    # Yankı -> Demirçe AND Tevo, both in catalog -> both edges kept.
    arc = _brand("b_arc", "Demirçe", qid="Q9000001")
    tevo = _brand("b_tevo", "Tevo", qid="Q9000002")
    yanki = _brand_owned("b_gr", "Yankı", "Q9000006", [_raw("Q9000001"), _raw("Q9000002")])
    link_ownership_edges([arc, tevo, yanki])
    assert [o["owner_id"] for o in yanki["attrs"]["owners"]] == ["b_arc", "b_tevo"]


def test_temporal_and_proportion_fields_carried_through():
    kurgu = _brand("b_kurgu", "Kurgu Holding", qid="Q9000005")
    yeltek = _brand_owned("b_v", "Yeltek", "Q9000004",
                          [_raw("Q9000005", edge_kind="owned_by", proportion=0.5,
                                valid_from="+2008-01-01T00:00:00Z", valid_to=None)])
    link_ownership_edges([kurgu, yeltek])
    o = yeltek["attrs"]["owners"][0]
    assert o["proportion"] == 0.5 and o["valid_from"] == "+2008-01-01T00:00:00Z"
    assert o["valid_to"] is None


def test_idempotent_when_owners_already_resolved():
    kurgu = _brand("b_kurgu", "Kurgu", qid="Q9000005")
    yeltek = _brand_owned("b_v", "Yeltek", "Q9000004", [_raw("Q9000005")])
    yeltek["attrs"]["owners"] = [{"owner_id": "manual", "owner_wikidata": "Q9000005",
                                  "edge_kind": "parent_org", "proportion": None,
                                  "valid_from": None, "valid_to": None, "rank": "normal"}]
    stats = link_ownership_edges([kurgu, yeltek])
    assert yeltek["attrs"]["owners"][0]["owner_id"] == "manual"   # preserved
    assert stats["owner_edges"] == 0


def test_no_owners_raw_is_noop():
    b = _brand("b_x", "X", qid="Q1")
    stats = link_ownership_edges([b])
    assert "owners" not in b["attrs"]
    assert stats["owner_edges"] == 0


# ---- override union (§3d admin curation) -----------------------------------

def _min_node(cid, owners_raw=None):
    # Minimal record shape link_ownership_edges reads: id + attrs. Override path
    # never touches by_qid, so no wikidata field is required.
    return {"id": cid, "entity_type": "brand", "name": cid,
            "attrs": {"owners_raw": owners_raw}}


def test_override_adds_edge_when_none_auto_resolved():
    child = _min_node("11111111-1111-1111-1111-111111111111", owners_raw=[])
    parent = _min_node("22222222-2222-2222-2222-222222222222")
    overrides = [{"child_cid": child["id"], "parent_cid": parent["id"],
                  "edge_kind": "parent_org", "proportion": None,
                  "valid_from": None, "valid_to": None, "rank": "normal"}]
    link_ownership_edges([child, parent], overrides=overrides)
    owners = child["attrs"]["owners"]
    assert len(owners) == 1
    assert owners[0]["owner_id"] == parent["id"]  # bare uuid, matches auto-resolved shape
    assert owners[0]["owner_wikidata"] is None
    assert owners[0]["edge_kind"] == "parent_org"


def test_override_dedupes_same_parent_last_wins():
    # Two overrides to the SAME parent -> the union's `owners = [e ... != pc]` replace step
    # must leave exactly ONE edge carrying the LAST override's values (correction semantics).
    child = _min_node("11111111-1111-1111-1111-111111111111", owners_raw=[])
    parent = _min_node("22222222-2222-2222-2222-222222222222")
    overrides = [
        {"child_cid": child["id"], "parent_cid": parent["id"], "edge_kind": "parent_org",
         "proportion": None, "valid_from": None, "valid_to": None, "rank": "normal"},
        {"child_cid": child["id"], "parent_cid": parent["id"], "edge_kind": "owned_by",
         "proportion": 0.6, "valid_from": None, "valid_to": None, "rank": "preferred"},
    ]
    link_ownership_edges([child, parent], overrides=overrides)
    owners = [e for e in child["attrs"]["owners"] if e["owner_id"] == parent["id"]]
    assert len(owners) == 1                      # no duplicate parent edge
    assert owners[0]["edge_kind"] == "owned_by"  # last override wins
    assert owners[0]["proportion"] == 0.6


def test_override_ignores_self_edge():
    child = _min_node("11111111-1111-1111-1111-111111111111", owners_raw=[])
    overrides = [{"child_cid": child["id"], "parent_cid": child["id"],
                  "edge_kind": "parent_org", "proportion": None,
                  "valid_from": None, "valid_to": None, "rank": "normal"}]
    link_ownership_edges([child], overrides=overrides)
    assert child["attrs"].get("owners") in (None, [])  # self-edge dropped -> no owners


def test_no_overrides_is_backward_compatible():
    child = _min_node("11111111-1111-1111-1111-111111111111", owners_raw=[])
    # Absent overrides arg must behave exactly as before.
    link_ownership_edges([child])
    assert child["attrs"].get("owners") in (None, [])


# ---- Fix 1: mutual override 2-cycle guard -----------------------------------

def test_mutual_override_produces_only_one_edge():
    """Admin overrides C->P AND P->C must not create a 2-cycle.
    Only one direction survives; the back-edge is dropped (same semantics as
    the auto-resolution loop's direct-2-cycle guard)."""
    c_id = "cccccccc-cccc-cccc-cccc-cccccccccccc"
    p_id = "pppppppp-pppp-pppp-pppp-pppppppppppp"
    child = _min_node(c_id, owners_raw=[])
    parent = _min_node(p_id, owners_raw=[])
    overrides = [
        {"child_cid": c_id, "parent_cid": p_id, "edge_kind": "parent_org",
         "proportion": None, "valid_from": None, "valid_to": None, "rank": "normal"},
        {"child_cid": p_id, "parent_cid": c_id, "edge_kind": "parent_org",
         "proportion": None, "valid_from": None, "valid_to": None, "rank": "normal"},
    ]
    stats = link_ownership_edges([child, parent], overrides=overrides)
    # Exactly one node ends up with an owner; the back-edge is dropped.
    with_owners = [r for r in (child, parent) if r["attrs"].get("owners")]
    assert len(with_owners) == 1, "expected exactly one direction; mutual override created a 2-cycle"
    assert stats["owner_edges"] == 1


# ---- Fix 2: warn on unapplied overrides -------------------------------------

def test_unapplied_override_counted_and_warned_when_child_not_found(capsys):
    """An override whose child_cid is absent from the catalog entirely is not applied.
    stats['overrides_unapplied'] must be >= 1 and a warning must be printed."""
    ghost_cid = "ffffffff-ffff-ffff-ffff-ffffffffffff"
    parent = _min_node("22222222-2222-2222-2222-222222222222")
    overrides = [{"child_cid": ghost_cid, "parent_cid": parent["id"],
                  "edge_kind": "parent_org", "proportion": None,
                  "valid_from": None, "valid_to": None, "rank": "normal"}]
    stats = link_ownership_edges([parent], overrides=overrides)
    assert stats["overrides_unapplied"] >= 1
    captured = capsys.readouterr()
    assert ghost_cid in captured.out
    assert "not-found" in captured.out


def test_unapplied_override_warns_non_brand_child(capsys):
    """An override whose child_cid resolves to a non-brand record (e.g. a product)
    is not applied; the warning must say 'non-brand'."""
    product_id = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
    product = {"id": product_id, "entity_type": "product", "name": "prod",
               "attrs": {}}
    parent = _min_node("22222222-2222-2222-2222-222222222222")
    overrides = [{"child_cid": product_id, "parent_cid": parent["id"],
                  "edge_kind": "parent_org", "proportion": None,
                  "valid_from": None, "valid_to": None, "rank": "normal"}]
    stats = link_ownership_edges([product, parent], overrides=overrides)
    assert stats["overrides_unapplied"] >= 1
    captured = capsys.readouterr()
    assert "non-brand" in captured.out


def test_applied_override_not_counted_as_unapplied():
    """An override that IS applied must NOT increment overrides_unapplied."""
    child = _min_node("11111111-1111-1111-1111-111111111111", owners_raw=[])
    parent = _min_node("22222222-2222-2222-2222-222222222222")
    overrides = [{"child_cid": child["id"], "parent_cid": parent["id"],
                  "edge_kind": "parent_org", "proportion": None,
                  "valid_from": None, "valid_to": None, "rank": "normal"}]
    stats = link_ownership_edges([child, parent], overrides=overrides)
    assert stats["overrides_unapplied"] == 0
    assert stats["owner_edges"] == 1


# ---- Fix 3: cycle-guard-skipped override counts as unapplied ----------------

def test_cycle_guard_skipped_override_counted_as_unapplied(capsys):
    """A child with one applied override AND one cycle-guard-skipped override must have
    overrides_unapplied >= 1 for the skipped edge. The child IS in ov_applied_children
    (the applied edge put it there) so the trailing warn block won't catch it — the skip
    point itself must increment the counter.

    Setup: parent2 resolves child as its auto owner (p2->c via owners_raw QID). parent2
    is listed BEFORE child so that edge is committed to `resolved` before child's overrides
    are evaluated. The override c->p2 would then close a 2-cycle and must be skipped+counted.
    """
    C_QID = "Q999001"
    c_id = "cccccccc-cccc-cccc-cccc-cccccccccccc"
    p1_id = "pppppppp-1111-1111-1111-111111111111"
    p2_id = "pppppppp-2222-2222-2222-222222222222"
    child = _min_node(c_id, owners_raw=[])
    parent1 = _min_node(p1_id, owners_raw=[])
    parent2 = _min_node(p2_id, owners_raw=[])
    # child has a wikidata key so parent2 can auto-resolve it as owner
    child["keys"] = {"wikidata": C_QID}
    # parent2 auto-resolves child as its owner via QID
    parent2["attrs"]["owners_raw"] = [{"owner_wikidata": C_QID, "edge_kind": "parent_org",
                                        "proportion": None, "valid_from": None,
                                        "valid_to": None, "rank": "normal"}]
    overrides = [
        # Applied: child -> parent1 (no cycle)
        {"child_cid": c_id, "parent_cid": p1_id, "edge_kind": "parent_org",
         "proportion": None, "valid_from": None, "valid_to": None, "rank": "normal"},
        # Cycle-guard-skipped: child -> parent2 closes the p2->c auto edge above
        {"child_cid": c_id, "parent_cid": p2_id, "edge_kind": "parent_org",
         "proportion": None, "valid_from": None, "valid_to": None, "rank": "normal"},
    ]
    # parent2 MUST come before child so that p2->c is committed to `resolved` before
    # child's override block runs (loop iterates in list order).
    stats = link_ownership_edges([parent2, child, parent1], overrides=overrides)
    # The applied override (c->p1) succeeded; the cycle-guard-skipped one (c->p2) must
    # be visible in overrides_unapplied.
    assert stats["overrides_unapplied"] >= 1, (
        "cycle-guard-skipped override edge must be counted in overrides_unapplied"
    )
    captured = capsys.readouterr()
    assert "cycle-guard" in captured.out or "skipped" in captured.out, (
        "a warning must be printed for the cycle-guard-skipped override"
    )

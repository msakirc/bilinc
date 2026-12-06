#!/usr/bin/env python3
"""Bilinc -- post-merge brand-linking pass (the missing brand<->child edge).

The dedup merge (merge-catalog.py) mints each entity in ISOLATION; it never connects a
product to its brand, nor a "Yeltek Yetkili Servis" dealer POI to the Yeltek brand node.
Those edges power brand->product / brand->dealer browse (serving GSI4, reader
`getBrandProducts`). This pass runs AFTER the merge, over the canonical records, and stamps
edges. TWO edge kinds, DIFFERENT hierarchy semantics (design 2026-07-14 §5.2/§5.4):

  - product -> brand : a TRUE parent. Stamped as `attrs.parent_id = <brand cid>`. The product
                       IS a child of the brand (tables.sql parent_id CHECK allows product->brand),
                       so the serving layer also emits a top-level `parentId` (breadcrumb walk).
                       Resolved by the product's brand key (`attrs.brand_wikidata`) else its
                       brand NAME (`attrs.brand`) against the catalog's own brand entities.
  - dealer -> brand : a NAVIGATIONAL edge, NOT a parent. Stamped as `attrs.brand_id = <brand cid>`
                       (+ `brand_slug` / `brand_wikidata`). §5.4 is explicit that a dealer is an
                       INDEPENDENT business, NOT a child of the brand, so it must NOT get a
                       top-level `parentId` (never rendered "Yeltek > this shop"). It still
                       appears under the brand's dealer list via GSI4. Resolved by a
                       `KNOWN_DEALER_BRANDS` token in the name, GATED to electronics/appliance/
                       service categories AND hard-excluded from automotive (Kuvvet/Şimşek/Işıltı
                       make car parts too -- a car-repair POI must not link to the appliance brand),
                       or by an explicit parked `brand:wikidata` source tag (authoritative).

CRITICAL (design §5.2): this is NAVIGATION, never AGGREGATION. Every child keeps its OWN
canonical_id and its OWN reviews/facts; an edge must NEVER pool one dealer's 1-star review onto
the brand or the other ~1,600 dealers. We only add metadata -- we never union clusters, never
touch id/keys/sources. The bare-brand over-MERGE is blocked upstream in `match_business`
(KNOWN_DEALER_BRANDS guard); this pass is the complementary NAV link.

Pure (no I/O); unit-tested offline. Called by merge-catalog.run() before writing the catalog.
"""
import catalog_common as cc
import catalog_categories as cat

# Remapped taxonomy slugs that ARE appliance/electronics/technical-service dealers.
APPLIANCE_SLUGS = frozenset({
    "elektronik-magazasi", "teknik-servis", "teknoloji", "teknoloji-diger",
})
# Substring hints (tr-folded) over the RAW source category -- catches appliance/electronics/
# telecom dealers whose raw category remaps elsewhere (e.g. `appliance_repair_service`
# currently maps to `ev-tadilat`, not an appliance slug, but is a genuine white-goods service).
RAW_APPLIANCE_HINTS = (
    "electronic", "elektronik", "appliance", "beyaz-esya", "white-good",
    "mobile_phone", "phone_store", "computer", "telecom", "telekom", "gsm",
)
# Automotive markers -- HARD exclude. Several KNOWN_DEALER_BRANDS (Kuvvet/Şimşek/Işıltı) are
# cross-domain (car parts), so a "<brand> Oto Servisi" / car_repair POI must never link to the
# appliance brand. Auto raw categories remap to oto-tamir / lastikci / oto-galeri.
AUTO_RAW_HINTS = ("auto", "car_", "motorcycle", "vehicle")
AUTO_SLUGS = frozenset({"oto-tamir", "lastikci", "oto-galeri", "oto-yikama"})
AUTO_NAME_TOKENS = frozenset({"oto", "otomotiv"})


def _folded(s) -> str:
    return cc.tr_fold((s or "").lower()).strip()


def _is_automotive(rec: dict) -> bool:
    pub = rec.get("public") or {}
    raw = _folded(pub.get("category"))
    slug = _folded(cat.effective_category_slug(rec))
    if slug in AUTO_SLUGS:
        return True
    if any(a in raw for a in AUTO_RAW_HINTS):
        return True
    return bool(cc.name_tokens(rec.get("name", "")) & AUTO_NAME_TOKENS)


def _is_appliance_dealer(rec: dict) -> bool:
    if _is_automotive(rec):
        return False
    pub = rec.get("public") or {}
    slug = _folded(cat.effective_category_slug(rec))
    if slug in APPLIANCE_SLUGS:
        return True
    raw = _folded(pub.get("category"))
    return any(h in raw for h in RAW_APPLIANCE_HINTS)


def _brand_indexes(records):
    """Lookups from the catalog's own brand entities: by wikidata QID, by folded full name
    (+ aliases), by slugified name (+ aliases), by curated dealer-brand token, and cid->qid.
    Ambiguous keys (same key -> two different brand ids) are dropped so a collision never
    mis-attributes a child."""
    by_qid, by_name, by_slug, by_token, qid_by_cid = {}, {}, {}, {}, {}
    ambiguous_names, ambiguous_slugs, ambiguous_tokens = set(), set(), set()
    for r in records:
        if r.get("entity_type") != cc.ENTITY_BRAND:
            continue
        cid = r["id"]
        qid = (r.get("keys") or {}).get("wikidata")
        if qid:
            by_qid.setdefault(qid, cid)
            qid_by_cid.setdefault(cid, qid)
        for nm in [r.get("name", "")] + list(r.get("aliases") or []):
            key = _folded(nm)
            if key:
                if key in by_name and by_name[key] != cid:
                    ambiguous_names.add(key)
                else:
                    by_name.setdefault(key, cid)
            sl = cc.slugify(nm)
            if sl:
                if sl in by_slug and by_slug[sl] != cid:
                    ambiguous_slugs.add(sl)
                else:
                    by_slug.setdefault(sl, cid)
        for tok in cc.name_tokens(r.get("name", "")):
            if tok in cc.KNOWN_DEALER_BRANDS:
                if tok in by_token and by_token[tok] != cid:
                    ambiguous_tokens.add(tok)
                else:
                    by_token.setdefault(tok, cid)
    for k in ambiguous_names:
        by_name.pop(k, None)
    for k in ambiguous_slugs:
        by_slug.pop(k, None)
    for k in ambiguous_tokens:
        by_token.pop(k, None)
    return by_qid, by_name, by_slug, by_token, qid_by_cid


# Public alias for the brand-index builder so the streaming (low-mem) merge path can build
# the index from JUST the brand entities loaded off disk, then stamp products/businesses one
# record at a time (constant RAM). `link_brand_edges` below is the in-RAM wrapper over the pair.
def build_brand_index(records):
    """Return the 5-tuple brand index (by_qid, by_name, by_slug, by_token, qid_by_cid).
    `records` may be the whole canon or just the brand entities -- non-brands are ignored."""
    return _brand_indexes(records)


def stamp_brand_edge(r, index) -> str | None:
    """Stamp ONE record's product->brand `attrs.parent_id` or dealer->brand `attrs.brand_id`
    in place, using a prebuilt `index` (from build_brand_index). Returns "product" / "dealer"
    for a stamped edge, else None. Idempotent: an already-linked record returns None untouched.
    The per-record half of link_brand_edges, shared by the in-RAM and streaming callers."""
    by_qid, by_name, by_slug, by_token, qid_by_cid = index
    et = r.get("entity_type")
    attrs = r.setdefault("attrs", {})

    if et == cc.ENTITY_PRODUCT:
        if attrs.get("parent_id"):
            return None
        brand_cid = None
        qid = attrs.get("brand_wikidata")
        if qid:
            brand_cid = by_qid.get(qid)
        if not brand_cid and attrs.get("brand_slug"):
            brand_cid = by_slug.get(cc.slugify(attrs["brand_slug"]))
        if not brand_cid and attrs.get("brand"):
            brand_cid = by_name.get(_folded(attrs["brand"])) or by_slug.get(cc.slugify(attrs["brand"]))
        if brand_cid and brand_cid != r["id"]:
            attrs["parent_id"] = brand_cid            # product IS a child of the brand
            if not attrs.get("brand_wikidata") and qid_by_cid.get(brand_cid):
                attrs["brand_wikidata"] = qid_by_cid[brand_cid]
            return "product"

    elif et == cc.ENTITY_BUSINESS:
        if attrs.get("brand_id"):
            return None
        brand_cid = None
        qid = attrs.get("brand_wikidata")
        if qid:
            brand_cid = by_qid.get(qid)               # explicit source tag: trust it
        if not brand_cid and _is_appliance_dealer(r):
            toks = cc.name_tokens(r.get("name", "")) & cc.KNOWN_DEALER_BRANDS
            if len(toks) == 1:                        # exactly one brand token -> unambiguous
                tok = next(iter(toks))
                brand_cid = by_token.get(tok)
                if brand_cid:
                    attrs.setdefault("brand_slug", tok)
        if brand_cid and brand_cid != r["id"]:
            attrs["brand_id"] = brand_cid             # NAV edge only -- dealer stays independent
            if not attrs.get("brand_wikidata") and qid_by_cid.get(brand_cid):
                attrs["brand_wikidata"] = qid_by_cid[brand_cid]
            return "dealer"
    return None


def link_brand_edges(records) -> dict:
    """Stamp product->brand `attrs.parent_id` and dealer->brand `attrs.brand_id` in place.
    Returns {product_linked, dealer_linked}. Idempotent: an already-linked record is skipped.
    Thin in-RAM wrapper over build_brand_index + stamp_brand_edge (shared with the low-mem path)."""
    index = build_brand_index(records)
    stats = {"product_linked": 0, "dealer_linked": 0}
    for r in records:
        kind = stamp_brand_edge(r, index)
        if kind == "product":
            stats["product_linked"] += 1
        elif kind == "dealer":
            stats["dealer_linked"] += 1
    return stats


def link_ownership_edges(records, overrides=None) -> dict:
    """Resolve each brand node's `attrs.owners_raw[].owner_wikidata` -> the owner's canonical
    id, producing `attrs.owners` (design §4.2). OPEN-WORLD: an owner QID not in the catalog is
    DROPPED (slot stays open) -- never fabricate a node. Metadata-only: no union, no id/keys/
    sources mutation. Self-edges dropped; direct 2-cycles broken (keep one direction). Idempotent:
    a node whose `owners` is already set is skipped. Returns {owner_edges: N,
    overrides_unapplied: N}.

    `overrides`: optional list of admin edge dicts
    {child_cid, parent_cid, edge_kind, proportion, valid_from, valid_to, rank} (all
    canonical ids already resolved). UNIONed into each child's `owners` in this pass:
    a same-parent auto edge is REPLACED (admin correction wins); a new parent is appended.
    Self-edges dropped. Overrides apply only during a from-scratch resolution pass (the
    idempotent skip below means a rebuild is required to pick up new overrides -- which is
    the intended flow: overrides are exported fresh before each rebuild).

    Cycle guard for overrides: the same `resolved` set that breaks auto 2-cycles is
    consulted and updated when applying overrides, so a mutual admin override pair
    (C->P AND P->C) keeps only the first-seen direction (same semantics as the auto loop)."""
    ov_by_child = {}
    for ov in (overrides or []):
        ov_by_child.setdefault(ov["child_cid"], []).append(ov)

    # Track which override child_cids actually got an edge applied so we can warn on
    # silent drops (non-brand child, or child not in the catalog at all).
    ov_applied_children: set[str] = set()

    by_qid, _by_name, _by_slug, _by_token, _qid_by_cid = _brand_indexes(records)
    # Collect the set of all brand cids present in the catalog for the not-found check.
    all_brand_cids: set[str] = {r["id"] for r in records if r.get("entity_type") == cc.ENTITY_BRAND}
    # Collect cids of non-brand records so we can distinguish "not found" vs "non-brand".
    all_non_brand_cids: set[str] = {r["id"] for r in records if r.get("entity_type") != cc.ENTITY_BRAND}

    stats = {"owner_edges": 0, "overrides_unapplied": 0}
    resolved = {}   # child cid -> set(owner cid) that we committed (for cycle breaking)
    for r in records:
        if r.get("entity_type") != cc.ENTITY_BRAND:
            continue
        attrs = r.setdefault("attrs", {})
        if attrs.get("owners"):
            continue                                  # idempotent
        child_cid = r["id"]
        raw = attrs.get("owners_raw")
        if not raw and child_cid not in ov_by_child:
            continue
        owners = []
        for o in (raw or []):
            owner_cid = by_qid.get(o.get("owner_wikidata"))
            if not owner_cid or owner_cid == child_cid:
                continue                              # unknown owner (open-world) or self-edge
            # Break a direct 2-cycle: if the owner already committed US as ITS owner, skip.
            # NOTE: only DIRECT (A<->B) cycles are broken here; a 3+ node cycle (A->B->C->A)
            # survives the build and is caught by the reader's visited-set + depth-cap ancestor
            # walk (design §5.4, Phase 2). Real 3+ ownership cycles don't occur; the reader guard
            # is the backstop. See the plan's "KNOWN SCOPE (cycle guard)" note.
            if child_cid in resolved.get(owner_cid, set()):
                continue
            owners.append({
                "owner_id": owner_cid,
                "owner_wikidata": o.get("owner_wikidata"),
                "edge_kind": o.get("edge_kind"),
                "proportion": o.get("proportion"),
                "valid_from": o.get("valid_from"),
                "valid_to": o.get("valid_to"),
                "rank": o.get("rank", "normal"),
            })
            resolved.setdefault(child_cid, set()).add(owner_cid)
            stats["owner_edges"] += 1

        # --- override union (admin curation, §3d) ---
        for ov in ov_by_child.get(child_cid, []):
            pc = ov.get("parent_cid")
            if not pc or pc == child_cid:
                continue  # self-edge / malformed -> drop
            # Cycle guard: if this parent already has child_cid as one of ITS committed
            # owners (either via auto or a prior override), writing child_cid->pc here
            # would close a 2-cycle. Skip it (same semantics as the auto loop above).
            if child_cid in resolved.get(pc, set()):
                stats["overrides_unapplied"] += 1    # cycle-guard drop = a real dropped edge
                print(f"WARNING: override child_cid {child_cid!r} -> parent {pc!r} "
                      f"skipped (cycle-guard); override edge dropped")
                ov_applied_children.add(child_cid)   # prevent double-count in the trailing warn block
                continue
            before = len(owners)
            owners = [e for e in owners if e.get("owner_id") != pc]  # correction: replace same-parent
            if len(owners) == before:
                stats["owner_edges"] += 1  # net-new edge (replacements don't double-count)
            owners.append({
                "owner_id": pc,                       # bare uuid, same shape as auto edges
                "owner_wikidata": None,
                "edge_kind": ov.get("edge_kind"),
                "proportion": ov.get("proportion"),
                "valid_from": ov.get("valid_from"),
                "valid_to": ov.get("valid_to"),
                "rank": ov.get("rank", "normal"),
            })
            resolved.setdefault(child_cid, set()).add(pc)
            ov_applied_children.add(child_cid)
        # --- end override union ---

        if owners:
            attrs["owners"] = owners

    # --- warn on unapplied overrides (Fix 2) ---
    # An override whose child_cid never reached the override block: either the child_cid
    # is not in the catalog at all, or it is present but has entity_type != ENTITY_BRAND
    # (the loop `continue`s before the override block for non-brand records).
    for child_cid, ovs in ov_by_child.items():
        if child_cid in ov_applied_children:
            continue
        if child_cid in all_brand_cids:
            # The record IS a brand but was skipped by the idempotent guard (owners already
            # set from a prior run). Treat as applied -- the edge is present from the rebuild.
            continue
        if child_cid in all_non_brand_cids:
            reason = "non-brand"
        else:
            reason = "not-found"
        print(f"WARNING: override child_cid {child_cid!r} was NOT applied ({reason}); "
              f"{len(ovs)} override(s) dropped")
        stats["overrides_unapplied"] += len(ovs)
    # --- end warn ---

    return stats

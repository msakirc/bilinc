#!/usr/bin/env python3
"""Bilinc -- serving projection: canonical catalog record -> mobile-reader DynamoDB item.

The deduped catalog is stored as IDENTITY items (`ENTITY#<id>` / `XKEY#...`, written by
catalog_loader.py) for the resolver. The mobile app (`src/services/dynamodb.ts`) reads a
DIFFERENT shape: single-table SERVING items keyed `L#<id>` / SK `META`, with camelCase
fields and four query GSIs (GSI1 category, GSI2 city+category, GSI3 recent-by-type,
GSI4 parent). That serving shape used to be produced by migrate-to-dynamodb.py FROM
Supabase -- but the catalog left Supabase, so nothing built it from the local catalog.

This module is that missing builder. It maps a canonical record to the EXACT item shape
`build_dynamo_item` in migrate-to-dynamodb.py produced (same PK/SK, GSI keys, rating
inversion, field names), so the live reader queries keep working unchanged. Serving items
(`L#`) and identity items (`ENTITY#`) coexist in the one `bilinc-catalog` table under
distinct PK prefixes -- no collision; the reader only ever sees `L#`.

Pure (no boto3 / no I/O) so it unit-tests offline. The boto3 writer is catalog_to_dynamodb.py.

Notes on fields the local catalog does not carry:
  - rating/totalReviews: user content lives in Supabase, not the catalog -> 0.
  - createdAt: the catalog has no per-record timestamp -> a fixed default, so GSI3
    (recent-by-type) still resolves and returns items (ordering among them is arbitrary,
    matching the already-weak "trending" feature).
  - districtId: the catalog stores a district NAME, not the numeric id -> the numeric id
    is omitted, but the district NAME is carried as `district` (locality card label).
  - parentId: the catalog record carries no `parent_id` column; the brand<->child edge is
    resolved by the build's brand-linking pass (catalog_links.link_brand_edges) into
    `attrs.parent_id` (the brand's canonical id). When present, GSI4 is emitted so
    brand->product / brand->dealer browse resolves; otherwise it is omitted.
"""
import catalog_common as cc
import catalog_categories as cat

DEFAULT_TS = "2026-01-01T00:00:00Z"

# Mandatory credit for hotlinked OFF product images (images are CC BY-SA 3.0).
OFF_PHOTO_ATTRIBUTION = "Open Food Facts, CC BY-SA 3.0"


def invert_rating(rating: float) -> str:
    """Invert a 0-5 rating into a 5-char key so DynamoDB's ascending SK sort puts the
    highest rating first. Matches migrate-to-dynamodb.invert_rating exactly."""
    score = int(round((rating or 0) * 100))
    return f"{10000 - score:05d}"


def strip_none(d: dict) -> dict:
    """Drop keys whose value is None/empty -- DynamoDB rejects None and we keep items lean."""
    return {k: v for k, v in d.items() if v not in (None, "", [], {})}


def serving_item(rec: dict) -> dict:
    """Canonical catalog record -> mobile-reader serving item (plain JSON types).

    Numbers stay as float/int here; the boto3 writer converts them to Decimal."""
    cid = rec["id"]
    et = rec["entity_type"]
    name = rec["name"]
    pub = rec.get("public") or {}
    priv = rec.get("private") or {}
    attrs = rec.get("attrs") or {}
    keys = rec.get("keys") or {}
    sources = rec.get("sources") or []

    # Remap the raw Overture/FSQ category to a valid taxonomy slug at build time
    # (the stored category_slug is sparse + carries stale, non-taxonomy values).
    primary_cat = cat.effective_category_slug(rec)
    inv = invert_rating(0.0)

    item = {
        "PK": f"L#{cid}",
        "SK": "META",
        "name": name,
        "slug": cc.slugify(name) or cid,
        "entityType": et,
        "status": "active",
        "cityCode": pub.get("city_code"),
        "district": cat.effective_district(rec),
        "addressLine": pub.get("address"),
        "latitude": rec.get("lat"),
        "longitude": rec.get("lon"),
        "rating": 0,
        "totalReviews": 0,
        "createdAt": DEFAULT_TS,
        "updatedAt": DEFAULT_TS,
        # First source = primary provenance (matches the reader's source/sourceId fields).
        "source": sources[0]["source"] if sources else None,
        "sourceId": sources[0]["source_id"] if sources else None,
    }

    # Org facet + ownership edges (design 2026-07-17 §5.3). `attrs.org_kind` is the primary
    # tier LABEL (brand/company/holding); it subsumes the shipped `attrs.role` passthrough
    # (kept as a fallback for any pre-rename data). `attrs.owners` is the resolved ownership
    # chain the reader walks for the fact cascade.
    org_kind = attrs.get("org_kind") or attrs.get("role")
    if org_kind:
        item["orgKind"] = org_kind
    if attrs.get("owners"):
        item["owners"] = attrs["owners"]

    # Contacts (reader expects a flat Record<string,string>).
    contacts = strip_none({
        "phone": priv.get("phone"),
        "website": pub.get("socials"),
    })
    if contacts:
        item["contacts"] = contacts

    # Primary category (drives GSI1/GSI2 + the reader's category label).
    if primary_cat:
        item["categories"] = [{"slug": primary_cat, "primary": True}]

    # Product-specific payload + a single OFF photo.
    if et == "product":
        product_data = strip_none({
            "barcode": keys.get("gtin"),
            "allBarcodes": attrs.get("all_barcodes"),
            "brand": attrs.get("brand"),
            "nutriscore": attrs.get("nutriscore"),
            "ingredients": attrs.get("ingredients"),
            "imageUrl": attrs.get("image_url"),
        })
        if product_data:
            item["productData"] = product_data
        if attrs.get("image_url"):
            item["photos"] = [{
                "url": attrs["image_url"], "primary": True,
                "source": "off", "attribution": OFF_PHOTO_ATTRIBUTION,
            }]

    # Brand/place logo (Wikidata P154 / place P18 -> Commons hotlink) becomes the
    # serving photo for non-product entities, same shape web/mobile already read.
    elif attrs.get("logo"):
        item["photos"] = [{
            "url": attrs["logo"], "primary": True, "source": "commons",
            "attribution": attrs.get("logo_attribution") or "via Wikimedia Commons",
        }]

    # GSI1: category browse, rating-sorted.
    if primary_cat:
        item["GSI1PK"] = f"CAT#{primary_cat}"
        item["GSI1SK"] = f"R#{inv}#{cid[:8]}"

    # GSI2: city + category browse (sparse).
    if pub.get("city_code") and primary_cat:
        item["GSI2PK"] = f"CITY#{pub['city_code']}"
        item["GSI2SK"] = f"CAT#{primary_cat}#R#{inv}"

    # GSI3: recent-by-type (always present so the home rail resolves). For org nodes, partition
    # on the BRAND FACET, not entity_type, so pure corporate nodes (holdings/operating companies
    # with no consumer face) leave the brand browse rail while dual-role brands stay in it
    # (design §5.3). A brand with is_brand truthy -> TYPE#brand; a corporate-only node
    # (is_brand falsy + org_kind company/holding) -> TYPE#company / TYPE#holding.
    gsi3_type = et
    if et == "brand" and org_kind in ("company", "holding") and not attrs.get("is_brand"):
        gsi3_type = org_kind
    item["GSI3PK"] = f"TYPE#{gsi3_type}"
    item["GSI3SK"] = DEFAULT_TS

    # GSI4: parent index (brand -> its products AND its authorized dealers/branches). THREE
    # edge kinds populate the SAME browse index but differ in hierarchy semantics
    # (design 2026-07-14 §5.4 + Phase-3 §3b ownership reverse-edge 2026-07-21):
    #   - product -> brand (attrs.parent_id): a TRUE parent. We ALSO emit the top-level
    #     `parentId` the reader walks for breadcrumbs (dynamodb.ts:157 item.parentId).
    #   - dealer -> brand (attrs.brand_id): a NAVIGATIONAL edge. The shop is INDEPENDENT,
    #     NOT owned by the brand, so it lists under the brand's dealers but gets NO top-level
    #     `parentId` (never rendered "Yeltek > this shop"). Its own reviews/facts stay on its
    #     own canonical_id -- the edge NEVER pools ratings across the swarm.
    #   - child brand/company -> holding/parent-company (attrs.owners[*].owner_id, CURRENT
    #     edge only, i.e. valid_to is None): a CORPORATE OWNERSHIP reverse pointer so a
    #     holding's subsidiary roster query (PARENT#L#<holdingId>) resolves. Only fills the
    #     slot when no parent_id or brand_id is present (those take precedence). No top-level
    #     `parentId` emitted (ownership is a horizontal corporate edge, not product hierarchy).
    # Reader queries GSI4-parent by PARENT#L#<targetId> (getBrandProducts). Self-ref guarded.
    parent_id = attrs.get("parent_id")
    # Current owner: first edge in attrs.owners where valid_to is None (mirrors reader rule).
    current_owner_id = None
    for edge in (attrs.get("owners") or []):
        if edge.get("valid_to") is None:
            current_owner_id = edge.get("owner_id")
            break
    gsi4_target = parent_id or attrs.get("brand_id") or current_owner_id
    if gsi4_target and gsi4_target != cid:
        item["GSI4PK"] = f"PARENT#L#{gsi4_target}"
        item["GSI4SK"] = f"{et}#{cid}"                 # type-grouped, full-id -> unique, stable
    if parent_id and parent_id != cid:
        item["parentId"] = f"L#{parent_id}"            # breadcrumb back-ref: TRUE parents only

    # Dealer/business -> brand NAV edge (Phase-2 reader cascade). The shop is
    # INDEPENDENT (no breadcrumb parent, so distinct from parentId), but the reader
    # walks brandId to surface the brand's + owners' facts DOWN to the shop,
    # tier-labeled. GSI4PK alone is not a clean reverse-parse start for the walk.
    brand_id = attrs.get("brand_id")
    if brand_id and brand_id != cid and not parent_id:
        item["brandId"] = f"L#{brand_id}"

    return strip_none(item)

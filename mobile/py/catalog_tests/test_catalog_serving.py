"""Offline tests for the serving projection (canonical record -> mobile-reader item).

Verifies the item shape matches the live reader contract in src/services/dynamodb.ts
(PK=L#<id>, SK=META, camelCase fields, GSI1-4 keys) so running the loader produces
data the app can actually query. Pure mapping, no network/boto3.
"""
from catalog_serving import serving_item, invert_rating, DEFAULT_TS, OFF_PHOTO_ATTRIBUTION


def _business():
    return {
        "id": "28d4eac2c44b5c2b9a08151dd457ae09",
        "entity_type": "business",
        "name": "Şişli Köfteci",
        "keys": {"gers": "g1", "osm": "123"},
        "lat": 41.05,
        "lon": 28.99,
        "public": {
            "category": "turkish_restaurant",   # raw Overture cat -> remapped at build time
            "category_slug": "restoran-lokanta",
            "city_code": "34",
            "district": "Şişli",
            "address": "Halaskargazi Cad. 5",
            "socials": "https://facebook.com/x",
        },
        "private": {"phone": "+900000000000"},
        "attrs": {},
        "sources": [{"source": "overture", "source_id": "overture:g1"},
                    {"source": "openstreetmap", "source_id": "osm_node_123"}],
    }


def _product():
    return {
        "id": "51b0c511918f543cb1fe450361db86f8",
        "entity_type": "product",
        "name": "DAĞÇİKO",
        "keys": {"gtin": "0076223000264"},
        "lat": None,
        "lon": None,
        "public": {},
        "private": {},
        "attrs": {
            "brand": "Dünyagıda",
            "nutriscore": "unknown",
            "ingredients": "Şeker, süt tozu...",
            "image_url": "https://img.off/x.jpg",
            "all_barcodes": ["0076223000264"],
        },
        "sources": [{"source": "off", "source_id": "off:0076223000264"}],
    }


def test_invert_rating_zero_is_max_key():
    # score = round(rating*100); inverted = 10000-score, 5-digit. Lower key sorts first,
    # so a higher rating yields a smaller key. Matches migrate-to-dynamodb.invert_rating.
    assert invert_rating(0) == "10000"
    assert invert_rating(5.0) == "09500"   # highest rating -> smallest key
    assert invert_rating(4.2) == "09580"


def test_business_maps_to_reader_serving_shape():
    item = serving_item(_business())
    assert item["PK"] == "L#28d4eac2c44b5c2b9a08151dd457ae09"
    assert item["SK"] == "META"
    assert item["entityType"] == "business"
    assert item["slug"] == "sisli-kofteci"           # tr_fold + slugify
    assert item["status"] == "active"
    assert item["cityCode"] == "34"
    assert item["district"] == "Şişli"               # locality carried for card labels
    assert item["addressLine"] == "Halaskargazi Cad. 5"
    assert item["latitude"] == 41.05 and item["longitude"] == 28.99
    assert item["rating"] == 0 and item["totalReviews"] == 0
    # provenance from the first source
    assert item["source"] == "overture"
    assert item["sourceId"] == "overture:g1"
    # contacts flattened
    assert item["contacts"] == {"phone": "+900000000000", "website": "https://facebook.com/x"}
    # raw category remapped to the valid taxonomy slug -> drives the label + GSIs
    assert item["categories"] == [{"slug": "restoran-lokanta", "primary": True}]
    assert "productData" not in item


def test_business_gsi_keys_match_query_contract():
    item = serving_item(_business())
    # GSI1: category browse, rating-sorted
    assert item["GSI1PK"] == "CAT#restoran-lokanta"
    assert item["GSI1SK"].startswith("R#10000#")
    # GSI2: city+category — begins_with(GSI2SK, 'CAT#<slug>#R#') is the reader's query
    assert item["GSI2PK"] == "CITY#34"
    assert item["GSI2SK"].startswith("CAT#restoran-lokanta#R#")
    # GSI3: recent-by-type
    assert item["GSI3PK"] == "TYPE#business"
    assert item["GSI3SK"] == DEFAULT_TS
    # no parent linkage in the catalog -> no GSI4
    assert "GSI4PK" not in item


def test_product_maps_product_data_and_photo():
    item = serving_item(_product())
    assert item["PK"] == "L#51b0c511918f543cb1fe450361db86f8"
    assert item["entityType"] == "product"
    assert item["productData"] == {
        "barcode": "0076223000264",
        "allBarcodes": ["0076223000264"],
        "brand": "Dünyagıda",
        "nutriscore": "unknown",
        "ingredients": "Şeker, süt tozu...",
        "imageUrl": "https://img.off/x.jpg",
    }
    assert item["photos"] == [{
        "url": "https://img.off/x.jpg", "primary": True,
        "source": "off", "attribution": OFF_PHOTO_ATTRIBUTION,
    }]
    # null lat/lon stripped (DynamoDB rejects None); no city/category -> no GSI1/GSI2
    assert "latitude" not in item and "longitude" not in item
    assert "GSI1PK" not in item and "GSI2PK" not in item
    # recent-by-type still present so products surface in browse
    assert item["GSI3PK"] == "TYPE#product"


def test_brand_logo_becomes_commons_photo_with_attribution():
    rec = _business()
    rec["attrs"] = {
        "logo": "https://commons.wikimedia.org/wiki/Special:FilePath/Acme.svg?width=480",
        "logo_attribution": "Acme.svg, via Wikimedia Commons (https://commons.wikimedia.org/wiki/File:Acme.svg)",
    }
    item = serving_item(rec)
    assert item["photos"] == [{
        "url": "https://commons.wikimedia.org/wiki/Special:FilePath/Acme.svg?width=480",
        "primary": True,
        "source": "commons",
        "attribution": "Acme.svg, via Wikimedia Commons (https://commons.wikimedia.org/wiki/File:Acme.svg)",
    }]


def test_logo_ignored_for_products_in_favour_of_product_image():
    # a product with both an image and a stray logo keeps the OFF image photo
    rec = _product()
    rec["attrs"]["logo"] = "https://commons.wikimedia.org/wiki/Special:FilePath/Z.png"
    item = serving_item(rec)
    assert len(item["photos"]) == 1
    assert item["photos"][0]["source"] == "off"


def test_slug_falls_back_to_id_when_name_unsluggable():
    rec = _business()
    rec["name"] = "!!!"          # slugify -> "" -> fall back to id
    item = serving_item(rec)
    assert item["slug"] == rec["id"]


def test_orgkind_passthrough_when_present_else_absent():
    # role -> org_kind rename (spec §14): attrs.org_kind is projected as item.orgKind; absent by default.
    assert "orgKind" not in serving_item(_business())
    rec = _business()
    rec["attrs"]["org_kind"] = "company"
    assert serving_item(rec)["orgKind"] == "company"


def test_product_parent_emits_gsi4_and_top_level_parentid():
    # A product with a resolved parent brand -> GSI4 (brand->products browse) AND the top-level
    # `parentId` the reader walks for breadcrumbs (product IS a child of the brand).
    rec = _product()
    rec["attrs"]["parent_id"] = "brandcid123"
    item = serving_item(rec)
    assert item["GSI4PK"] == "PARENT#L#brandcid123"
    assert item["GSI4SK"] == f"product#{rec['id']}"
    assert item["parentId"] == "L#brandcid123"          # reader contract (dynamodb.ts item.parentId)


def test_dealer_brand_edge_emits_gsi4_but_no_parentid():
    # A Yeltek dealer/service POI carrying a NAV brand edge (attrs.brand_id) -> GSI4 so it lists
    # under the brand, but NO top-level parentId: the shop is INDEPENDENT, never "Yeltek > shop".
    rec = _business()
    rec["attrs"]["brand_id"] = "yeltekbrandcid"
    item = serving_item(rec)
    assert item["GSI4PK"] == "PARENT#L#yeltekbrandcid"
    assert item["GSI4SK"] == f"business#{rec['id']}"
    assert "parentId" not in item                        # dealer is NOT a child of the brand


def test_gsi4_absent_without_any_brand_edge():
    # No brand link -> no GSI4 and no parentId (brands/orphans don't self-populate the index).
    for rec in (_product(), _business()):
        item = serving_item(rec)
        assert "GSI4PK" not in item and "parentId" not in item


def test_gsi4_not_self_referential():
    # Guard: a record must never list itself as its own parent (would loop the browse).
    rec = _product()
    rec["attrs"]["parent_id"] = rec["id"]
    item = serving_item(rec)
    assert "GSI4PK" not in item and "GSI4SK" not in item and "parentId" not in item

    rec2 = _business()
    rec2["attrs"]["brand_id"] = rec2["id"]
    item2 = serving_item(rec2)
    assert "GSI4PK" not in item2


def _brand_node(org_kind="brand", is_brand=True, owners=None):
    return {
        "id": "aaaabbbbccccddddeeeeffff00001111",
        "entity_type": "brand",
        "name": "Tevo",
        "keys": {"wikidata": "Q9000002"},
        "lat": None, "lon": None,
        "public": {}, "private": {},
        "attrs": {"org_kind": org_kind, "is_brand": is_brand,
                  **({"owners": owners} if owners else {})},
        "sources": [{"source": "wikidata", "source_id": "wikidata:Q9000002"}],
    }


def test_orgkind_projected_onto_item():
    item = serving_item(_brand_node(org_kind="company", is_brand=True))
    assert item["orgKind"] == "company"


def test_owners_projected_onto_item():
    # A brand node with a current ownership edge (valid_to=None) and no parent_id/brand_id
    # emits `owners` on the item AND a reverse GSI4PK toward the owner so the owner's
    # subsidiary roster resolves (design §3b fix).
    owners = [{"owner_id": "b_arc", "owner_wikidata": "Q9000001", "edge_kind": "parent_org",
               "proportion": None, "valid_from": None, "valid_to": None, "rank": "normal"}]
    item = serving_item(_brand_node(owners=owners))
    assert item["owners"] == owners
    # reverse pointer so Demirçe's /company page can query PARENT#L#b_arc for subsidiary list
    assert item["GSI4PK"] == "PARENT#L#b_arc"
    assert item["GSI4SK"] == f"brand#aaaabbbbccccddddeeeeffff00001111"


def test_brand_face_keeps_type_brand_gsi3():
    # A consumer brand (is_brand True) stays in the brand browse rail regardless of org_kind.
    item = serving_item(_brand_node(org_kind="company", is_brand=True))
    assert item["GSI3PK"] == "TYPE#brand"


def test_pure_holding_leaves_consumer_browse():
    # Güç Holding: is_brand False, org_kind holding -> partitioned to TYPE#holding (out of brand rail).
    item = serving_item(_brand_node(org_kind="holding", is_brand=False))
    assert item["GSI3PK"] == "TYPE#holding"


def test_pure_company_partitioned_to_type_company():
    item = serving_item(_brand_node(org_kind="company", is_brand=False))
    assert item["GSI3PK"] == "TYPE#company"


def test_brand_without_facets_defaults_to_type_brand():
    # Legacy brand node with no org_kind/is_brand attrs -> unchanged behaviour (TYPE#brand).
    rec = _brand_node()
    rec["attrs"] = {}
    item = serving_item(rec)
    assert item["GSI3PK"] == "TYPE#brand"
    assert "orgKind" not in item and "owners" not in item


def test_non_brand_entities_unaffected_by_partition_rule():
    # Products/businesses keep TYPE#<entity_type> exactly as before.
    assert serving_item(_product())["GSI3PK"] == "TYPE#product"
    assert serving_item(_business())["GSI3PK"] == "TYPE#business"


def _dealer():
    return {
        "id": "dealerkadikoyaaaaaaaaaaaaaaaaaaaa",
        "entity_type": "business",
        "name": "Yeltek Yetkili Servis Kadıköy",
        "keys": {"gers": "g9"},
        "lat": 40.99, "lon": 29.02,
        "public": {"city_code": "34"},
        "private": {},
        "attrs": {"brand_id": "brandyeltekbbbbbbbbbbbbbbbbbbbbbb"},
        "sources": [{"source": "overture", "source_id": "overture:g9"}],
    }


def _product_with_parent():
    p = _product()
    p["attrs"]["parent_id"] = "brandmondelezcccccccccccccccccccc"
    return p


def test_dealer_emits_brandid_nav_edge_not_parentid():
    item = serving_item(_dealer())
    # readable nav edge the Phase-2 reader walks (brand -> owners cascade)
    assert item["brandId"] == "L#brandyeltekbbbbbbbbbbbbbbbbbbbbbb"
    # independent shop: NOT a breadcrumb parent
    assert "parentId" not in item
    # reverse browse index still populated (unchanged)
    assert item["GSI4PK"] == "PARENT#L#brandyeltekbbbbbbbbbbbbbbbbbbbbbb"


def test_product_has_parentid_not_brandid():
    item = serving_item(_product_with_parent())
    assert item["parentId"] == "L#brandmondelezcccccccccccccccccccc"
    # products use parent_id, never brand_id -> no brandId field
    assert "brandId" not in item


# ---------------------------------------------------------------------------
# GSI4 owner reverse-edge tests (Phase-3 §3b fix)
# ---------------------------------------------------------------------------

def test_current_owner_emits_gsi4_reverse_when_no_parent_or_brand():
    # A child brand/company with a CURRENT ownership edge (valid_to=None) and no
    # parent_id or brand_id should emit GSI4PK = PARENT#L#<owner_id> so the
    # holding/company page's subsidiary roster query resolves.
    owner_id = "holdingkockkkkkkkkkkkkkkkkkkkkkk"
    owners = [{"owner_id": owner_id, "edge_kind": "parent_org",
               "valid_from": "2005-01-01", "valid_to": None, "rank": "normal"}]
    rec = _brand_node(org_kind="company", is_brand=False, owners=owners)
    item = serving_item(rec)
    assert item["GSI4PK"] == f"PARENT#L#{owner_id}"
    assert item["GSI4SK"] == f"brand#{rec['id']}"
    # No breadcrumb parentId: ownership is a horizontal corporate edge, not a
    # product-hierarchy parent (parentId is reserved for TRUE product→brand parents)
    assert "parentId" not in item


def test_ended_owner_edge_does_not_emit_gsi4():
    # A node whose ONLY owner edge has valid_to set (i.e. ownership ended) has no
    # CURRENT owner -> GSI4PK must NOT be emitted toward the former owner.
    owner_id = "formerownerddddddddddddddddddddd"
    owners = [{"owner_id": owner_id, "edge_kind": "parent_org",
               "valid_from": "2000-01-01", "valid_to": "2020-12-31", "rank": "normal"}]
    rec = _brand_node(owners=owners)
    item = serving_item(rec)
    # owners list still stored for the reader cascade (history is useful)
    assert item["owners"] == owners
    # but no active GSI4 reverse pointer (no current owner)
    assert "GSI4PK" not in item


def test_parent_id_takes_precedence_over_current_owner_in_gsi4():
    # A node that has BOTH a product parent_id AND an owner edge: parent_id wins
    # for GSI4 (product→brand hierarchy), the owner edge is irrelevant for GSI4.
    # This covers the "dual-role" node edge case (§Watch note).
    owner_id = "ownerofthisbranddddddddddddddddd"
    owners = [{"owner_id": owner_id, "edge_kind": "parent_org",
               "valid_from": None, "valid_to": None, "rank": "normal"}]
    rec = _product()
    rec["attrs"]["parent_id"] = "brandmondelezcccccccccccccccccccc"
    rec["attrs"]["owners"] = owners
    item = serving_item(rec)
    # parent_id wins: product appears under its brand, not under its brand's owner
    assert item["GSI4PK"] == "PARENT#L#brandmondelezcccccccccccccccccccc"
    assert item["parentId"] == "L#brandmondelezcccccccccccccccccccc"

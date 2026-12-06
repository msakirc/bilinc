"""Offline search-index build: local SQLite + FTS5, zero network/quota.

Replaces the remote, row-by-row Turso rebuild (which blew the write quota via FTS5
trigger amplification). Build the same searchable index OFFLINE from catalog JSONL
into a local file; serve it / seed Turso from it once. Same SQLite FTS5 engine, so
search quality is identical -- just no hosted write quota.
"""
import sqlite3
import catalog_common as cc
import search_index
from search_index import search_record, build_search_db


def _biz(source_id, name, **pub):
    return cc.make_record(entity_type=cc.ENTITY_BUSINESS, source="overture",
                          source_id=source_id, name=name, lat=41.0, lon=29.0,
                          keys={"gers": f"g{source_id}"}, public=pub)


def test_search_record_maps_fields_and_folds_turkish_name():
    rec = _biz("abc", "Şişli Köfteci", city_code="34",
               category="turkish_restaurant", district="Şişli")
    row = search_record(rec)
    assert row["name"] == "Şişli Köfteci"
    assert row["name_norm"] == "sisli kofteci"          # tr_fold + lowercase
    assert row["entity_type"] == "business"
    assert row["city_code"] == "34"
    # raw Overture category remapped to the valid taxonomy slug at build time
    assert row["category_slug"] == "restoran-lokanta"
    assert row["district"] == "Şişli"
    assert row["latitude"] == 41.0 and row["longitude"] == 29.0
    # fat schema matches the proxy contract: rich fields present but NULL for now
    assert row["rating"] is None and row["total_reviews"] is None
    assert row["photo_url"] is None
    assert row["search_priority"] == 1
    # id is the deterministic canonical id (so search agrees with the catalog)
    assert row["id"] == cc.mint_id("business", {"gers": "gabc"}, "overture", "abc")


def test_build_search_db_folded_fts_matches_without_diacritics(tmp_path):
    recs = [_biz("1", "Şişli Köfteci", city_code="34"),
            _biz("2", "Beşiktaş Pizza", city_code="34")]
    db = str(tmp_path / "search.db")
    n = build_search_db(recs, db)
    assert n == 2
    con = sqlite3.connect(db)
    try:
        # user types ascii "sisli" -> must match the diacritic "Şişli"
        rows = con.execute(
            "SELECT s.name FROM search_idx i JOIN listings_search s ON s.rowid = i.rowid "
            "WHERE search_idx MATCH ?", ("sisli*",)).fetchall()
    finally:
        con.close()
    assert [r[0] for r in rows] == ["Şişli Köfteci"]


def test_search_priority_one_for_a_categorised_business():
    rec = _biz("r", "Köfteci Mahir", category="turkish_restaurant")
    assert search_record(rec)["search_priority"] == 1


def test_search_priority_floors_noncommercial_poi():
    rec = _biz("m", "Merkez Camii", category="mosque")
    row = search_record(rec)
    assert row["search_priority"] == 0
    assert row["category_slug"] is None


def test_search_priority_floors_garbage_name():
    rec = _biz("g", "0532 111 22 33")          # phone-number name -> all-digit tokens
    assert search_record(rec)["search_priority"] == 0


def test_search_priority_keeps_bare_generic_business_name():
    # 'Eczane' is a GENERIC token, but name_is_meaningful must NOT subtract the stoplist,
    # so a bare pharmacy stays a real result.
    rec = _biz("e", "Eczane", category="pharmacy")
    assert search_record(rec)["search_priority"] == 1


def test_search_priority_one_for_non_business_entity():
    # products/brands are real search targets even with no consumer category slug
    rec = cc.make_record(entity_type=cc.ENTITY_PRODUCT, source="off", source_id="p1",
                         name="Ülfet Çikolata", keys={"gtin": "8690"}, public={})
    assert search_record(rec)["search_priority"] == 1


def test_pure_holding_is_floored_out_of_browse():
    rec = cc.make_record(entity_type="brand", name="Güç Holding", source="wikidata", source_id="q1")
    rec["attrs"] = {"org_kind": "holding", "is_brand": False}
    from search_index import search_priority
    assert search_priority(rec, rec.get("public") or {}) == 0


def test_dual_role_brand_stays_searchable_in_browse():
    rec = cc.make_record(entity_type="brand", name="Demirçe", source="wikidata", source_id="q2")
    rec["attrs"] = {"org_kind": "company", "is_brand": True}  # dual-role: real brand
    from search_index import search_priority
    assert search_priority(rec, rec.get("public") or {}) == 1

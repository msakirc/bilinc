#!/usr/bin/env python3
"""Bilinc -- offline search-index builder (local SQLite + FTS5).

Builds the full-text search index OFFLINE from catalog JSONL into a local SQLite
file. NO network, NO DynamoDB, NO Turso writes -> zero write quota. This replaces
the remote, row-by-row `migrate-to-turso.py` rebuild, whose FTS5 trigger
amplification (~3-5x per row) repeatedly blew Turso's free monthly write ceiling.

    data/catalog/*.jsonl (or data/raw/*.jsonl)  ->  search.db (SQLite + FTS5)

The file is the same SQLite FTS5 engine Turso runs, so search quality is identical.
Serve it read-only (ship in the search Lambda) or seed Turso from it once, then keep
it fresh with id-diff deltas -- never a remote full rebuild again.

Usage:
    python search_index.py                         # all data/catalog/*.jsonl -> data/search.db
    python search_index.py --input data/catalog/business.jsonl --output data/search.db
"""
import json
import sqlite3
import argparse
from pathlib import Path

import catalog_common as cc
import catalog_categories as cat

DATA_DIR = Path(__file__).parent / "data"

# Fat index: matches the live search-proxy SELECT contract EXACTLY so reindexing
# Turso is a non-breaking drop-in (no Lambda redeploy). rating/total_reviews are
# user content (live in Supabase, not the offline catalog) -> NULL here; photo_url
# NULL (OFF hotlinks 404, web Thumbnail has a placeholder).
# search_priority floors noise (non-consumer POIs / garbage names) once the proxy
# ORDER BY consumes it; INERT until that redeploy. See search_priority() docstring.
# See docs/handoff/2026-06-25-catalog-phase2-decisions-handoff.md.
SCHEMA = """
CREATE TABLE IF NOT EXISTS listings_search (
  id            TEXT PRIMARY KEY,
  name          TEXT,
  name_norm     TEXT,
  entity_type   TEXT,
  city_code     TEXT,
  category_slug TEXT,
  district      TEXT,
  rating        REAL,
  total_reviews INTEGER,
  latitude      REAL,
  longitude     REAL,
  photo_url     TEXT,
  search_priority INTEGER NOT NULL DEFAULT 1
);
CREATE VIRTUAL TABLE IF NOT EXISTS search_idx USING fts5(
  name_norm,
  content='listings_search',
  content_rowid='rowid'
);
"""

_INSERT = (
    "INSERT OR REPLACE INTO listings_search "
    "(id, name, name_norm, entity_type, city_code, category_slug, district, "
    "rating, total_reviews, latitude, longitude, photo_url, search_priority) "
    "VALUES (:id, :name, :name_norm, :entity_type, :city_code, :category_slug, :district, "
    ":rating, :total_reviews, :latitude, :longitude, :photo_url, :search_priority)"
)


def name_is_meaningful(name: str) -> bool:
    """A name carries at least one real token and isn't pure digits/punctuation. NO
    stoplist subtraction — a bare 'Eczane' (a GENERIC token) is still a real business."""
    toks = cc.name_tokens(name)
    return bool(toks) and not all(t.isdigit() for t in toks)


def search_priority(rec: dict, pub: dict) -> int:
    """A-priori search-result priority. Higher = surfaced higher; 0 = floored noise.

    Consumed by the search proxy as `ORDER BY search_priority DESC, rank` and
    `doNearby WHERE search_priority >= 1` — but ONLY after the bundled nearby+ranking
    Lambda redeploy (handoff §7.5). CURRENTLY INERT: the live proxy neither selects nor
    orders by this column, so changing it has ZERO live effect until that redeploy.

    Binary today (0/1). The column is INTEGER (not BOOLEAN) purely to reserve headroom:
    post-launch DATA-driven boosts (reviewed / verified-owner / popular) can emit 2, 3…
    with no schema or proxy change (the ORDER BY is already ordinal). Category precision
    is deliberately NOT used — as the primary sort key it would invert bm25 relevance.

    Named `search_priority`, not `search_visibility`: it DOWN-RANKS, it does not hide — a
    0 row is still returned/findable by name in doSearch (only doNearby gates it). And
    'priority' reads as an ordinal magnitude in both `ORDER BY … DESC` and `WHERE … >= 1`."""
    attrs = rec.get("attrs") or {}
    org_kind = attrs.get("org_kind")
    if org_kind in ("company", "holding") and not attrs.get("is_brand"):
        return 0  # pure corporate node: name-searchable, excluded from browse/nearby (§3c)
    if rec.get("entity_type") != cc.ENTITY_BUSINESS:
        return 1                                          # products/brands are real search targets
    if cat.is_noncommercial(pub.get("category")):
        return 0                                          # civic/natural/industrial/B2B — checked FIRST
    if not name_is_meaningful(rec.get("name", "")):
        return 0                                          # digit-only / empty / punctuation-only
    return 1


def _norm(name: str) -> str:
    """Turkish-folded, lowercased match key. Queries fold the same way, so an ascii
    'sisli' matches 'Şişli' (FTS5 unicode61 alone does not fold ı/İ correctly)."""
    return cc.tr_fold(name or "").lower()


def search_record(rec: dict) -> dict:
    """Map a catalog/raw JSONL record to a lean search row.

    id: the record's canonical id if it carries one (post-merge catalog jsonl), else
    the deterministic mint id from its strong key / source identity -- so the search
    index agrees with the catalog and with the live resolver.
    """
    pub = rec.get("public") or {}
    cid = (rec.get("id") or rec.get("canonical_id")
           or cc.mint_id(rec["entity_type"], rec.get("keys", {}),
                         rec["source"], rec["source_id"]))
    slug = cat.effective_category_slug(rec)   # remap raw category at build time
    return {
        "id": cid,
        "name": rec["name"],
        "name_norm": _norm(rec["name"]),
        "entity_type": rec["entity_type"],
        "city_code": pub.get("city_code"),
        "category_slug": slug,
        "district": cat.effective_district(rec),
        "rating": None,            # user content -> Supabase, not the offline catalog
        "total_reviews": None,
        "latitude": rec.get("lat"),
        "longitude": rec.get("lon"),
        "photo_url": None,         # OFF hotlinks 404; web Thumbnail falls back to placeholder
        "search_priority": search_priority(rec, pub),
    }


def build_search_db(records, db_path: str) -> int:
    """Build a fresh search.db from an iterable of records. Returns the row count.

    Streams records (never materialises the whole catalog), bulk-inserts the content
    table, then populates the external-content FTS index in ONE pass -- no per-row
    triggers, so no write amplification."""
    con = sqlite3.connect(db_path)
    try:
        con.executescript(SCHEMA)
        n = 0

        def rows():
            nonlocal n
            for r in records:
                n += 1
                yield search_record(r)

        con.executemany(_INSERT, rows())
        con.execute("INSERT INTO search_idx(rowid, name_norm) "
                    "SELECT rowid, name_norm FROM listings_search")
        con.commit()
        return n
    finally:
        con.close()


def _iter_jsonl(path: Path):
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line:
                yield json.loads(line)


def _iter_catalog():
    """Every canonical entity across data/catalog/*.jsonl (the deduped catalog)."""
    cat = DATA_DIR / "catalog"
    for p in sorted(cat.glob("*.jsonl")):
        yield from _iter_jsonl(p)


def main():
    ap = argparse.ArgumentParser(description="Build the offline SQLite/FTS5 search index")
    ap.add_argument("--input", help="JSONL file to index (default: all data/catalog/*.jsonl)")
    ap.add_argument("--output", default=str(DATA_DIR / "search.db"))
    args = ap.parse_args()

    out = Path(args.output)
    if out.exists():
        out.unlink()  # always build fresh (stale rowids would desync the FTS index)
    out.parent.mkdir(parents=True, exist_ok=True)

    records = _iter_jsonl(Path(args.input)) if args.input else _iter_catalog()
    n = build_search_db(records, str(out))
    print(f"Built {out} with {n} search rows")


if __name__ == "__main__":
    main()

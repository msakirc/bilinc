#!/usr/bin/env python3
"""
Bilinç -- backfill fact-backing listings into the NEW catalog (bilinc-catalog-v2).

WHY: the blue-green catalog cutover repointed the app at bilinc-catalog-v2, a
freshly-built catalog (Overture/FSQ/ownership) that does NOT contain the ministry
pipeline's own listings. Those listings live only in Supabase (+ the OLD DynamoDB):
  - ~396 `ministry:*` dedicated listings (flagged firms not in the catalog), and
  - ~97 `catalog` mirror rows (matched to OLD catalog ids that changed in v2).
All 926 ministry facts FK to these Supabase listing ids, and the app resolves a
fact's business page via DynamoDB GetItem L#<listing_id>. Post-cutover those ids
are absent from v2 -> every ministry fact's business page 404s (measured: 493/493
missing in v2).

A plain `ministry_facts.run` re-run does NOT fix this: resolve() short-circuits on
the existing Supabase row (source_id match / id match) and fact_sources dedup
blocks re-pointing -- so existing facts keep their ids and no v2 serving item is
written. This backfill writes the serving items directly, reusing the SAME writers
the pipeline uses (stores.write_dynamo_listing / write_turso_listing), so shape is
identical to a fresh ministry create. Additive + idempotent: no Supabase mutation,
no re-scrape, no fact changes. Every fact's business page resolves in v2 after.

Usage:
    python backfill_fact_listings.py                 # dry run: counts + sample, NO writes
    python backfill_fact_listings.py --write         # write serving items to v2 + Turso
    python backfill_fact_listings.py --verify        # re-check how many resolve in v2
"""
import os
import sys
import argparse
from pathlib import Path

from dotenv import load_dotenv

load_dotenv(Path(__file__).parent / ".env")
# Target the NEW catalog for every DynamoDB write in this process.
os.environ["DYNAMODB_TABLE"] = os.environ.get("BACKFILL_TABLE", "bilinc-catalog-v2")

if sys.platform == "win32":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

from ministry_facts.core import stores            # noqa: E402
from ministry_facts.core.slugify import listing_slug  # noqa: E402

TABLE = os.environ["DYNAMODB_TABLE"]


def distinct_fact_listing_ids(sb) -> list[str]:
    ids, page, size = set(), 0, 1000
    while True:
        rows = (sb.table("facts").select("listing_id")
                .not_.is_("listing_id", "null")
                .range(page * size, page * size + size - 1).execute().data)
        if not rows:
            break
        ids.update(r["listing_id"] for r in rows if r.get("listing_id"))
        if len(rows) < size:
            break
        page += 1
    return sorted(ids)


def fetch_listings(sb, ids: list[str]) -> dict:
    out = {}
    for i in range(0, len(ids), 100):
        chunk = ids[i:i + 100]
        rows = (sb.table("listings")
                .select("id,name,slug,entity_type,city_code,status,source,source_id")
                .in_("id", chunk).execute().data)
        for r in rows:
            out[r["id"]] = r
    return out


def fetch_primary_category_slugs(sb, ids: list[str]) -> dict:
    """listing_id -> primary category slug (or None)."""
    slug_by_lid = {}
    cat_ids = {}
    for i in range(0, len(ids), 100):
        chunk = ids[i:i + 100]
        rows = (sb.table("listing_categories")
                .select("listing_id,category_id,is_primary")
                .in_("listing_id", chunk).eq("is_primary", True).execute().data)
        for r in rows:
            cat_ids[r["category_id"]] = None
            slug_by_lid.setdefault(r["listing_id"], r["category_id"])
    # resolve category_id -> slug
    cids = list(cat_ids.keys())
    id2slug = {}
    for i in range(0, len(cids), 100):
        chunk = cids[i:i + 100]
        rows = sb.table("categories").select("id,slug").in_("id", chunk).execute().data
        for r in rows:
            id2slug[r["id"]] = r["slug"]
    return {lid: id2slug.get(cid) for lid, cid in slug_by_lid.items()}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--write", action="store_true")
    ap.add_argument("--verify", action="store_true")
    args = ap.parse_args()

    sb = stores.get_supabase()
    ids = distinct_fact_listing_ids(sb)
    print(f"distinct fact listing_ids: {len(ids)} | target table: {TABLE}")

    if args.verify:
        tbl = stores.get_dynamo_table()
        # A fact-listing resolves if a serving item exists under EITHER id form:
        # ministry/backfill rows are keyed L#<hyphenated-uuid>; real catalog entities
        # (re-match targets) are keyed L#<hex32> (uuid5().hex, no hyphens). Postgres
        # normalises both to the same uuid, so listing_id alone is ambiguous — check both.
        def resolves(i):
            for form in (i, i.replace("-", "")):
                if tbl.get_item(Key={"PK": f"L#{form}", "SK": "META"}).get("Item"):
                    return True
            return False
        found = sum(1 for i in ids if resolves(i))
        print(f"resolve in {TABLE}: FOUND {found} / MISSING {len(ids) - found}")
        return

    listings = fetch_listings(sb, ids)
    cats = fetch_primary_category_slugs(sb, ids)
    missing_rows = [i for i in ids if i not in listings]
    by_src = {}
    for i, l in listings.items():
        by_src[(l.get("source") or "none").split(":")[0]] = \
            by_src.get((l.get("source") or "none").split(":")[0], 0) + 1
    print(f"listings fetched: {len(listings)} | by source: {by_src}")
    if missing_rows:
        print(f"WARN: {len(missing_rows)} fact listing_ids have no Supabase row "
              f"(orphan facts) — skipped: {missing_rows[:5]}...")

    if not args.write:
        sample = next(iter(listings.values()))
        print("DRY RUN — would write serving item + Turso row for each listing.")
        print("sample listing:", {k: sample.get(k) for k in
              ("id", "name", "entity_type", "city_code", "source")},
              "| cat:", cats.get(sample["id"]))
        print("re-run with --write to backfill v2")
        return

    tbl = stores.get_dynamo_table()
    ok = ddb_err = turso_err = 0
    for n, (lid, l) in enumerate(listings.items(), 1):
        listing = {
            "id": lid,
            "name": l.get("name") or "?",
            "slug": l.get("slug") or listing_slug(l.get("name") or "x", lid),
            "entity_type": l.get("entity_type") or "business",
            "status": l.get("status") or "active",
            "city_code": l.get("city_code"),
        }
        cat_slug = cats.get(lid)
        try:
            stores.write_dynamo_listing(tbl, listing, cat_slug)
        except Exception as e:
            ddb_err += 1
            print(f"  DDB write failed {lid}: {str(e)[:150]}")
            continue
        try:
            stores.write_turso_listing(listing, cat_slug)
        except Exception as e:
            turso_err += 1
            print(f"  Turso write failed {lid}: {str(e)[:120]}")
        ok += 1
        if n % 100 == 0:
            print(f"  {n}/{len(listings)} written")
    print(f"DONE. serving items written: {ok} | ddb_err: {ddb_err} | turso_err: {turso_err}")

    # verify
    found = sum(1 for i in ids
                if tbl.get_item(Key={"PK": f"L#{i}", "SK": "META"}).get("Item"))
    print(f"post-backfill resolve in {TABLE}: FOUND {found} / {len(ids)}")


if __name__ == "__main__":
    main()

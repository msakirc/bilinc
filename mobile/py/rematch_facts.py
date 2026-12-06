#!/usr/bin/env python3
"""
Bilinç -- STRONG-ONLY re-match of existing ministry facts to the v2 catalog.

After the blue-green cutover, the 926 ministry facts sit on listings that were
matched against the OLD catalog (or are ministry-invented "dedicated" firm rows).
v2's catalog is much larger (FSQ), so some flagged firms now EXIST as real v2
businesses. Re-pointing a fact onto the real v2 entity is better UX — BUT a wrong
attach drops a libel-grade tağşiş fact onto an innocent business, so we ONLY act on
STRONG evidence:

  - gtin tier: entry barcode -> XKEY#product#gtin (exact SKU). [rare: ~7 facts]
  - exact-name tier: normalize_name(listing.name) == normalize_name(candidate.name)
    AND city_code agrees (the matcher's own province tie-breaker).

Fuzzy name matches are NEVER auto-applied (the pipeline marks them needs_review for
exactly this reason). `--quantify` (default) writes nothing — it reports how many
facts have a safe re-point target. `--write` applies only the SAFE, UNAMBIGUOUS ones.

Each listing.name already equals the source entry's `marka or firma` (resolver builds
it that way), so we match on it directly — no need to reconstruct entries from raw.

Usage:
    python rematch_facts.py                 # quantify (dry): counts by class + source
    python rematch_facts.py --write         # apply SAFE re-points only (not built until quantified)
"""
import os
import sys
import argparse
from collections import Counter, defaultdict
from pathlib import Path

from dotenv import load_dotenv

load_dotenv(Path(__file__).parent / ".env")
os.environ.setdefault("DYNAMODB_TABLE", "bilinc-catalog-v2")

if sys.platform == "win32":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

from ministry_facts.core import stores                       # noqa: E402
from ministry_facts.core.models import normalize_name        # noqa: E402


def distinct_fact_listings(sb):
    """listing_id -> {fact_count}."""
    counts = Counter()
    pg = 0
    while True:
        rows = (sb.table("facts").select("listing_id")
                .not_.is_("listing_id", "null")
                .range(pg * 1000, pg * 1000 + 999).execute().data)
        if not rows:
            break
        counts.update(r["listing_id"] for r in rows if r.get("listing_id"))
        if len(rows) < 1000:
            break
        pg += 1
    return counts


def fetch_listings(sb, ids):
    out = {}
    for i in range(0, len(ids), 100):
        rows = (sb.table("listings")
                .select("id,name,city_code,source,entity_type")
                .in_("id", ids[i:i + 100]).execute().data)
        for r in rows:
            out[r["id"]] = r
    return out


def classify(listing, candidates):
    """Return (verdict, target_candidate|None). verdict in
    SAFE | AMBIGUOUS_CITY | AMBIGUOUS_MULTI | NO_MATCH | ALREADY."""
    target = normalize_name(listing.get("name") or "")
    if not target:
        return "NO_MATCH", None
    exact = [c for c in candidates if normalize_name(c.get("name") or "") == target]
    if not exact:
        return "NO_MATCH", None
    # Already correct: current listing id is itself an exact v2 candidate.
    if any(c["id"] == listing["id"] for c in exact):
        return "ALREADY", None
    lc = listing.get("city_code")
    city_ok = [c for c in exact if lc and c.get("city_code") == lc]
    ids = {c["id"] for c in (city_ok or exact)}
    if len(ids) > 1:
        return "AMBIGUOUS_MULTI", None      # >1 distinct exact entity -> unsafe
    if city_ok:
        return "SAFE", city_ok[0]           # exact name + city agreement
    return "AMBIGUOUS_CITY", (exact[0] if exact else None)   # exact name, city missing/mismatch


def apply_safe_repoint(sb, old_id, cand, fcount):
    """Re-point every fact on old_id onto the real v2 entity `cand`, mirroring the
    v2 entity into Supabase first (fact.listing_id FKs there). Then, if old_id is
    left with 0 facts AND 0 reviews, delete the now-orphan duplicate (Supabase row +
    v2 serving item + Turso search row). Returns (repointed, deleted_old:bool)."""
    from ministry_facts.core.slugify import listing_slug
    new_id = cand["id"]
    name = (cand.get("name") or "?")[:255]
    # 1) mirror the v2 entity into Supabase (idempotent on id)
    sb.table("listings").upsert({
        "id": new_id, "name": name, "slug": listing_slug(name, new_id),
        "entity_type": "business", "status": "active", "source": "catalog",
        "city_code": cand.get("city_code"),
    }, on_conflict="id").execute()
    # 2) re-point facts
    sb.table("facts").update({"listing_id": new_id}).eq("listing_id", old_id).execute()
    # 3) guarded cleanup of the orphaned old listing
    remaining = (sb.table("facts").select("id", count="exact")
                 .eq("listing_id", old_id).execute().count or 0)
    reviews = (sb.table("reviews").select("id", count="exact")
               .eq("listing_id", old_id).execute().count or 0)
    deleted = False
    if remaining == 0 and reviews == 0:
        # clear child rows that FK to the listing (resolver adds a category on create)
        sb.table("listing_categories").delete().eq("listing_id", old_id).execute()
        sb.table("listings").delete().eq("id", old_id).execute()
        try:
            stores.get_dynamo_table().delete_item(
                Key={"PK": f"L#{old_id}", "SK": "META"})
        except Exception as e:
            print(f"    ddb delete {old_id} failed: {str(e)[:120]}")
        try:
            stores.turso_execute([{"sql": "DELETE FROM listings_search WHERE id = ?",
                                   "args": [old_id]}])
        except Exception as e:
            print(f"    turso delete {old_id} failed: {str(e)[:120]}")
        deleted = True
    return fcount, deleted


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--write", action="store_true")
    ap.add_argument("--limit", type=int, help="cap listings scanned (debug)")
    args = ap.parse_args()

    sb = stores.get_supabase()
    fcounts = distinct_fact_listings(sb)
    ids = list(fcounts.keys())
    if args.limit:
        ids = ids[:args.limit]
    listings = fetch_listings(sb, ids)
    print(f"fact-listings: {len(ids)} | facts: {sum(fcounts.values())}")

    by_verdict = Counter()               # listings
    facts_by_verdict = Counter()         # weighted by fact_count
    by_src_safe = Counter()
    examples = defaultdict(list)
    safe = []                            # (lid, candidate, fcount)
    for lid in ids:
        l = listings.get(lid)
        if not l:
            by_verdict["NO_ROW"] += 1
            continue
        cands = stores.turso_search_candidates(l.get("name") or "", limit=25)
        verdict, cand = classify(l, cands)
        by_verdict[verdict] += 1
        facts_by_verdict[verdict] += fcounts[lid]
        src = (l.get("source") or "none").split(":")[0]
        if verdict == "SAFE":
            by_src_safe[src] += 1
            safe.append((lid, cand, fcounts[lid]))
            if len(examples["SAFE"]) < 12:
                examples["SAFE"].append(
                    f"{l.get('name')!r} [{src}, city {l.get('city_code')}] -> "
                    f"{cand.get('name')!r} ({cand.get('entity_type')}, {cand['id'][:8]})")
        elif verdict in ("AMBIGUOUS_MULTI", "AMBIGUOUS_CITY") and len(examples[verdict]) < 4:
            examples[verdict].append(f"{l.get('name')!r} [{src}, city {l.get('city_code')}]")

    print("\n=== verdict by LISTING ===")
    for v, n in by_verdict.most_common():
        print(f"  {v:16} {n:4}   (facts: {facts_by_verdict[v]})")
    print("\n=== SAFE re-points by source ===", dict(by_src_safe))
    for v in ("SAFE", "AMBIGUOUS_CITY", "AMBIGUOUS_MULTI"):
        if examples[v]:
            print(f"\n--- {v} examples ---")
            for e in examples[v]:
                print("  ", e)

    if args.write:
        print(f"\n=== APPLYING {len(safe)} SAFE re-points ===")
        moved = orphans_deleted = 0
        for lid, cand, fc in safe:
            r, deleted = apply_safe_repoint(sb, lid, cand, fc)
            moved += r
            orphans_deleted += 1 if deleted else 0
            print(f"  {lid[:8]} -> {cand['id'][:8]} ({r} facts){' +orphan-deleted' if deleted else ''}")
        print(f"DONE. facts re-pointed: {moved} | orphan listings deleted: {orphans_deleted}")
    else:
        print(f"\n[dry] {sum(fc for _,_,fc in safe)} facts across {len(safe)} listings would "
              f"re-point. Re-run with --write to apply.")


if __name__ == "__main__":
    main()

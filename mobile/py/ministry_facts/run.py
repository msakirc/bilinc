"""Ministry facts pipeline CLI.

Usage:
  python -m ministry_facts.run --source all                 # dry-run all
  python -m ministry_facts.run --source tarim --write
  python -m ministry_facts.run --source gubis --write --since 2026-01-01
"""
import os
import sys
import argparse
import logging
from datetime import datetime, timezone
from pathlib import Path
from collections import Counter

from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parents[1] / ".env")

if sys.platform == "win32":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s",
                    datefmt="%H:%M:%S")
logger = logging.getLogger("ministry.run")

from ministry_facts.core import stores, snapshot, state
from ministry_facts.core.resolver import Resolver
from ministry_facts.core.matcher import CatalogMatcher
from ministry_facts.core.injector import Injector
from ministry_facts.sources.tarim import TarimSource
from ministry_facts.sources.titck import TitckSource
from ministry_facts.sources.gubis import GubisSource
from ministry_facts.sources.eu_safety_gate import EuSafetyGateSource

SOURCES = {"tarim": TarimSource, "titck": TitckSource,
           "gubis": GubisSource, "eu": EuSafetyGateSource}
SYSTEM_USER = os.environ.get("SYSTEM_USER_ID", "00000000-0000-0000-0000-000000000001")
# Recreate the Supabase client every N processed entries — its httpx HTTP/2
# connection is dropped by Cloudflare near ~20k streams on long backfills.
_SB_RECYCLE_EVERY = 5000


def _build_source(key: str, use_watermark: bool):
    """GÜBİS resumes its rid sweep from the stored watermark (skips the ~thousands
    of already-seen detail pages); other sources are stateless constructors."""
    if key == "gubis" and use_watermark:
        start = int(state.get("gubis:rid", default=0) or 0) + 1
        return GubisSource(start_rid=start)
    return SOURCES[key]()


def run_source(key: str, write: bool, since: str | None, use_watermark: bool = True):
    src = _build_source(key, use_watermark)
    logger.info(f"=== {key} (write={write}) ===")
    # Incremental: an unset --since falls back to the per-source watermark so a
    # daily run fetches only the delta. Explicit --since (or --full) overrides.
    effective_since = since
    if use_watermark and effective_since is None:
        effective_since = state.get(f"{key}:since")
    if effective_since:
        logger.info(f"{key} since={effective_since}")

    sb = stores.get_supabase()  # needed for dedup reads even in dry-run
    dynamo = stores.get_dynamo_table() if write else None
    # gtin lookups need a read table in dry-run too (matcher runs before the write
    # gate); reuse the write table when present, else build a read-only one.
    read_table = dynamo or stores.get_dynamo_table()
    matcher = CatalogMatcher(
        stores.turso_search_candidates,
        fetch_gtin=lambda g: stores.catalog_gtin_id(g, table=read_table),
    )
    resolver = Resolver(supabase=sb, dynamo_table=dynamo, write=write, matcher=matcher)
    stats = Counter()
    raw_dump = []
    max_seen = effective_since
    max_rid = 0
    for i, entry in enumerate(src.fetch(since=effective_since)):
        # supabase-py's httpx HTTP/2 connection is closed by Cloudflare after
        # ~20k streams; on a long backfill that aborts the run mid-source. Recycle
        # the client periodically so no single connection approaches that cap.
        # (resolver holds the ref; the per-entry Injector reads this `sb`.)
        if i and i % _SB_RECYCLE_EVERY == 0:
            sb = stores.get_supabase()
            resolver.sb = sb
        stats["fetched"] += 1
        raw_dump.append(entry.raw)
        if entry.announced_at and (max_seen is None or entry.announced_at[:10] > max_seen):
            max_seen = entry.announced_at[:10]
        if key == "gubis":
            try:
                max_rid = max(max_rid, int(entry.raw.get("rid") or 0))
            except (TypeError, ValueError):
                pass
        listing_id = resolver.resolve(entry)
        stats[f"resolve_{resolver.last_outcome}"] += 1
        if listing_id is None:
            continue
        # Weak (fuzzy) entity matches land as needs_review without a truth
        # guarantee — a wrong attach must never become a verified/libel-grade fact.
        weak = resolver.last_strength == "weak"
        stats[("weak" if weak else "strong") + "_match"] += 1
        name = (entry.marka or entry.firma)[:255]
        inj = Injector(supabase=sb, system_user_id=SYSTEM_USER, write=write,
                       listing_name=name, listing_slug_val=None,
                       verification_status="needs_review" if weak else "verified",
                       truth_guarantee=not weak)
        result = inj.inject(entry, listing_id)
        stats[result] += 1
    # Zero-fetch guard: a source that yielded nothing at all is almost always
    # source/HTML drift (or an outage), not a genuinely empty list. Surface it
    # loudly so a broken scraper is never mistaken for "no new facts".
    if stats["fetched"] == 0:
        logger.error(
            f"SUSPICIOUS: {key} fetched 0 rows — possible source/HTML drift, "
            f"NOT uploading from this source"
        )
    date_str = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    if raw_dump:
        snapshot.save(key, date_str, raw_dump)
    # Advance the watermark only after a successful write run, so a dry-run never
    # makes the next real run skip un-injected entries.
    if write and use_watermark:
        if max_seen:
            state.set_(f"{key}:since", max_seen)
        if key == "gubis" and max_rid:
            state.set_("gubis:rid", max_rid)
    logger.info(f"{key} done: {dict(stats)}")
    return stats


def main():
    ap = argparse.ArgumentParser(description="Bilinç ministry facts pipeline")
    ap.add_argument("--source", default="all", choices=["all", *SOURCES.keys()])
    ap.add_argument("--write", action="store_true")
    ap.add_argument("--since", default=None, help="YYYY-MM-DD (overrides watermark)")
    ap.add_argument("--full", action="store_true",
                    help="ignore + do not advance the per-source watermark")
    args = ap.parse_args()

    keys = list(SOURCES.keys()) if args.source == "all" else [args.source]
    total = Counter()
    for k in keys:
        try:
            total.update(run_source(k, args.write, args.since, use_watermark=not args.full))
        except Exception as e:
            logger.error(f"{k} aborted: {e}")
    logger.info(f"TOTAL: {dict(total)}")
    if not args.write:
        logger.info("Dry run. Re-run with --write to create listings + inject facts.")


if __name__ == "__main__":
    main()

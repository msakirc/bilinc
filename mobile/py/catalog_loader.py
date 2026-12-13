#!/usr/bin/env python3
"""Bilinc -- load the deduped local catalog into a Store (DynamoDB in prod).

    data/catalog/*.jsonl  ->  Store (put_key strong-key index + put_entity)

The local catalog is ALREADY deduped (merge-catalog.py) with deterministic ids, so this
loader writes entities AS-IS. It does NOT run resolve()/dedup -- that would re-merge or
re-id an already-canonical catalog. It registers each entity's strong keys and writes the
entity, converting the catalog's `sources` LIST into the store's `sources` DICT. Idempotent
(put_key is a conditional claim; put_entity unions).

This module is import-safe and CLI-runnable, but writing to live DynamoDB is a deliberate
go-live step (provisioned throughput / on-demand cost) -- run it explicitly, not by default.

Usage:
    python catalog_loader.py --dry-run          # count what would load, write nothing
    python catalog_loader.py --write            # write to DynamoDB (CATALOG_TABLE)
    python catalog_loader.py --write --table bilinc-catalog-test --limit 500
                                                # small batch -> a TEST table (validation)
"""
import json
import argparse
from itertools import islice
from pathlib import Path

import catalog_common as cc

DATA_DIR = Path(__file__).parent / "data"


def _to_entity(rec: dict) -> dict:
    """Canonical catalog record -> Store entity shape (sources list -> dict)."""
    sources = {}
    for s in (rec.get("sources") or []):
        sources[f"{s['source']}#{s['source_id']}"] = {
            "source": s["source"], "source_id": s["source_id"]}
    return {
        "entity_type": rec["entity_type"],
        "name": rec["name"],
        "keys": dict(rec.get("keys") or {}),
        "lat": rec.get("lat"), "lon": rec.get("lon"),
        "public": rec.get("public") or {},
        "private": rec.get("private") or {},
        "attrs": rec.get("attrs") or {},
        "aliases": list(rec.get("aliases") or []),
        "links": [],
        "sources": sources,
        "fuzzy_pending": False,
    }


def load_catalog(records, store) -> int:
    """Write canonical `records` into `store`. Returns the count written.

    Each entity is keyed by its own deterministic `id`; strong keys are registered in
    the index pointing at that id. Re-running is a no-op (same ids, conditional key puts,
    union upsert)."""
    n = 0
    for r in records:
        cid = r["id"]
        et = r["entity_type"]
        # IDENTITY keys only -> a business never registers an XKEY on a brand-level
        # wikidata (would make every same-brand branch resolve to one id).
        for kname, kval in cc.identity_keys(et, r.get("keys") or {}).items():
            if kname in cc.STRONG_KEYS and kval:
                store.put_key(et, kname, str(kval), cid)
        store.put_entity(cid, _to_entity(r))
        n += 1
    return n


def _iter_catalog(types=None):
    """Yield canonical records from data/catalog/<type>.jsonl. `types` (a set of
    entity_type stems, e.g. {'product','brand','work'}) restricts which files are
    read — skipping business.jsonl (3.4GB) when only the small verticals are wanted
    (e.g. loading just the gtin/identity index the ministry matcher needs)."""
    cat = DATA_DIR / "catalog"
    for p in sorted(cat.glob("*.jsonl")):
        if types is not None and p.stem not in types:
            continue
        with open(p, encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if line:
                    yield json.loads(line)


def main():
    ap = argparse.ArgumentParser(description="Load data/catalog into the catalog Store")
    ap.add_argument("--write", action="store_true", help="write to DynamoDB (default: dry-run)")
    ap.add_argument("--table", help="override target table (default: $CATALOG_TABLE or bilinc-catalog). "
                                    "Point at a TEST table for a validation load.")
    ap.add_argument("--limit", type=int, help="load only the first N entities (small-batch test load)")
    ap.add_argument("--entity-types", help="comma list of entity types to load (e.g. "
                    "'product,brand,work') — restricts which <type>.jsonl files are read; "
                    "default: all. Use to load just the gtin/identity index the matcher needs.")
    args = ap.parse_args()
    types = {t.strip() for t in args.entity_types.split(",")} if args.entity_types else None
    # `is not None` so an explicit --limit 0 loads zero (falsy `if args.limit` -> loads ALL).
    src = _iter_catalog(types)
    recs = islice(src, args.limit) if args.limit is not None else src
    if not args.write:
        n = sum(1 for _ in recs)
        cap = f" (capped at {args.limit})" if args.limit is not None else ""
        print(f"[DRY RUN] {n} canonical entities{cap} would load. Re-run with --write to load DynamoDB.")
        return
    from catalog_store import DynamoStore
    store = DynamoStore(table_name=args.table) if args.table else DynamoStore()
    n = load_catalog(recs, store)
    print(f"Loaded {n} canonical entities into DynamoDB.")


if __name__ == "__main__":
    main()

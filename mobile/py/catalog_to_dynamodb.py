#!/usr/bin/env python3
"""Bilinc -- load the SERVING projection of the local catalog into DynamoDB.

    data/catalog/*.jsonl  --(catalog_serving.serving_item)-->  L#/GSI items  -->  bilinc-catalog

This is the local-catalog replacement for migrate-to-dynamodb.py (which read from Supabase).
It writes the `L#<id>` / `META` serving items the mobile reader (src/services/dynamodb.ts)
queries -- distinct PK prefix from the identity items (`ENTITY#`) catalog_loader.py writes,
so both coexist in the one table. Run catalog_loader.py for the resolver/identity store and
THIS for what the app reads; they are independent loads of the same canonical catalog.

Writing is a deliberate go-live step (on-demand write cost). Default is a dry run.

Usage:
    python catalog_to_dynamodb.py                 # dry run: count + preview one item
    python catalog_to_dynamodb.py --write         # write serving items to DYNAMODB_TABLE
    python catalog_to_dynamodb.py --write --table bilinc-catalog-test --limit 500
                                                  # small batch -> a TEST table (validation)
"""
import os
import json
import argparse
from decimal import Decimal
from itertools import islice
from pathlib import Path

from catalog_serving import serving_item

DATA_DIR = Path(__file__).parent / "data"
BATCH_SIZE = 25  # DynamoDB BatchWriteItem max


def _to_dynamo(value):
    """Deep-convert floats to Decimal (DynamoDB rejects float). Ints/str/bool pass through."""
    if isinstance(value, float):
        return Decimal(str(value))
    if isinstance(value, dict):
        return {k: _to_dynamo(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_to_dynamo(v) for v in value]
    return value


def _iter_catalog():
    cat = DATA_DIR / "catalog"
    for p in sorted(cat.glob("*.jsonl")):
        with open(p, encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if line:
                    yield json.loads(line)


def main():
    ap = argparse.ArgumentParser(description="Load catalog serving items into DynamoDB")
    ap.add_argument("--write", action="store_true", help="write to DynamoDB (default: dry run)")
    ap.add_argument("--table", help="override target table (default: $DYNAMODB_TABLE or bilinc-catalog). "
                                    "Point at a TEST table for a validation load.")
    ap.add_argument("--limit", type=int, help="load only the first N serving items (small-batch test load)")
    args = ap.parse_args()

    table_name = args.table or os.environ.get("DYNAMODB_TABLE", "bilinc-catalog-v2")
    # islice(None) would raise; only wrap when a limit is set. `is not None` so an
    # explicit --limit 0 loads zero (a falsy `if args.limit` would load EVERYTHING).
    recs = islice(_iter_catalog(), args.limit) if args.limit is not None else _iter_catalog()

    if not args.write:
        n = 0
        first = None
        for rec in recs:
            if first is None:
                first = serving_item(rec)
            n += 1
        cap = f" (capped at {args.limit})" if args.limit is not None else ""
        print(f"[DRY RUN] {n} serving items{cap} would load into '{table_name}'.")
        if first is not None:
            print("Sample item:")
            print(json.dumps(first, ensure_ascii=False, indent=2)[:1200])
        print("Re-run with --write to load DynamoDB.")
        return

    import boto3
    region = os.environ.get("AWS_REGION", "eu-central-1")
    table = boto3.resource("dynamodb", region_name=region).Table(table_name)

    written = 0
    with table.batch_writer(overwrite_by_pkeys=["PK", "SK"]) as batch:
        for rec in recs:
            batch.put_item(Item=_to_dynamo(serving_item(rec)))
            written += 1
            if written % 1000 == 0:
                print(f"  wrote {written} serving items...")
    print(f"Loaded {written} serving items into '{table_name}'.")


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""
Bilinc -- catalog GTIN strong-key index backfill / reconcile.

The catalog lives in DynamoDB (identity authority). Each PRODUCT entity carries
its barcode at ``keys.gtin``. Lookups by barcode go through a "strong key" index
row keyed ``XKEY#product#gtin#<value>`` -> canonical listing id, read by
``ministry_facts.core.stores.catalog_gtin_id`` and written by
``catalog_store.DynamoStore.put_key``.

Over time an index row can be MISSING (an entity got a gtin without minting its
key) or WRONG (points at a stale id). This tool reconciles the index: it walks
every product item, cleans the barcode through catalog_common's gtin rule, and
asserts the ``XKEY#product#gtin#<v>`` row points at the entity's canonical id --
idempotently, via ``put_key``.

Default mode is DRY-RUN: it reports how many rows it *would* write and writes
nothing. ``--write`` actually calls ``put_key``.

Offline contract: ``backfill()`` takes an iterable of product items and a
DynamoStore, so tests drive it with the catalog suite's FakeTable twin (no AWS,
no network). The live boto3 scan lives only behind ``if __name__ == "__main__"``
and is never reached from tests.

    python catalog_gtin_backfill.py            # dry run, report only
    python catalog_gtin_backfill.py --write    # assert the index rows
"""
from __future__ import annotations

import argparse
from typing import Iterable

import catalog_common

ENTITY_PRODUCT = catalog_common.ENTITY_PRODUCT  # "product"


def _item_canonical_id(item: dict) -> str | None:
    """The entity's canonical id. Catalog entity rows are keyed PK=ENTITY#<cid>;
    the cid is what the strong-key index must resolve to. A ``_cid`` shortcut is
    honoured for tests/synthetic items."""
    if item.get("_cid"):
        return str(item["_cid"])
    pk = item.get("PK")
    if isinstance(pk, str) and pk.startswith("ENTITY#"):
        return pk.split("ENTITY#", 1)[1]
    # Fall back to any explicit canonical id the caller attached.
    cid = item.get("canonical_id") or item.get("id")
    return str(cid) if cid else None


def _raw_gtin(item: dict):
    """Pull the raw barcode off a product item. Lives under keys.gtin in the
    catalog entity shape; tolerate a top-level gtin/barcode as a fallback."""
    keys = item.get("keys") or {}
    return keys.get("gtin") or item.get("gtin") or item.get("barcode")


def backfill(products: Iterable[dict], store, write: bool = False) -> dict:
    """Reconcile the gtin strong-key index over ``products``.

    products : iterable of catalog items (dicts). Non-product items are scanned
               but skipped. Product items carry their barcode at ``keys.gtin``.
    store    : a catalog_store.DynamoStore (real or FakeTable-backed twin). Reads
               the index via get_keys; writes (only when ``write``) via put_key.
    write    : False (default) = DRY-RUN, count what would change, write nothing.
               True = assert each missing/wrong row with put_key (idempotent).

    Returns counts::

        {scanned, products, indexed, skipped_invalid, already_ok}

    scanned         items seen total (any entity_type)
    products        items with entity_type == "product"
    indexed         product index rows written (or, in dry-run, that WOULD be)
    skipped_invalid products whose barcode failed catalog_common's gtin rule
    already_ok      products whose index row already points at the canonical id
    """
    stats = {"scanned": 0, "products": 0, "indexed": 0,
             "skipped_invalid": 0, "already_ok": 0}

    for item in products:
        stats["scanned"] += 1
        if item.get("entity_type") != ENTITY_PRODUCT:
            continue
        stats["products"] += 1

        gtin = catalog_common._clean_key_value("gtin", _raw_gtin(item))
        if gtin is None:
            stats["skipped_invalid"] += 1
            continue

        cid = _item_canonical_id(item)
        if not cid:
            # No canonical id to point the index at -- can't reconcile this row.
            stats["skipped_invalid"] += 1
            continue

        triple = (ENTITY_PRODUCT, "gtin", gtin)
        current = store.get_keys([triple]).get(triple)
        if current == cid:
            stats["already_ok"] += 1
            continue

        # Missing or wrong -> needs (re)assertion.
        stats["indexed"] += 1
        if write:
            if current is None:
                # Fresh claim. put_key is conditional (writes only if absent),
                # which is exactly right here and idempotent under concurrency.
                store.put_key(ENTITY_PRODUCT, "gtin", gtin, cid)
            else:
                # The key is claimed by a DIFFERENT id. put_key won't overwrite
                # (conditional on attribute_not_exists), so repoint via merge
                # (survivor=cid): merge moves the index row to cid and tombstones
                # the stale loser. Idempotent.
                store.merge(cid, current)

    return stats


# ---------------------------------------------------------------------------
# Live entry point. NOT exercised by tests -- builds a real boto3 table and
# scans DynamoDB. There is a hard rule against cloud writes/spend in CI: keep
# every boto3/scan call below this line.
# ---------------------------------------------------------------------------

def _scan_products(table):
    """Yield every PRODUCT entity item from the live DynamoDB table.

    Catalog entity rows are PK=ENTITY#<cid>, SK=META, entity_type=product.
    Paginate the scan (a single scan silently caps at 1 MB)."""
    from boto3.dynamodb.conditions import Attr
    start = None
    while True:
        kw = {"FilterExpression": Attr("entity_type").eq(ENTITY_PRODUCT)
              & Attr("SK").eq("META")}
        if start:
            kw["ExclusiveStartKey"] = start
        resp = table.scan(**kw)
        for item in resp.get("Items", []):
            yield item
        start = resp.get("LastEvaluatedKey")
        if not start:
            break


def main(argv=None):
    parser = argparse.ArgumentParser(
        description="Reconcile the catalog gtin strong-key index in DynamoDB.")
    parser.add_argument(
        "--write", action="store_true",
        help="Actually assert index rows (default: dry run, report only).")
    args = parser.parse_args(argv)

    # Build the real table EXACTLY as ministry_facts.core.stores.get_dynamo_table.
    from ministry_facts.core import stores
    from catalog_store import DynamoStore

    table = stores.get_dynamo_table()
    store = DynamoStore(table=table)

    stats = backfill(_scan_products(table), store, write=args.write)

    mode = "WRITE" if args.write else "DRY-RUN"
    print(f"[{mode}] gtin index reconcile: "
          f"scanned={stats['scanned']} products={stats['products']} "
          f"indexed={stats['indexed']} already_ok={stats['already_ok']} "
          f"skipped_invalid={stats['skipped_invalid']}")
    if not args.write and stats["indexed"]:
        print(f"  Run with --write to assert {stats['indexed']} index row(s).")
    return stats


if __name__ == "__main__":
    main()

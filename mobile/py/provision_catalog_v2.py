#!/usr/bin/env python3
"""Bilinc -- provision the blue-green target `bilinc-catalog-v2` for the TRULY-FREE catalog load.

Why: the live `bilinc-catalog` (2M stale items) already provisions exactly 25 WCU -- the entire
AWS always-free tier. To load the new 5.4M-item catalog for $0 we:

  1. CLONE the live table's schema (key schema + all 4 GSIs + projections) into `bilinc-catalog-v2`,
     provisioned at a BALANCED 25 WCU split tuned to the per-index write load of the free load:
         base 8 / GSI3-type 8 / GSI1-category 4 / GSI2-city 4 / GSI4-parent 1  = 25 WCU
         base 13 / each GSI 3                                                  = 25 RCU
     (all four other tables in the region are already on-demand = 0 provisioned, so the account's
     provisioned footprint becomes exactly 25 WCU / 25 RCU = free tier.)
  2. Optionally (--free-old) flip the live `bilinc-catalog` to ON-DEMAND, which drops its 25
     provisioned WCU to 0 (on-demand idle ≈ $0, storage under the 25GB free tier). It stays intact
     as an instant ROLLBACK. Do this BEFORE the load or the account sits at 50 WCU (25 billed).

Non-destructive: creates a NEW table, never drops the old one. Default is a DRY RUN (prints the
plan). Pass --apply to execute.

Usage:
    python provision_catalog_v2.py                       # dry run: print the plan
    python provision_catalog_v2.py --apply --free-old    # create v2 + flip old to on-demand
    python provision_catalog_v2.py --apply               # create v2 only (flip old separately)
"""
import os
import json
import time
import argparse

# Balanced 25-WCU / 25-RCU split for the free-tier load (see module docstring).
BASE_WCU, BASE_RCU = 8, 13
GSI_WCU = {"GSI3-type": 8, "GSI1-category": 4, "GSI2-city": 4, "GSI4-parent": 1}
GSI_RCU = {"GSI3-type": 3, "GSI1-category": 3, "GSI2-city": 3, "GSI4-parent": 3}


def _client():
    import boto3
    return boto3.client("dynamodb", region_name=os.environ.get("AWS_REGION", "eu-central-1"))


def clone_params(src_desc, v2_name):
    """Build CreateTable params from a describe-table Table dict, retuned to the free-load split."""
    t = src_desc
    gsis = []
    for g in t.get("GlobalSecondaryIndexes", []):
        name = g["IndexName"]
        if name not in GSI_WCU:
            raise SystemExit(f"unknown GSI '{name}' -- update GSI_WCU/GSI_RCU maps before applying.")
        gsis.append({
            "IndexName": name,
            "KeySchema": g["KeySchema"],
            "Projection": g["Projection"],
            "ProvisionedThroughput": {
                "ReadCapacityUnits": GSI_RCU[name],
                "WriteCapacityUnits": GSI_WCU[name],
            },
        })
    return {
        "TableName": v2_name,
        "AttributeDefinitions": t["AttributeDefinitions"],
        "KeySchema": t["KeySchema"],
        "BillingMode": "PROVISIONED",
        "ProvisionedThroughput": {"ReadCapacityUnits": BASE_RCU, "WriteCapacityUnits": BASE_WCU},
        "GlobalSecondaryIndexes": gsis,
    }


def wait_active(client, name, timeout=300):
    t0 = time.monotonic()
    while time.monotonic() - t0 < timeout:
        d = client.describe_table(TableName=name)["Table"]
        if d["TableStatus"] == "ACTIVE" and all(
                g.get("IndexStatus", "ACTIVE") == "ACTIVE"
                for g in d.get("GlobalSecondaryIndexes", [])):
            return True
        time.sleep(5)
    return False


def main():
    ap = argparse.ArgumentParser(description="Provision bilinc-catalog-v2 (blue-green free load)")
    ap.add_argument("--apply", action="store_true", help="execute (default: dry run)")
    ap.add_argument("--v2-name", default="bilinc-catalog-v2")
    ap.add_argument("--source", default="bilinc-catalog", help="table to clone schema from")
    ap.add_argument("--free-old", action="store_true",
                    help="also flip --source to ON-DEMAND (frees its 25 WCU from the free pool)")
    ap.add_argument("--recreate", action="store_true",
                    help="delete v2 first if it already exists (DESTRUCTIVE to v2 only)")
    args = ap.parse_args()

    c = _client()
    src = c.describe_table(TableName=args.source)["Table"]
    params = clone_params(src, args.v2_name)

    total_wcu = BASE_WCU + sum(GSI_WCU.values())
    total_rcu = BASE_RCU + sum(GSI_RCU.values())
    print(f"Source: {args.source} (items≈{src.get('ItemCount', 0):,})")
    print(f"Plan: create {args.v2_name} PROVISIONED  base={BASE_WCU}W/{BASE_RCU}R  "
          f"GSIs={GSI_WCU}  => TOTAL {total_wcu} WCU / {total_rcu} RCU (free tier = 25/25)")
    print(f"      GSIs cloned: {[g['IndexName'] for g in params['GlobalSecondaryIndexes']]}")
    if args.free_old:
        print(f"      + flip {args.source} -> PAY_PER_REQUEST (frees its 25 WCU; stays as rollback)")

    if not args.apply:
        print("\n[DRY RUN] re-run with --apply to execute.")
        print(json.dumps(params, indent=2, default=str)[:1500])
        return

    exists = args.v2_name in c.list_tables()["TableNames"]
    if exists and args.recreate:
        print(f"deleting existing {args.v2_name} ...")
        c.delete_table(TableName=args.v2_name)
        waiter = c.get_waiter("table_not_exists")
        waiter.wait(TableName=args.v2_name)
        exists = False
    if exists:
        raise SystemExit(f"{args.v2_name} already exists. Use --recreate to replace it.")

    # Free the pool FIRST so the account never momentarily sits at 50 WCU (25 billed).
    if args.free_old:
        cur = c.describe_table(TableName=args.source)["Table"]
        mode = cur.get("BillingModeSummary", {}).get("BillingMode", "PROVISIONED")
        if mode == "PAY_PER_REQUEST":
            print(f"{args.source} already on-demand -- nothing to free.")
        else:
            print(f"flipping {args.source} -> PAY_PER_REQUEST ...")
            c.update_table(TableName=args.source, BillingMode="PAY_PER_REQUEST")
            print(f"{args.source} now on-demand (0 provisioned WCU; intact as rollback).")

    print(f"creating {args.v2_name} ...")
    c.create_table(**params)
    if not wait_active(c, args.v2_name):
        raise SystemExit("timed out waiting for v2 to become ACTIVE (check console).")
    print(f"{args.v2_name} is ACTIVE.")

    print("\nDone. Next: python free_loader.py --write   (resumable ~8-10 day free load)")


if __name__ == "__main__":
    main()

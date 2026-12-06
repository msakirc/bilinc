#!/usr/bin/env python3
"""
Bilinç — Open Beauty Facts Fetcher (cosmetics product vertical)

Sister database of Open Food Facts covering cosmetics / personal-care products.
Same ODbL license, same barcode (GTIN) model — reuses the OFF tab-delimited CSV
export approach. Opens a NEW reviewable vertical: cosmetics, anchored on GTIN so
it dedups against any other product source (OFF, OPF, Kaggle) by strong key.

Local-file pipeline native (post-2026-06-20 pivot): default writes nothing;
`--local` emits normalised records to data/raw/openbeautyfacts.jsonl via
catalog_common. Dedup/identity happens CENTRALLY in merge-catalog.py — this
script does NO matching of its own (per py/CATALOG.md).

Data source: https://world.openbeautyfacts.org (ODbL)
Access: public static CSV export, no auth.

Usage:
    python openbeautyfacts.py                  # download + summarise, dry run
    python openbeautyfacts.py --local          # write data/raw/openbeautyfacts.jsonl
    python openbeautyfacts.py --all            # keep all countries, not just Turkey
    python openbeautyfacts.py --skip-download  # reuse cached CSV
"""

import re
import sys
import csv
import hashlib
import logging
import argparse
from pathlib import Path
from collections import defaultdict

import requests

import catalog_common as cc

SOURCE = "openbeautyfacts"
SOURCE_PREFIX = "obf"
CSV_URL = "https://static.openbeautyfacts.org/data/en.openbeautyfacts.org.products.csv"

DATA_DIR = Path(__file__).parent / "data"

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s", datefmt="%H:%M:%S")
logger = logging.getLogger(SOURCE)

if sys.platform == "win32":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

csv.field_size_limit(min(sys.maxsize, 2**31 - 1))


def download(url: str, dest: Path):
    if dest.exists():
        logger.info(f"Using cached {dest.name} ({dest.stat().st_size // 1024} KB)")
        return
    logger.info(f"Downloading {dest.name}...")
    resp = requests.get(url, stream=True, timeout=120)
    resp.raise_for_status()
    dest.parent.mkdir(exist_ok=True)
    with open(dest, "wb") as f:
        for chunk in resp.iter_content(chunk_size=8192 * 16):
            f.write(chunk)
    logger.info(f"Downloaded {dest.name} ({dest.stat().st_size // 1024} KB)")


def load_products(csv_path: Path, keep_all: bool) -> list[dict]:
    """Parse the OFF-style tab-delimited export into raw product dicts."""
    latin_re = re.compile(r'[a-zA-ZçÇğĞıİöÖşŞüÜ]')
    products = []
    with open(csv_path, encoding="utf-8", errors="replace") as f:
        reader = csv.DictReader(f, delimiter="\t")
        for row in reader:
            countries = (row.get("countries_tags") or "").lower()
            if not keep_all and "en:turkey" not in countries and "turkey" not in countries:
                continue
            name = (row.get("product_name") or "").strip()
            if len(name) < 2 or not latin_re.search(name):
                continue
            products.append({
                "name": name,
                "brand": (row.get("brands") or "").strip(),
                "barcode": (row.get("code") or "").strip().strip('"'),
                "categories": (row.get("categories") or "").strip(),
                "image_url": (row.get("image_url") or row.get("image_front_url") or "").strip(),
            })
    logger.info(f"  {SOURCE}: {len(products)} products ({'all' if keep_all else 'Turkish'})")
    return products


def source_id_for(p: dict) -> str:
    if p["barcode"]:
        return f"{SOURCE_PREFIX}:{p['barcode']}"
    h = hashlib.md5(f"{p['brand']}:{p['name']}".encode()).hexdigest()[:12]
    return f"{SOURCE_PREFIX}:{h}"


def to_records(products: list[dict]) -> list[dict]:
    """Normalise to catalog_common records. GTIN is the strong key → dedups
    cross-source against any other product feed in merge-catalog.py."""
    records = []
    for p in products:
        keys = {"gtin": p["barcode"]} if p["barcode"] else {}
        # image_url lives in attrs: catalog_serving reads attrs.image_url to build the
        # product photo (a public.image_url would be silently dropped).
        attrs = {k: v for k, v in {
            "brand": p["brand"],
            "categories": p["categories"][:200],
            "vertical": "cosmetics",
            "image_url": p["image_url"],
        }.items() if v}
        records.append(cc.make_record(
            entity_type=cc.ENTITY_PRODUCT,
            source=SOURCE,
            source_id=source_id_for(p),
            name=p["name"],
            keys=keys,
            attrs=attrs,
        ))
    return records


def summarise(products: list[dict]):
    logger.info(f"[DRY RUN] {len(products)} products parsed")
    brands = defaultdict(int)
    for p in products:
        brands[p["brand"] or "(no brand)"] += 1
    for b, n in sorted(brands.items(), key=lambda x: -x[1])[:15]:
        logger.info(f"  {b}: {n}")
    with_bc = sum(1 for p in products if p["barcode"])
    logger.info(f"  With GTIN: {with_bc} | with image: {sum(1 for p in products if p['image_url'])}")


def main():
    parser = argparse.ArgumentParser(description="Open Beauty Facts Fetcher (cosmetics)")
    parser.add_argument("--local", action="store_true", help="Write data/raw/openbeautyfacts.jsonl")
    parser.add_argument("--all", action="store_true", help="Keep all countries, not just Turkey")
    parser.add_argument("--skip-download", action="store_true")
    args = parser.parse_args()

    DATA_DIR.mkdir(exist_ok=True)
    dest = DATA_DIR / f"{SOURCE}.csv"
    if not args.skip_download:
        download(CSV_URL, dest)
    if not dest.exists():
        logger.error("No CSV available; aborting.")
        return

    products = load_products(dest, keep_all=args.all)

    if args.local:
        records = to_records(products)
        path = cc.write_records(SOURCE, records)
        logger.info(f"Wrote {len(records)} records -> {path}")
    else:
        summarise(products)
        logger.info("Run with --local to write data/raw/openbeautyfacts.jsonl")


if __name__ == "__main__":
    main()

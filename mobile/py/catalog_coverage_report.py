#!/usr/bin/env python3
"""Offline category-coverage report over data/catalog/business.jsonl. Buckets every row
by effective_category_slug into: precise / <L1>-Diğer / None; and lists the top raw
`public.category` values in the Diğer and None buckets. Drives owner decisions on which
high-frequency Diğer types to promote to a precise L2 category. Read-only."""
import json
import sys
from collections import Counter
from pathlib import Path

import catalog_categories as cat

if sys.platform == "win32":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

SRC = Path(__file__).parent / "data" / "catalog" / "business.jsonl"


def main():
    n = precise = diger = none = 0
    diger_raw = Counter()
    none_raw = Counter()
    with open(SRC, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            rec = json.loads(line)
            n += 1
            slug = cat.effective_category_slug(rec)
            raw = (rec.get("public") or {}).get("category") or "(none)"
            if slug is None:
                none += 1
                none_raw[raw] += 1
            elif slug in cat.DIGER_SLUGS:
                diger += 1
                diger_raw[raw] += 1
            else:
                precise += 1
    print(f"rows={n}  precise={precise} ({precise/n:.1%})  "
          f"diger={diger} ({diger/n:.1%})  none={none} ({none/n:.1%})")
    print("\nTop raw categories in <L1>-Diğer (candidates to promote to a precise L2):")
    for raw, c in diger_raw.most_common(40):
        print(f"  {c:>7}  {raw}")
    print("\nTop raw categories in None (non-commercial or unmapped):")
    for raw, c in none_raw.most_common(40):
        print(f"  {c:>7}  {raw}")


if __name__ == "__main__":
    main()

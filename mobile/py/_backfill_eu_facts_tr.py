#!/usr/bin/env python
"""One-off backfill: fix pre-fix EU Safety Gate facts stored with an ENGLISH statement.

Before commit 68d7f1b the EU scraper dropped the RAPEX language=en <product>/<danger>
straight into the statement, so those facts render English while the UI is Turkish. They
CANNOT be recomputed offline: the old fact_sources.raw_json kept only alert_id+origin, not
riskType (the fix now persists it, but not retroactively). So the only path is DELETE the
affected EU facts and re-run the scraper, which now builds a Turkish violation from the
mapped riskType.

SAFE: deletes ONLY facts whose EVERY fact_source is eu_safety_gate. A fact shared with a
Turkish ministry source via cross-source dedup is left untouched (deleting it would drop the
Turkish source too). Dry-run by default; --write to mutate. Service-role client → RLS
bypassed; edit_lock_after_vote is a BEFORE-UPDATE trigger, so DELETE is not blocked.

Run against EACH env separately (point mobile/py/.env at the target first — prod kofx AND
test hdfm):

  python _backfill_eu_facts_tr.py                 # dry-run: list what would be deleted
  python _backfill_eu_facts_tr.py --write         # delete eligible EU facts + child rows
  python _backfill_eu_facts_tr.py --write --force  # skip the >MAX_DELETE safety abort

then re-create them in Turkish (--since re-fetches past the watermark and re-advances it):

  python -m ministry_facts.run --source eu --write --since 2026-07-01
"""
import argparse
import os
import sys
from pathlib import Path

from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parent / ".env")
if sys.platform == "win32":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

from ministry_facts.core import stores

EU = "eu_safety_gate"
MAX_DELETE = 100                                        # abort above this w/o --force
CHILD_TABLES = ["fact_votes", "fact_checks", "fact_responses"]  # FK -> facts; delete first


def _chunk(xs, n=100):
    for i in range(0, len(xs), n):
        yield xs[i:i + n]


def main():
    ap = argparse.ArgumentParser(description="Delete English EU-source facts for TR re-scrape")
    ap.add_argument("--write", action="store_true", help="actually delete (default: dry-run)")
    ap.add_argument("--force", action="store_true", help="skip the >MAX_DELETE abort")
    args = ap.parse_args()

    sb = stores.get_supabase()
    print(f"Target: {os.environ.get('SUPABASE_URL', '?')}  (write={args.write})")

    # 1. every fact that has an EU source
    rows = sb.table("fact_sources").select("fact_id").eq("source", EU).execute().data or []
    eu_ids = sorted({r["fact_id"] for r in rows})
    if not eu_ids:
        print("No EU facts found. Nothing to do.")
        return

    # 2. exclude any that ALSO carry a non-EU source (shared via cross-source dedup)
    mixed = set()
    for c in _chunk(eu_ids):
        srows = (sb.table("fact_sources").select("fact_id, source")
                 .in_("fact_id", c).neq("source", EU).execute().data or [])
        mixed.update(r["fact_id"] for r in srows)
    pure = [i for i in eu_ids if i not in mixed]
    print(f"EU facts: {len(eu_ids)} | shared w/ TR source (KEPT): {len(mixed)} | "
          f"pure-EU (target): {len(pure)}")
    if mixed:
        print(f"  kept (mixed-source) fact_ids: {sorted(mixed)}")
    if not pure:
        print("No pure-EU facts to delete.")
        return

    # 3. show the target facts (statement is the English text being removed)
    facts = []
    for c in _chunk(pure):
        facts += (sb.table("facts").select("id, statement, verification_status")
                  .in_("id", c).execute().data or [])
    print(f"\n{len(facts)} pure-EU facts to DELETE:")
    for f in facts:
        print(f"  {f['id']}  [{f.get('verification_status')}]  {(f.get('statement') or '')[:90]}")

    if len(pure) > MAX_DELETE and not args.force:
        print(f"\nABORT: {len(pure)} > MAX_DELETE={MAX_DELETE}. This is far more than the "
              f"~15-42 EU facts expected — a source-label change may be mislabelling facts. "
              f"Re-run with --force only if this is genuinely intended.")
        return
    if not args.write:
        print("\nDry run. Re-run with --write to delete, then re-run the eu scraper (see header).")
        return

    # 4. delete child rows first, then the facts
    for c in _chunk(pure):
        try:  # content_reports.content_id is polymorphic (no FK) — clean stragglers
            sb.table("content_reports").delete().eq("content_type", "fact").in_("content_id", c).execute()
        except Exception as e:
            print(f"  content_reports skip: {e}")
        for tbl in CHILD_TABLES:
            try:
                sb.table(tbl).delete().in_("fact_id", c).execute()
            except Exception as e:
                print(f"  {tbl} skip: {e}")
        sb.table("fact_sources").delete().in_("fact_id", c).execute()
        sb.table("facts").delete().in_("id", c).execute()

    print(f"\nDeleted {len(pure)} EU facts + child rows.")
    print("Now re-create them in Turkish:")
    print("  python -m ministry_facts.run --source eu --write --since 2026-07-01")


if __name__ == "__main__":
    main()

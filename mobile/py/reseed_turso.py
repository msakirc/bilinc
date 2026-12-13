#!/usr/bin/env python3
"""
Bilinç -- reseed the live Turso search index from the local data/search.db.

Blue-green DynamoDB cutover (bilinc-catalog -> bilinc-catalog-v2) changes every
listing id (new uuid5 seeds after FSQ + ownership merge). The Turso FTS index
still holds the OLD 1.72M ids -> after the DynamoDB flip, every search->detail tap
would 404. This script replaces Turso's contents with the new 5.4M-row index
(new ids), matching the columns the in-repo search-proxy Lambda expects
(id,name,entity_type,city_code,category_slug,rating,total_reviews,latitude,
longitude,photo_url,search_priority + the search_idx FTS5 over name_norm).

Source of truth = the local search.db (already the exact FTS-ready projection),
NOT a DynamoDB re-scan (cheaper, exact schema). We ship only the base rows and
rebuild the FTS on Turso server-side.

IN-PLACE (no blue-green on Turso): we lack a Turso *platform* token, only a
DB-scoped rw JWT, so `turso db create --from-file` is unavailable. Rollback
anchor for the whole cutover is the intact OLD bilinc-catalog DynamoDB table +
this on-disk search.db (re-runnable). Near-zero pre-launch traffic makes the
reseed window harmless.

Usage:
    python reseed_turso.py                 # dry run: counts + plan, NO writes
    python reseed_turso.py --write         # recreate schema + stream rows + rebuild FTS
    python reseed_turso.py --write --resume # continue after an interruption
    python reseed_turso.py --verify        # compare row counts local vs Turso
    python reseed_turso.py --rebuild-fts   # (re)run only the FTS rebuild + optimize
"""
import os
import sys
import json
import time
import argparse
import sqlite3
from pathlib import Path

import requests
from dotenv import load_dotenv

load_dotenv(Path(__file__).parent / ".env")

if sys.platform == "win32":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

TURSO_URL = os.environ["TURSO_URL"].rstrip("/")
TURSO_AUTH_TOKEN = os.environ["TURSO_AUTH_TOKEN"]
SEARCH_DB = Path(__file__).parent / "data" / "search.db"
CKPT = Path(__file__).parent / "data" / "load_state" / "turso_reseed.json"

COLS = ["id", "name", "name_norm", "entity_type", "city_code", "category_slug",
        "district", "rating", "total_reviews", "latitude", "longitude",
        "photo_url", "search_priority"]
# per-column Hrana type coercion
FLOAT_COLS = {"rating", "latitude", "longitude"}
INT_COLS = {"total_reviews", "search_priority"}

ROWS_PER_STMT = 400        # rows in one multi-VALUES INSERT
STMTS_PER_CALL = 5         # statements batched into one pipeline HTTP call
ROWS_PER_CALL = ROWS_PER_STMT * STMTS_PER_CALL   # 2000
CKPT_EVERY = 40_000        # persist checkpoint cadence

DDL_TABLE = """CREATE TABLE listings_search (
  id            TEXT PRIMARY KEY,
  name          TEXT,
  name_norm     TEXT,
  entity_type   TEXT,
  city_code     TEXT,
  category_slug TEXT,
  district      TEXT,
  rating        REAL,
  total_reviews INTEGER,
  latitude      REAL,
  longitude     REAL,
  photo_url     TEXT,
  search_priority INTEGER NOT NULL DEFAULT 1
)"""
DDL_FTS = """CREATE VIRTUAL TABLE search_idx USING fts5(
  name_norm,
  content='listings_search',
  content_rowid='rowid'
)"""


def _arg(col, v):
    if v is None:
        return {"type": "null", "value": None}
    if col in FLOAT_COLS:
        return {"type": "float", "value": float(v)}
    if col in INT_COLS:
        return {"type": "integer", "value": str(int(v))}
    return {"type": "text", "value": str(v)}


def pipeline(statements, retries=8):
    """POST a list of {sql,args} statements as one Hrana pipeline call.
    Retries transient (5xx / throttle / network) with exp backoff."""
    reqs = [{"type": "execute", "stmt": s} for s in statements]
    reqs.append({"type": "close"})
    body = {"requests": reqs}
    delay = 1.0
    for attempt in range(retries):
        try:
            r = requests.post(f"{TURSO_URL}/v2/pipeline",
                              headers={"Authorization": f"Bearer {TURSO_AUTH_TOKEN}",
                                       "Content-Type": "application/json"},
                              data=json.dumps(body), timeout=120)
        except requests.RequestException as e:
            if attempt == retries - 1:
                raise
            print(f"  net error {e}; retry in {delay:.0f}s")
            time.sleep(delay); delay = min(delay * 2, 30); continue
        if r.status_code == 200:
            data = r.json()
            # surface per-statement errors
            for res in data.get("results", []):
                if res.get("type") == "error":
                    raise RuntimeError(f"Turso stmt error: {json.dumps(res)[:400]}")
            return data
        if r.status_code in (429, 500, 502, 503, 504):
            if attempt == retries - 1:
                raise RuntimeError(f"Turso HTTP {r.status_code}: {r.text[:300]}")
            print(f"  HTTP {r.status_code}; retry in {delay:.0f}s")
            time.sleep(delay); delay = min(delay * 2, 30); continue
        raise RuntimeError(f"Turso HTTP {r.status_code}: {r.text[:400]}")
    raise RuntimeError("exhausted retries")


def exec_sql(sql, args=None):
    return pipeline([{"sql": sql, "args": [ ] if args is None else args}])


def turso_count():
    d = exec_sql("SELECT count(*) FROM listings_search")
    try:
        return int(d["results"][0]["response"]["result"]["rows"][0][0]["value"])
    except Exception:
        return None


def load_ckpt():
    if CKPT.exists():
        return json.loads(CKPT.read_text())
    return {"schema_done": False, "count": 0, "last_rowid": 0, "fts_done": False}


def save_ckpt(c):
    CKPT.parent.mkdir(parents=True, exist_ok=True)
    tmp = CKPT.with_suffix(".tmp")
    tmp.write_text(json.dumps(c))
    tmp.replace(CKPT)


def make_insert(batch):
    """batch = list of row tuples in COLS order. Returns {sql,args}."""
    placeholders = ",".join("(" + ",".join("?" * len(COLS)) + ")" for _ in batch)
    sql = f"INSERT INTO listings_search ({','.join(COLS)}) VALUES {placeholders}"
    args = []
    for row in batch:
        for col, v in zip(COLS, row):
            args.append(_arg(col, v))
    return {"sql": sql, "args": args}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--write", action="store_true")
    ap.add_argument("--resume", action="store_true")
    ap.add_argument("--verify", action="store_true")
    ap.add_argument("--rebuild-fts", action="store_true")
    args = ap.parse_args()

    if not SEARCH_DB.exists():
        sys.exit(f"missing {SEARCH_DB}")
    local = sqlite3.connect(f"file:{SEARCH_DB}?mode=ro", uri=True)
    local_n = local.execute("SELECT count(*) FROM listings_search").fetchone()[0]
    host = TURSO_URL.split("//")[-1].split(".")[0]
    print(f"local search.db rows: {local_n:,} | Turso db: {host}")

    if args.verify:
        tn = turso_count()
        print(f"Turso listings_search rows: {tn:,}" if tn is not None else "Turso count failed")
        print("MATCH" if tn == local_n else f"MISMATCH (local {local_n:,} vs turso {tn})")
        return

    if args.rebuild_fts:
        if not args.write:
            print("--rebuild-fts needs --write"); return
        print("rebuilding FTS on Turso ...")
        exec_sql("INSERT INTO search_idx(search_idx) VALUES('rebuild')")
        exec_sql("INSERT INTO search_idx(search_idx) VALUES('optimize')")
        exec_sql("CREATE INDEX IF NOT EXISTS idx_ls_lat_lng ON listings_search(latitude, longitude)")
        print("FTS rebuilt + optimized + geo index ensured")
        return

    if not args.write:
        print("DRY RUN — plan:")
        print(f"  1. DROP+CREATE listings_search + search_idx on Turso")
        print(f"  2. stream {local_n:,} rows in calls of {ROWS_PER_CALL} "
              f"(~{local_n // ROWS_PER_CALL + 1:,} HTTP calls)")
        print(f"  3. rebuild FTS server-side")
        cur_tn = turso_count()
        print(f"  current Turso rows (will be REPLACED): {cur_tn:,}" if cur_tn is not None else "")
        print("re-run with --write to execute")
        return

    ckpt = load_ckpt() if args.resume else {"schema_done": False, "count": 0,
                                            "last_rowid": 0, "fts_done": False}

    # Phase A: schema
    if not ckpt["schema_done"]:
        print("recreating schema on Turso (DROP old data) ...")
        pipeline([
            {"sql": "DROP TABLE IF EXISTS search_idx", "args": []},
            {"sql": "DROP TABLE IF EXISTS listings_search", "args": []},
            {"sql": DDL_TABLE, "args": []},
            {"sql": DDL_FTS, "args": []},
        ])
        ckpt = {"schema_done": True, "count": 0, "last_rowid": 0, "fts_done": False}
        save_ckpt(ckpt)
        print("schema ready")

    # Phase B: stream rows (ordered by local rowid so resume is a cheap range scan)
    print(f"streaming rows (resume from rowid > {ckpt['last_rowid']}) ...")
    t0 = time.time()
    q = local.execute(
        f"SELECT rowid,{','.join(COLS)} FROM listings_search WHERE rowid > ? ORDER BY rowid",
        (ckpt["last_rowid"],))
    buf = []           # (rowid, rowtuple)
    since_ckpt = 0
    while True:
        rows = q.fetchmany(ROWS_PER_CALL)
        if not rows:
            break
        statements = []
        chunk = []
        for r in rows:
            chunk.append((r[0], r[1:]))
            if len(chunk) == ROWS_PER_STMT:
                statements.append(make_insert([c[1] for c in chunk]))
                chunk = []
        if chunk:
            statements.append(make_insert([c[1] for c in chunk]))
        pipeline(statements)
        ckpt["count"] += len(rows)
        ckpt["last_rowid"] = rows[-1][0]
        since_ckpt += len(rows)
        if since_ckpt >= CKPT_EVERY:
            save_ckpt(ckpt)
            since_ckpt = 0
            rate = ckpt["count"] / max(time.time() - t0, 1)
            eta = (local_n - ckpt["count"]) / max(rate, 1)
            print(f"  {ckpt['count']:,}/{local_n:,} "
                  f"({100*ckpt['count']//local_n}%) {rate:,.0f} rows/s ETA {eta/60:.0f}m")
    save_ckpt(ckpt)
    print(f"inserted {ckpt['count']:,} rows in {(time.time()-t0)/60:.1f}m")

    # Phase C: FTS rebuild + geo index (built post-load: cheaper than per-insert
    # maintenance). The geo index is REQUIRED — nearby's lat/lng bounding-box scan
    # times out the 10s Lambda without it at 5.4M rows.
    if not ckpt["fts_done"]:
        print("rebuilding FTS on Turso (server-side) ...")
        exec_sql("INSERT INTO search_idx(search_idx) VALUES('rebuild')")
        exec_sql("INSERT INTO search_idx(search_idx) VALUES('optimize')")
        print("building geo index idx_ls_lat_lng (nearby) ...")
        exec_sql("CREATE INDEX IF NOT EXISTS idx_ls_lat_lng ON listings_search(latitude, longitude)")
        ckpt["fts_done"] = True
        save_ckpt(ckpt)
        print("FTS rebuilt + geo index built")

    tn = turso_count()
    print(f"DONE. Turso rows: {tn:,} (expected {local_n:,}) -> "
          f"{'MATCH' if tn == local_n else 'MISMATCH'}")


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""Bilinc -- TRULY-FREE, resumable, self-healing loader for the catalog SERVING projection.

    data/catalog/*.jsonl  --(catalog_serving.serving_item)-->  L#/GSI items  -->  DynamoDB

Purpose: load the ~5.4M serving items into a provisioned DynamoDB table that sits inside the
AWS always-free 25-WCU tier. At free-tier throughput the load takes ~8-10 days, so this loader
is built to SURVIVE a long, throttled, interruptible run:

  * PACES to the table's provisioned capacity (reads base WCU from describe-table).
  * NEVER drops a throttled write -- partial `UnprocessedItems` and ProvisionedThroughputExceeded
    are retried with exponential backoff + full jitter, forever (provisioned throttle always clears).
  * ISOLATES poison items -- a whole-batch ValidationException degrades to per-item PutItem so the
    one bad record goes to a dead-letter queue and the other 24 still land.
  * DEAD-LETTERS unrecoverable items (validation/oversize) to data/load_state/dlq.jsonl and CONTINUES.
  * CHECKPOINTS every N batches (atomic tmp+replace) so a reboot/crash/Ctrl-C resumes exactly where
    it stopped -- PutItem is idempotent, so at-least-once re-writes on the resume boundary are safe.
  * TRAPS SIGINT/SIGTERM -> flush checkpoint -> clean exit(0); just re-run to continue.
  * HEARTBEATS progress (committed / pct / rate / throttle% / dlq / ETA) to console + load.log.

Default is a DRY RUN (counts, previews one item, no AWS writes). `--write` performs the load.

Usage:
    python free_loader.py                                   # dry run against default table
    python free_loader.py --write                           # load bilinc-catalog-v2 (resumes)
    python free_loader.py --write --table bilinc-catalog-test --limit 500   # small live smoke
    python free_loader.py --retry-dlq --write               # re-attempt dead-lettered items
    python free_loader.py --verify                          # item-count + Tevo canary check
    python free_loader.py --reset                           # wipe checkpoint (fresh start)

Guardrails you can watch while it runs:
    tail -f data/load_state/load.log                        # heartbeat + warnings
    cat  data/load_state/checkpoint.json                    # committed / written / dlq counters
    wc -l data/load_state/dlq.jsonl                         # dead-letter count (should stay 0)
"""
import os
import json
import time
import signal
import random
import logging
import argparse
from pathlib import Path
from decimal import Decimal

from catalog_serving import serving_item

DATA_DIR = Path(__file__).parent / "data"
CATALOG_DIR = DATA_DIR / "catalog"
STATE_DIR = DATA_DIR / "load_state"
CHECKPOINT_PATH = STATE_DIR / "checkpoint.json"
DLQ_PATH = STATE_DIR / "dlq.jsonl"
LOG_PATH = STATE_DIR / "load.log"

BATCH_MAX = 25                      # DynamoDB BatchWriteItem hard max
MAX_ITEM_BYTES = 400 * 1024         # DynamoDB per-item hard limit
CHECKPOINT_EVERY = 40               # flush checkpoint every N batches (~1000 items)
HEARTBEAT_EVERY = 2000              # log a progress line every N committed items
BACKOFF_BASE = 0.5
BACKOFF_CAP = 60.0                  # cap a single backoff sleep

# Error codes that mean "capacity/transient -> back off and retry the SAME items forever".
THROTTLE_CODES = {
    "ProvisionedThroughputExceededException",
    "ThrottlingException",
    "RequestLimitExceeded",
}
# Transient server-side; retry with backoff (bounded attempts, then treat batch as DLQ-per-item).
RETRYABLE_CODES = {
    "InternalServerError",
    "ServiceUnavailable",
    "InternalServerErrorException",
}
# The Tevo->Demirce->Guc ownership canary walked by --verify (offline-verified in the build).
CANARY_NAME_HINT = "tevo"

log = logging.getLogger("free_loader")


# --------------------------------------------------------------------------- #
# Pure helpers (no AWS, unit-tested directly)
# --------------------------------------------------------------------------- #
def to_dynamo(value):
    """Deep-convert floats -> Decimal (DynamoDB/TypeSerializer reject float). Others pass through."""
    if isinstance(value, float):
        return Decimal(str(value))
    if isinstance(value, dict):
        return {k: to_dynamo(v) for k, v in value.items()}
    if isinstance(value, list):
        return [to_dynamo(v) for v in value]
    return value


def backoff_seconds(attempt, base=BACKOFF_BASE, cap=BACKOFF_CAP, rng=random):
    """Exponential backoff with FULL jitter (AWS-recommended). attempt is 0-based."""
    ceiling = min(cap, base * (2 ** attempt))
    return rng.uniform(0, ceiling)


def item_too_big(typed_or_native_item):
    """True if the item exceeds the 400KB DynamoDB limit (JSON byte proxy)."""
    return len(json.dumps(typed_or_native_item, default=str).encode("utf-8")) > MAX_ITEM_BYTES


def sorted_catalog_files(catalog_dir=CATALOG_DIR):
    return sorted(Path(catalog_dir).glob("*.jsonl"))


def count_records(catalog_dir=CATALOG_DIR):
    """Total non-empty lines across the catalog jsonl (the load denominator)."""
    total = 0
    for p in sorted_catalog_files(catalog_dir):
        with open(p, encoding="utf-8") as f:
            for line in f:
                if line.strip():
                    total += 1
    return total


def iter_serving(after=0, catalog_dir=CATALOG_DIR, limit=None):
    """Yield (global_index, serving_item) in DETERMINISTIC order, cheaply skipping the first
    `after` records (line-count only, no JSON parse) so a resume is fast. `limit` caps yields."""
    idx = 0
    yielded = 0
    for p in sorted_catalog_files(catalog_dir):
        with open(p, encoding="utf-8") as f:
            for line in f:
                if not line.strip():
                    continue
                if idx < after:            # cheap skip: no json.loads, no serving_item
                    idx += 1
                    continue
                if limit is not None and yielded >= limit:
                    return
                rec = json.loads(line)
                yield idx, serving_item(rec)
                idx += 1
                yielded += 1


# --------------------------------------------------------------------------- #
# Checkpoint (atomic, resumable)
# --------------------------------------------------------------------------- #
class Checkpoint:
    def __init__(self, table, committed=0, written=0, dlq=0,
                 throttle_events=0, unprocessed_retries=0, total=None,
                 started_at=None, updated_at=None):
        self.table = table
        self.committed = committed          # records either written OR dead-lettered, in order
        self.written = written              # records actually put to DynamoDB
        self.dlq = dlq                      # records sent to the dead-letter queue
        self.throttle_events = throttle_events
        self.unprocessed_retries = unprocessed_retries
        self.total = total
        self.started_at = started_at
        self.updated_at = updated_at

    @classmethod
    def load(cls, path=CHECKPOINT_PATH):
        p = Path(path)
        if not p.exists():
            return None
        with open(p, encoding="utf-8") as f:
            return cls(**json.load(f))

    def save(self, path=CHECKPOINT_PATH):
        self.updated_at = time.strftime("%Y-%m-%dT%H:%M:%S")
        p = Path(path)
        p.parent.mkdir(parents=True, exist_ok=True)
        tmp = p.with_suffix(".json.tmp")
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(self.__dict__, f, indent=2)
        os.replace(tmp, p)                  # atomic on same volume (POSIX + Windows)

    def as_dict(self):
        return dict(self.__dict__)


# --------------------------------------------------------------------------- #
# The loader
# --------------------------------------------------------------------------- #
class BatchLoader:
    """Drives BatchWriteItem against `client` for `table`, with the full guardrail stack.

    `client` is a low-level DynamoDB client (boto3.client('dynamodb') or a test fake) that
    accepts/returns wire-typed items. `serializer` converts native -> wire ({'S':..}); inject
    a real boto3 TypeSerializer in prod, a passthrough in tests."""

    def __init__(self, client, table, serializer, checkpoint,
                 checkpoint_path=CHECKPOINT_PATH, dlq_path=DLQ_PATH,
                 pace_wps=None, max_server_retries=8, heartbeat_path=None):
        self.client = client
        self.table = table
        self.ser = serializer
        self.cp = checkpoint
        self.checkpoint_path = checkpoint_path
        self.dlq_path = dlq_path
        self.pace_wps = pace_wps            # soft cap on writes/sec (smooths throttle churn)
        self.max_server_retries = max_server_retries
        self._heartbeat_path = heartbeat_path
        self._stop = False
        self._batches_since_ckpt = 0
        self._last_hb = checkpoint.committed
        self._rate_t0 = time.monotonic()
        self._rate_n0 = checkpoint.committed
        self._pace_t0 = time.monotonic()
        self._pace_written = 0

    # -- signal-driven graceful stop ------------------------------------- #
    def request_stop(self, *_):
        self._stop = True
        log.warning("stop requested -- will flush checkpoint after the current batch")

    def install_signal_handlers(self):
        for sig in (signal.SIGINT, signal.SIGTERM):
            try:
                signal.signal(sig, self.request_stop)
            except (ValueError, OSError):
                pass                        # not on main thread / unsupported platform

    # -- yasar heartbeat (hub hung-detection) ---------------------------- #
    def _beat(self):
        """Write a bare unix-timestamp to the Yaşar Usta heartbeat file, if configured.
        Called per-batch AND inside the drain/isolate retry loops so a throttled-but-live
        loader stays 'fresh' for the hub's hung-detector. A SEPARATE file from the
        checkpoint (the hub truncate-writes this path). Never raises."""
        if not self._heartbeat_path:
            return
        try:
            p = Path(self._heartbeat_path)
            p.parent.mkdir(parents=True, exist_ok=True)
            with open(p, "w") as f:
                f.write(str(time.time()))
        except Exception:
            pass

    # -- serialization --------------------------------------------------- #
    def _typed(self, native_item):
        return {k: self.ser.serialize(v) for k, v in to_dynamo(native_item).items()}

    # -- dead-letter ----------------------------------------------------- #
    def _dead_letter(self, native_item, reason):
        Path(self.dlq_path).parent.mkdir(parents=True, exist_ok=True)
        with open(self.dlq_path, "a", encoding="utf-8") as f:
            f.write(json.dumps({"reason": str(reason), "item": native_item},
                               ensure_ascii=False, default=str) + "\n")
        self.cp.dlq += 1
        log.error("DEAD-LETTER %s :: %s", native_item.get("PK"), reason)

    # -- one batch, drained to completion -------------------------------- #
    def _flush(self, native_items):
        """Write up to 25 native items; retry throttled/unprocessed forever, isolate poison."""
        # Oversize items can never succeed in a batch -> dead-letter up front.
        good = []
        for it in native_items:
            if item_too_big(it):
                self._dead_letter(it, "item exceeds 400KB")
            else:
                good.append(it)
        if not good:
            return

        pending = {self.table: [{"PutRequest": {"Item": self._typed(it)}} for it in good]}
        native_by_pk = {it["PK"]: it for it in good}
        attempt = 0
        server_retries = 0
        while pending[self.table]:
            self._beat()
            if self._stop:
                return                      # leave `pending` undone; committed not advanced past it
            try:
                resp = self.client.batch_write_item(RequestItems=pending)
            except Exception as exc:        # noqa: BLE001 -- classify below
                code = _error_code(exc)
                if code in THROTTLE_CODES:
                    self.cp.throttle_events += 1
                    time.sleep(backoff_seconds(attempt))
                    attempt += 1
                    continue
                if code == "ValidationException":
                    # A malformed item fails the WHOLE request -> isolate per-item.
                    self._isolate([native_by_pk[_pk_of(pr)] for pr in pending[self.table]])
                    return
                if code in RETRYABLE_CODES and server_retries < self.max_server_retries:
                    server_retries += 1
                    time.sleep(backoff_seconds(attempt))
                    attempt += 1
                    continue
                # Unknown / fatal (credentials, missing table, exhausted server retries) -> stop.
                log.error("FATAL batch_write_item error %s -- aborting (checkpoint saved)", code)
                raise

            unproc = resp.get("UnprocessedItems") or {}
            self.cp.written += len(pending[self.table]) - len(unproc.get(self.table, []))
            if not unproc.get(self.table):
                return                      # fully drained
            # Partial throttle: retry ONLY the unprocessed items with backoff.
            n_un = len(unproc[self.table])
            self.cp.throttle_events += n_un
            self.cp.unprocessed_retries += 1
            pending = unproc
            time.sleep(backoff_seconds(attempt))
            attempt += 1
            if attempt % 10 == 0:
                log.warning("still draining %d unprocessed (attempt %d) -- throttle, will clear",
                            n_un, attempt)

    def _isolate(self, native_items):
        """Per-item PutItem fallback: good items land, validation-failures dead-letter."""
        for it in native_items:
            attempt = 0
            while True:
                self._beat()
                if self._stop:
                    return
                try:
                    self.client.put_item(TableName=self.table, Item=self._typed(it))
                    self.cp.written += 1
                    break
                except Exception as exc:    # noqa: BLE001
                    code = _error_code(exc)
                    if code in THROTTLE_CODES:
                        self.cp.throttle_events += 1
                        time.sleep(backoff_seconds(attempt))
                        attempt += 1
                        continue
                    if code == "ValidationException":
                        self._dead_letter(it, exc)
                        break
                    if code in RETRYABLE_CODES and attempt < self.max_server_retries:
                        time.sleep(backoff_seconds(attempt))
                        attempt += 1
                        continue
                    self._dead_letter(it, exc)   # unknown per-item error: DLQ, keep going
                    break

    # -- pacing ---------------------------------------------------------- #
    def _pace(self, n_written):
        """Soft-throttle so average writes/sec stays <= pace_wps (reduces throttle thrash)."""
        if not self.pace_wps:
            return
        self._pace_written += n_written
        target = self._pace_written / self.pace_wps
        elapsed = time.monotonic() - self._pace_t0
        if target > elapsed:
            time.sleep(min(target - elapsed, 5.0))

    # -- heartbeat ------------------------------------------------------- #
    def _heartbeat(self):
        now = time.monotonic()
        dn = self.cp.committed - self._rate_n0
        dt = max(1e-6, now - self._rate_t0)
        rate = dn / dt
        self._rate_t0, self._rate_n0 = now, self.cp.committed
        total = self.cp.total or 0
        pct = (100.0 * self.cp.committed / total) if total else 0.0
        remaining = max(0, total - self.cp.committed)
        eta_h = (remaining / rate / 3600.0) if rate > 0 else float("inf")
        thr = self.cp.throttle_events
        log.info("committed=%d/%d (%.2f%%) written=%d dlq=%d rate=%.1f/s throttle_evt=%d ETA=%.1fh",
                 self.cp.committed, total, pct, self.cp.written, self.cp.dlq, rate, thr, eta_h)

    # -- main loop ------------------------------------------------------- #
    def run(self, items_iter):
        """Consume (idx, native_item) pairs, batching to 25, checkpointing + heartbeating.
        Returns True if the whole stream drained, False if interrupted (resume by re-running)."""
        buf = []
        self._beat()
        for _idx, item in items_iter:
            if self._stop:
                break
            buf.append(item)
            if len(buf) == BATCH_MAX:
                if not self._commit_batch(buf):
                    return False
                buf = []
        if buf and not self._stop:
            if not self._commit_batch(buf):
                return False
        self.cp.save(self.checkpoint_path)
        if self._stop:
            log.warning("interrupted at committed=%d -- re-run to resume", self.cp.committed)
            return False
        log.info("LOAD COMPLETE committed=%d written=%d dlq=%d", self.cp.committed,
                 self.cp.written, self.cp.dlq)
        return True

    def _commit_batch(self, buf):
        self._beat()
        self._flush(buf)
        if self._stop:
            self.cp.save(self.checkpoint_path)   # do NOT advance committed past an undone batch
            return False
        self.cp.committed += len(buf)
        self._batches_since_ckpt += 1
        self._pace(len(buf))
        if self._batches_since_ckpt >= CHECKPOINT_EVERY:
            self.cp.save(self.checkpoint_path)
            self._batches_since_ckpt = 0
        if self.cp.committed - self._last_hb >= HEARTBEAT_EVERY:
            self._heartbeat()
            self._last_hb = self.cp.committed
        return True


# --------------------------------------------------------------------------- #
# Error-code extraction (works for botocore ClientError AND the test fake)
# --------------------------------------------------------------------------- #
def _error_code(exc):
    resp = getattr(exc, "response", None)
    if isinstance(resp, dict):
        return resp.get("Error", {}).get("Code", type(exc).__name__)
    return getattr(exc, "code", type(exc).__name__)


def _pk_of(put_request):
    item = put_request["PutRequest"]["Item"]
    pk = item.get("PK")
    return pk.get("S") if isinstance(pk, dict) else pk


# --------------------------------------------------------------------------- #
# CLI
# --------------------------------------------------------------------------- #
def _setup_logging():
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    fmt = "%(asctime)s %(levelname)s %(message)s"
    logging.basicConfig(level=logging.INFO, format=fmt,
                        handlers=[logging.StreamHandler(),
                                  logging.FileHandler(LOG_PATH, encoding="utf-8")])


def _describe(client, table):
    try:
        d = client.describe_table(TableName=table)["Table"]
        base = d.get("ProvisionedThroughput", {}).get("WriteCapacityUnits", 0)
        billing = d.get("BillingModeSummary", {}).get("BillingMode", "PROVISIONED")
        return {"exists": True, "base_wcu": base, "billing": billing,
                "items": d.get("ItemCount", 0), "status": d.get("TableStatus")}
    except Exception as exc:                # noqa: BLE001
        return {"exists": False, "error": _error_code(exc)}


def _make_client():
    import boto3
    region = os.environ.get("AWS_REGION", "eu-central-1")
    return boto3.client("dynamodb", region_name=region)


def _serializer():
    from boto3.dynamodb.types import TypeSerializer
    return TypeSerializer()


def cmd_verify(client, table, expected):
    d = _describe(client, table)
    if not d["exists"]:
        print(f"[VERIFY] table '{table}' does not exist: {d.get('error')}")
        return
    print(f"[VERIFY] table='{table}' status={d['status']} billing={d['billing']} "
          f"approx_items={d['items']:,} (DynamoDB ItemCount is ~6h stale) expected≈{expected:,}")
    cp = Checkpoint.load()
    if cp:
        print(f"[VERIFY] checkpoint: committed={cp.committed:,} written={cp.written:,} "
              f"dlq={cp.dlq} throttle_events={cp.throttle_events:,}")
    if Path(DLQ_PATH).exists():
        n = sum(1 for _ in open(DLQ_PATH, encoding="utf-8"))
        print(f"[VERIFY] DLQ has {n} dead-lettered item(s) -- re-run with --retry-dlq --write")
    print("[VERIFY] canary: eyeball a Tevo item via the app / catalog-health.mjs section (e).")


def cmd_retry_dlq(loader):
    src = Path(DLQ_PATH)
    if not src.exists():
        print("[DLQ] nothing to retry.")
        return
    rows = [json.loads(l) for l in open(src, encoding="utf-8") if l.strip()]
    print(f"[DLQ] re-attempting {len(rows)} item(s)...")
    still_bad = []
    for r in rows:
        item = r["item"]
        before = loader.cp.dlq
        loader._isolate([item])
        if loader.cp.dlq > before:          # went back to DLQ
            still_bad.append(r)
    # rewrite the DLQ with only the ones that still failed
    with open(src, "w", encoding="utf-8") as f:
        for r in still_bad:
            f.write(json.dumps(r, ensure_ascii=False, default=str) + "\n")
    print(f"[DLQ] recovered {len(rows) - len(still_bad)}, still failing {len(still_bad)}.")


def main():
    ap = argparse.ArgumentParser(description="Truly-free resumable DynamoDB catalog loader")
    ap.add_argument("--write", action="store_true", help="perform the load (default: dry run)")
    ap.add_argument("--table", default=os.environ.get("DYNAMODB_TABLE", "bilinc-catalog-v2"),
                    help="target table (default bilinc-catalog-v2 -- the blue-green target)")
    ap.add_argument("--limit", type=int, help="load only the first N items (smoke test)")
    ap.add_argument("--pace-wps", type=float,
                    help="soft cap writes/sec (default: 0.9 x table base WCU)")
    ap.add_argument("--retry-dlq", action="store_true", help="re-attempt dead-lettered items")
    ap.add_argument("--verify", action="store_true", help="print table/checkpoint/DLQ status")
    ap.add_argument("--reset", action="store_true", help="delete the checkpoint (fresh start)")
    ap.add_argument("--force-prod", action="store_true",
                    help="allow writing to the live 'bilinc-catalog' (guarded off by default)")
    ap.add_argument("--heartbeat-file",
                    help="write a bare unix-timestamp to this path each batch "
                         "(Yaşar Usta hub hung-detection; separate from checkpoint.json)")
    args = ap.parse_args()

    _setup_logging()

    if args.reset:
        for p in (CHECKPOINT_PATH,):
            Path(p).unlink(missing_ok=True)
        print(f"[RESET] checkpoint cleared ({CHECKPOINT_PATH}).")
        return

    # Safety: never fat-finger the live table.
    if args.write and args.table == "bilinc-catalog" and not args.force_prod:
        raise SystemExit("refusing to write to live 'bilinc-catalog'. Target the blue-green "
                         "table (bilinc-catalog-v2) or pass --force-prod if you really mean it.")

    expected = None
    if args.verify or not args.write:
        expected = count_records()

    if args.verify:
        cmd_verify(_make_client(), args.table, expected)
        return

    if not args.write:
        # Dry run: count + preview first item, no AWS.
        first = next(iter_serving(limit=1), None)
        print(f"[DRY RUN] {expected:,} serving items would load into '{args.table}'.")
        if first:
            print("Sample serving item:")
            print(json.dumps(first[1], ensure_ascii=False, indent=2)[:1400])
        print("Re-run with --write to load. Checkpoint/DLQ live in data/load_state/.")
        return

    # ---- live load ----
    client = _make_client()
    d = _describe(client, args.table)
    if not d["exists"]:
        raise SystemExit(f"target table '{args.table}' not found ({d.get('error')}). "
                         f"Create it first (provision_catalog_v2.py).")
    if d["billing"] == "PAY_PER_REQUEST":
        log.warning("table '%s' is ON-DEMAND -- writes are BILLED (not free-tier). "
                    "Provision it for the free load.", args.table)
    pace = args.pace_wps or (0.9 * d["base_wcu"] if d["base_wcu"] else None)
    log.info("target=%s billing=%s base_wcu=%s pace_wps=%s", args.table, d["billing"],
             d["base_wcu"], pace)

    cp = Checkpoint.load()
    total = count_records()
    if cp is None or cp.table != args.table:
        cp = Checkpoint(table=args.table, total=total,
                        started_at=time.strftime("%Y-%m-%dT%H:%M:%S"))
        log.info("fresh load: %d records to write", total)
    else:
        cp.total = total
        log.info("RESUMING at committed=%d/%d (written=%d dlq=%d)",
                 cp.committed, total, cp.written, cp.dlq)

    loader = BatchLoader(client, args.table, _serializer(), cp, pace_wps=pace,
                         heartbeat_path=args.heartbeat_file)
    loader.install_signal_handlers()

    if args.retry_dlq:
        cmd_retry_dlq(loader)
        cp.save()
        return

    ok = loader.run(iter_serving(after=cp.committed, limit=args.limit))
    raise SystemExit(0 if ok else 130)


if __name__ == "__main__":
    main()

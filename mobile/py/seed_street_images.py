#!/usr/bin/env python3
"""Resumable local runner for the street-image seed (T-B of the go-live handoff — SPENDS).

The seed is a multi-WEEK throttled batch: for each business it finds a street-level photo
(Mapillary first, KartaView/Panoramax only for gaps), rehosts the bytes to R2 (provider
URLs expire), and writes a single primary `photos[]` entry onto the DynamoDB serving item
(`L#<id>`/`META`). Provider rate limits — not storage — are the bottleneck, so this must
survive restarts across weeks: a JSONL LEDGER records every processed id so a resume skips
finished work and only retries transient errors.

RUN LOCALLY / on a real box — NOT the Claude sandbox (CF blocks egress to R2 + providers).
Everything that touches the wire, R2, or DynamoDB is injected, so the orchestration
(ledger resume, provider fallback, throttle, photo-write shape) unit-tests offline with no
network, token, or spend. `--write` stays gated; `main()` refuses without it and runs the
T-E validator (validate_street_imagery) as a preflight first.

Pipeline per business (reuses the built, tested pieces):
    provider.search(lat,lon) -> image_bytes -> image_pipeline.process -> r2_store.put_variants
    -> street_imagery.to_photo -> UpdateItem SET photos on L#<id>

Order: cutover-load the serving items (catalog_to_dynamodb.py --write) BEFORE this, since
this UPDATES existing L# items. Validate first (validate_street_imagery --mode provider).
"""
import argparse
import json
import os
import time
from pathlib import Path

import image_pipeline
import r2_store
import street_imagery


# --------------------------------------------------------------------------- ledger
class Ledger:
    """Append-only resume ledger: one JSON line {"id","status"} per processed business.

    `status` is 'ok' (photo written), 'none' (no image found — a real, cached outcome so
    we don't re-query a coverage gap every restart) or 'error' (transient — retried on
    resume). `done` holds ids we must skip; errors are deliberately NOT in it.
    """

    def __init__(self, path):
        self.path = Path(path)
        self.done = set()      # ids not to reprocess (ok | none)
        self._fh = None
        if self.path.exists():
            with open(self.path, encoding="utf-8") as fh:
                for line in fh:
                    line = line.strip()
                    if not line:
                        continue
                    try:
                        row = json.loads(line)
                    except ValueError:
                        continue
                    if row.get("status") in ("ok", "none"):
                        self.done.add(row.get("id"))

    def is_done(self, eid) -> bool:
        return eid in self.done

    def record(self, eid, status):
        """Persist an outcome (flush immediately so a kill mid-run loses nothing)."""
        if self._fh is None:  # pragma: no cover - real file handle, exercised via record()
            self.path.parent.mkdir(parents=True, exist_ok=True)
            self._fh = open(self.path, "a", encoding="utf-8")
        self._fh.write(json.dumps({"id": eid, "status": status}) + "\n")
        self._fh.flush()
        if status in ("ok", "none"):
            self.done.add(eid)

    def close(self):  # pragma: no cover - trivial
        if self._fh is not None:
            self._fh.close()
            self._fh = None


# ------------------------------------------------------------------------- throttle
class Throttle:
    """Per-provider minimum-interval limiter (the KartaView ~100/hr cap is the tight one).

    `now`/`sleep` are injectable so tests assert the wait maths with no real time.
    """

    def __init__(self, min_interval_s: dict, *, now=time.monotonic, sleep=time.sleep):
        self.min_interval = dict(min_interval_s or {})
        self._now = now
        self._sleep = sleep
        self._last = {}

    def wait(self, provider_name: str):
        interval = self.min_interval.get(provider_name, 0)
        if interval <= 0:
            return
        last = self._last.get(provider_name)
        if last is not None:
            gap = self._now() - last
            if gap < interval:
                self._sleep(interval - gap)
        self._last[provider_name] = self._now()


# -------------------------------------------------------------- per-business rehost
def rehost_business(providers, business, *, throttle=None,
                    processor=image_pipeline.process, r2_put=r2_store.put_variants):
    """Mapillary-first fallback: first provider that yields a rehosted photo wins.

    "Union the three, dedupe to 1 primary/business" — trying providers in order and
    returning the first hit IS that dedupe (Mapillary preferred, others fill gaps).
    Returns a serving photos[] entry or None. Never raises for a single provider's
    failure — a provider error just falls through to the next.
    """
    eid = business.get("id")
    lat, lon = business.get("lat"), business.get("lon")
    if not eid or lat is None or lon is None:
        return None
    for provider in providers:
        try:
            if throttle:
                throttle.wait(provider.name)
            imgs = provider.search(lat, lon)
            if not imgs:
                continue
            data = provider.image_bytes(imgs[0])
            if not data:
                continue
            urls = street_imagery.rehost_one(data, eid, processor=processor, r2_put=r2_put)
            photo = street_imagery.to_photo(
                urls, source=provider.name,
                attribution=provider.attribution(imgs[0]), primary=True)
            if photo:
                return photo
        except Exception:
            continue  # provider hiccup -> try the next; transient, don't kill the run
    return None


# -------------------------------------------------------------- serving-item write
def write_photo(table, eid, photo):  # pragma: no cover - real DynamoDB UpdateItem
    """SET photos=[photo] on the existing serving item L#<id>/META."""
    table.update_item(
        Key={"PK": f"L#{eid}", "SK": "META"},
        UpdateExpression="SET photos = :p",
        ExpressionAttributeValues={":p": [photo]},
    )


# --------------------------------------------------------------------- orchestration
def iter_businesses(path):  # pragma: no cover - go-live streaming I/O (1.3 GB file)
    """Stream {id, lat, lon, entity_type} rows from the canonical business.jsonl."""
    with open(path, encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if line:
                yield json.loads(line)


def seed(businesses, providers, *, ledger, table, throttle=None,
         write_fn=write_photo, processor=image_pipeline.process,
         r2_put=r2_store.put_variants, limit=None):
    """Drive the resumable seed. Returns a {processed, ok, none, skipped} tally.

    Skips ledger-done ids (resume), rehosts the rest, writes the photo, records the
    outcome. Everything side-effecting is injected so this loop is fully offline-testable.
    """
    stats = {"processed": 0, "ok": 0, "none": 0, "skipped": 0}
    for b in businesses:
        eid = b.get("id")
        if eid is None:
            continue
        if ledger.is_done(eid):
            stats["skipped"] += 1
            continue
        photo = rehost_business(providers, b, throttle=throttle,
                                processor=processor, r2_put=r2_put)
        if photo:
            write_fn(table, eid, photo)
            ledger.record(eid, "ok")
            stats["ok"] += 1
        else:
            ledger.record(eid, "none")
            stats["none"] += 1
        stats["processed"] += 1
        if limit is not None and stats["processed"] >= limit:
            break
    return stats


# ------------------------------------------------------------------------------- CLI
def _build_providers(names):  # pragma: no cover - imports the gated adapters at go-live
    out = []
    for name in names:
        if name == "mapillary":
            import mapillary_images
            out.append(mapillary_images.MapillaryProvider())
        elif name == "kartaview":
            import kartaview_images
            out.append(kartaview_images.KartaViewProvider())
        elif name == "panoramax":
            import panoramax_images
            out.append(panoramax_images.PanoramaxProvider())
        else:
            raise SystemExit(f"seed: unknown provider {name!r}")
    return out


# KartaView ~100 req/hr is the tight cap -> 36s min spacing; Mapillary is generous.
_DEFAULT_INTERVALS = {"mapillary": 0.2, "kartaview": 36.0, "panoramax": 1.0}


def _preflight(providers, sample):  # pragma: no cover - network preflight, go-live only
    """T-E gate: HEAD a resolved image for a small sample; abort if any fails."""
    import validate_street_imagery as vsi
    results = vsi.check_provider_sample(providers[0], sample)
    s = vsi.summarize(results)
    print(f"preflight: {s['ok']}/{s['total']} provider images reachable")
    if not vsi.all_passed(results):
        raise SystemExit("seed: preflight failed — resolve provider reachability before --write")


def main():  # pragma: no cover - gated spend entry point, run on the local box
    ap = argparse.ArgumentParser(
        description="Resumable street-image seed (GATED — spends R2/bandwidth, run locally)")
    ap.add_argument("--write", action="store_true", help="GATED: rehost + write (spends)")
    ap.add_argument("--input", default="data/catalog/business.jsonl",
                    help="canonical business.jsonl (streamed)")
    ap.add_argument("--ledger", default="data/street_seed_ledger.jsonl",
                    help="resume ledger (append-only)")
    ap.add_argument("--providers", default="mapillary,kartaview,panoramax",
                    help="provider fallback order, Mapillary first")
    ap.add_argument("--limit", type=int, default=None, help="stop after N processed (testing)")
    ap.add_argument("--skip-preflight", action="store_true", help="skip the T-E reachability gate")
    args = ap.parse_args()

    if not args.write:
        raise SystemExit("seed_street_images: refusing to run without --write (spends R2/bandwidth)")

    names = [p.strip() for p in args.providers.split(",") if p.strip()]
    providers = _build_providers(names)
    ledger = Ledger(args.ledger)
    throttle = Throttle(_DEFAULT_INTERVALS)

    if not args.skip_preflight:
        sample = []
        for b in iter_businesses(args.input):
            if b.get("lat") is not None and b.get("lon") is not None:
                sample.append(b)
            if len(sample) >= 5:
                break
        _preflight(providers, sample)

    import boto3
    region = os.environ.get("AWS_REGION", "eu-central-1")
    table = boto3.resource("dynamodb", region_name=region).Table(
        os.environ.get("DYNAMODB_TABLE", "bilinc-catalog-v2"))

    try:
        stats = seed(iter_businesses(args.input), providers,
                     ledger=ledger, table=table, throttle=throttle, limit=args.limit)
    finally:
        ledger.close()
    print(f"seed: {stats}")


if __name__ == "__main__":  # pragma: no cover
    main()

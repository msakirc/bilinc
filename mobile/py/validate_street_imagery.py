#!/usr/bin/env python3
"""Dry-run validator for the street-image rehost pipeline (T-E of the go-live handoff).

Two independent, READ-ONLY HTTP-reachability gates. Neither writes R2, downloads full
image bytes, nor runs the Pillow ladder — so the check costs nothing and can run
before the gated `--write` seed:

  1. provider gate (check_provider_sample) — resolve nearby images for a sample of
     businesses via the provider adapter's `.search()` (Mapillary/KartaView/Panoramax),
     then HEAD the resolved (expiring) provider URL. Proves the adapter returns LIVE
     image URLs before the seed spends bandwidth downloading + rehosting them.

  2. r2 gate (check_r2_urls) — for entity_ids that WERE rehosted, rebuild the served
     R2 custom-domain URL (r2_store.public_url) and HEAD it. Proves the object landed
     AND the custom-domain edge SSL cert has issued — it can lag provisioning by a
     few minutes (handoff T-E), so this is the "after a few writes" confirmation.

Keep the seed's `--write` GATED until `all_passed()` is True.

`head(url) -> int` (HTTP status) is injectable so the whole module unit-tests offline
with no network/token/spend; the default (`_default_head`) hits the wire with requests
(HEAD, falling back to a streamed GET for servers that reject HEAD).

RUN THIS ON THE INGEST-WORKER HOST, not the Claude sandbox — the sandbox blocks TLS to
R2's S3 endpoint (handoff sandbox gotcha). The public custom domain is fine, but keep
the whole check on the worker for consistency.
"""
import argparse

import r2_store


# --------------------------------------------------------------- HTTP probe (default)
def _default_head(url: str) -> int:  # pragma: no cover - real network, only on worker
    """Return the HTTP status for `url`. HEAD first; fall back to a streamed GET when
    the server rejects HEAD. Any transport error -> 0.

    Provider thumbs are served from signed / expiring CDNs (Meta scontent for
    Mapillary, signed asset hrefs for KartaView/Panoramax) that commonly answer HEAD
    with 400/403/405/416/501 even though GET returns 200 — so those statuses trigger a
    streamed GET (body never read) to read the real reachability."""
    import requests
    try:
        resp = requests.head(url, allow_redirects=True, timeout=30)
        if resp.status_code in (400, 403, 405, 416, 501):
            resp = requests.get(url, stream=True, allow_redirects=True, timeout=30)
            resp.close()
        return resp.status_code
    except Exception:
        return 0


# Panoramax nested-asset preference; mirrors panoramax_images._ASSET_PREF (hd>sd>thumb).
_PANORAMAX_ASSET_PREF = ("hd", "sd", "thumb")


def resolved_url(img) -> str:
    """Extract the servable image URL from a provider search() record.

    The three adapters return DIFFERENT record shapes, so a single `.get("url")` only
    works for Mapillary and silently reports `no_url` for the others:
      * Mapillary  -> flat  `url`            (mapillary_images.parse_images)
      * KartaView  -> flat  `image_url`      (kartaview_images.parse_nearby)
      * Panoramax  -> nested `assets{hd/sd/thumb: href}` (panoramax_images.parse_items)
    '' if the record carries nothing servable.
    """
    if not isinstance(img, dict):
        return ""
    url = img.get("url") or img.get("image_url")
    if url:
        return url
    assets = img.get("assets")
    if isinstance(assets, dict):
        for key in _PANORAMAX_ASSET_PREF:
            if assets.get(key):
                return assets[key]
    return ""


def _probe(url: str, head) -> dict:
    """HEAD a single url -> a result row (ok iff status == 200)."""
    status = head(url)
    return {
        "url": url,
        "status": status,
        "ok": status == 200,
        "reason": "" if status == 200 else f"http_{status}",
    }


# --------------------------------------------------------------------- provider gate
def check_provider_sample(provider, businesses, *, head=None) -> list:
    """Resolve + HEAD one provider image per business.

    For each {id, lat, lon}: provider.search() -> resolve the first record's URL
    (provider-agnostically, see resolved_url) -> HEAD it. Rows: {id, url, status, ok,
    reason}. `reason` distinguishes coverage gaps (`no_image_found`) and malformed
    records (`no_url`) from live HTTP failures (`http_<status>`), so a failing gate is
    diagnosable.
    """
    head = head or _default_head
    out = []
    for b in businesses:
        eid = b.get("id")
        imgs = provider.search(b.get("lat"), b.get("lon"))
        if not imgs:
            out.append({"id": eid, "url": None, "status": None,
                        "ok": False, "reason": "no_image_found"})
            continue
        url = resolved_url(imgs[0])
        if not url:
            out.append({"id": eid, "url": None, "status": None,
                        "ok": False, "reason": "no_url"})
            continue
        out.append({"id": eid, **_probe(url, head)})
    return out


# --------------------------------------------------------------------------- r2 gate
def check_r2_urls(entity_ids, *, variant: str = "card", head=None,
                  public_base: str = None) -> list:
    """Rebuild the served R2 custom-domain URL for each entity_id + HEAD it.

    `variant` picks which ladder rung to probe (card = the one the app shows first).
    `public_base` overrides R2_PUBLIC_BASE (tests inject it so no env is needed).
    """
    head = head or _default_head
    out = []
    for eid in entity_ids:
        key = r2_store.variant_key(eid, variant)
        url = r2_store.public_url(key, public_base)
        out.append({"id": eid, **_probe(url, head)})
    return out


# ------------------------------------------------------------------------- aggregate
def summarize(results) -> dict:
    """Roll up rows -> {total, ok, failed, failures:[ids]}."""
    ok = [r for r in results if r.get("ok")]
    failed = [r for r in results if not r.get("ok")]
    return {
        "total": len(results),
        "ok": len(ok),
        "failed": len(failed),
        "failures": [r.get("id") for r in failed],
    }


def all_passed(results) -> bool:
    """True iff there is at least one checked row and every row is ok.

    Empty is NOT a pass — nothing was validated, so the seed must stay gated.
    """
    return bool(results) and all(r.get("ok") for r in results)


# ------------------------------------------------------------------------------- CLI
_PROVIDERS = {
    "mapillary": ("mapillary_images", "MapillaryProvider"),
    "kartaview": ("kartaview_images", "KartaViewProvider"),
    "panoramax": ("panoramax_images", "PanoramaxProvider"),
}


def _load_provider(name):  # pragma: no cover - thin import shim, exercised at go-live
    mod_name, cls_name = _PROVIDERS[name]
    mod = __import__(mod_name)
    return getattr(mod, cls_name)()


def _read_jsonl(path):  # pragma: no cover - go-live I/O
    import json
    rows = []
    with open(path, encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if line:
                rows.append(json.loads(line))
    return rows


def _read_ids(path):  # pragma: no cover - go-live I/O
    with open(path, encoding="utf-8") as fh:
        return [ln.strip() for ln in fh if ln.strip()]


def main():  # pragma: no cover - operator entry point, run on the worker host
    parser = argparse.ArgumentParser(
        description="Dry-run reachability gate for the street-image seed (no spend).")
    parser.add_argument("--mode", choices=("provider", "r2"), required=True,
                        help="provider = resolve+HEAD source images; r2 = HEAD served R2 urls")
    parser.add_argument("--provider", choices=tuple(_PROVIDERS), default="mapillary",
                        help="provider adapter for --mode provider (default: mapillary)")
    parser.add_argument("--input", help="JSONL of {id,lat,lon} businesses (--mode provider)")
    parser.add_argument("--ids", help="file of rehosted entity_ids, one per line (--mode r2)")
    parser.add_argument("--variant", default="card", help="R2 ladder variant to probe (--mode r2)")
    args = parser.parse_args()

    if args.mode == "provider":
        if not args.input:
            raise SystemExit("validate: --mode provider needs --input <businesses.jsonl>")
        results = check_provider_sample(_load_provider(args.provider),
                                        _read_jsonl(args.input))
    else:
        if not args.ids:
            raise SystemExit("validate: --mode r2 needs --ids <entity_ids.txt>")
        if not r2_store.PUBLIC_BASE:
            raise SystemExit("validate: R2_PUBLIC_BASE is not set in py/.env "
                             "(would build path-only urls that never resolve)")
        results = check_r2_urls(_read_ids(args.ids), variant=args.variant)

    s = summarize(results)
    for r in results:
        mark = "OK " if r["ok"] else "FAIL"
        print(f"  [{mark}] {r.get('id')}  {r.get('reason') or r.get('status')}  {r.get('url') or ''}")
    print(f"validate({args.mode}): {s['ok']}/{s['total']} ok, {s['failed']} failed")
    if not all_passed(results):
        raise SystemExit(1)  # keep --write gated


if __name__ == "__main__":  # pragma: no cover
    main()

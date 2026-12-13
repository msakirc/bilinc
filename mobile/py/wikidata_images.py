#!/usr/bin/env python3
"""Wikidata P18 (place / notable-entity image) -> Commons hotlink enrichment.

LOW yield by design: only landmarks, malls and chains carry a Wikidata QID — the
Turkish long tail (kebapçı / berber / eczane) has no Wikidata entity, so expect a
<1% hit rate. Cheap to run (one batched SPARQL call per N QIDs, zero storage —
images are hotlinked), but DO NOT block launch on it.

Inputs are QIDs already present on scraped POIs (e.g. OSM `brand:wikidata` /
`operator:wikidata`, surfaced as `public.brand_wikidata`). This module only does
the QID -> photo resolution; wiring it into a go-live enrichment pass (and the
`--write` gate) is the caller's job, matching the dry-run discipline in CATALOG.md.

Pure parse + an injectable `fetch` so it unit-tests offline. Reuses
`commons_media` for the https/SVG-raster/credit handling shared with P154 logos.
"""
import time

import commons_media as cm

WIKIDATA_SPARQL = "https://query.wikidata.org/sparql"
USER_AGENT = "BilincApp/1.0 (https://bilinc.app; image enrichment)"
BATCH = 200


def build_p18_query(qids) -> str:
    values = " ".join(f"wd:{q}" for q in qids)
    return (
        "SELECT ?item ?img WHERE { "
        f"VALUES ?item {{ {values} }} "
        "?item wdt:P18 ?img }"
    )


def parse_p18(sparql_json: dict, width: int = cm.DEFAULT_WIDTH) -> dict:
    """SPARQL JSON -> {qid: {"url", "attribution", "source"}}."""
    out = {}
    for b in (sparql_json or {}).get("results", {}).get("bindings", []):
        qid = b.get("item", {}).get("value", "").rsplit("/", 1)[-1]
        raw = b.get("img", {}).get("value", "")
        if not qid or not raw:
            continue
        url = cm.filepath_to_hotlink(raw, width=width)
        if not url:
            continue
        out[qid] = {
            "url": url,
            "attribution": cm.commons_attribution(raw),
            "source": "commons",
        }
    return out


def _default_fetch(query: str) -> dict:
    import requests
    resp = requests.get(
        WIKIDATA_SPARQL,
        params={"query": query, "format": "json"},
        headers={"User-Agent": USER_AGENT, "Accept": "application/sparql-results+json"},
        timeout=120,
    )
    resp.raise_for_status()
    return resp.json()


def resolve_images(qids, fetch=None, batch: int = BATCH,
                   width: int = cm.DEFAULT_WIDTH, sleep: float = 1.0) -> dict:
    """Resolve P18 images for a list of QIDs in batched SPARQL calls.

    `fetch(query) -> sparql_json` is injectable for tests; defaults to Wikidata.
    Returns {qid: {url, attribution, source}} for QIDs that have an image.
    """
    qids = [q for q in dict.fromkeys(qids) if q]  # dedupe, drop empties, keep order
    if not qids:
        return {}
    fetch = fetch or _default_fetch
    out = {}
    for i in range(0, len(qids), batch):
        chunk = qids[i:i + batch]
        out.update(parse_p18(fetch(build_p18_query(chunk)), width=width))
        if sleep and i + batch < len(qids):
            time.sleep(sleep)  # be nice to Wikidata between batches
    return out

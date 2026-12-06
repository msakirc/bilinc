#!/usr/bin/env python3
"""
Bilinç — Wikidata Works Fetcher (films + video games)

Opens the films / video-games review vertical the LEGAL way: Wikidata is CC0, so
it is the free, commercially-clean substitute for the grant-gated catalogues
(RAWG, TMDB, Icecat — see docs/commercial-grant-needed.md, all DORMANT). entity
type = `work` (same bucket as MusicBrainz), strong key = `wikidata` QID, so these
dedup cross-source against any Wikidata-keyed brand/work in merge-catalog.py.

Relevance / volume control: by default keep only works with a Turkish WIKIPEDIA
ARTICLE (tr.wikipedia sitelink) — the works the Turkish-language community actually
wrote about. The fetch is YEAR-BUCKETED so no single request trips WDQS's 60s server
timeout (which returns an HTTP-200 Java-error body that used to crash this run).
`--all` drops the tr filter (full corpus; paginates; heavy/best-effort).

Local-file pipeline native (post-2026-06-20 pivot): default summarises only;
`--local` emits normalised records to data/raw/wikidata-works.jsonl via
catalog_common. Dedup happens CENTRALLY in merge-catalog.py — NO matching here.

Data source: https://query.wikidata.org/sparql (CC0)
Access: public SPARQL endpoint, no auth (descriptive User-Agent required).

Usage:
    python wikidata-works.py                 # query + summarise, dry run
    python wikidata-works.py --local         # write data/raw/wikidata-works.jsonl
    python wikidata-works.py --all           # all works, not just Turkish-labelled
    python wikidata-works.py --kind film     # only films (default: film + game)
"""

import re
import sys
import json
import time
import logging
import datetime
import argparse

import requests

import catalog_common as cc

SOURCE = "wikidata-works"
WIKIDATA_SPARQL = "https://query.wikidata.org/sparql"
USER_AGENT = "BilinçApp/1.0 (https://bilinc.app; data import)"

# Wikidata "instance of" classes per work subtype.
WORK_CLASSES = {
    "film": "Q11424",        # film
    "game": "Q7889",         # video game
}

PAGE = 5000  # rows per SPARQL page when --all paginates

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s", datefmt="%H:%M:%S")
logger = logging.getLogger(SOURCE)

if sys.platform == "win32":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")


# SELECTION (default tr path): works with a Turkish WIKIPEDIA ARTICLE (sitelink), not merely
# a tr rdfs:label. Two reasons: (1) a sitelink means the Turkish-language community actually
# wrote about the work -> higher-quality, review-worthy set; (2) rdfs:label@tr exists for
# millions of items, and the label-service + OPTIONAL-P577 join over ALL films blew WDQS's
# 60s server timeout -> HTTP-200 with a Java stack-trace body (the crash this file used to
# die on). See run_sparql for how that non-JSON-200 is now caught + retried.
_SITELINK = "?a schema:about ?item ; schema:isPartOf <https://tr.wikipedia.org/> ."

# The fetch is YEAR-BUCKETED (FILTER on YEAR(P577)) so every request is bounded and needs
# neither ORDER BY (empirically 504s -- forces full materialization of the film set) nor
# GROUP BY (hangs past a 180s client read timeout). Python dedups by QID + keeps the min year.
QUERY_BUCKET = """
SELECT ?item ?itemLabel ?pub WHERE {{
  ?item wdt:P31 wd:{qclass} .
  {sitelink}
  ?item rdfs:label ?itemLabel . FILTER(LANG(?itemLabel) = "tr")
  ?item wdt:P577 ?pub . FILTER(YEAR(?pub) >= {y0} && YEAR(?pub) <= {y1})
}}
"""

# Notable works can lack a publication date (P577); they are invisible to the year buckets,
# so one extra bounded query sweeps the date-less remainder.
QUERY_NODATE = """
SELECT ?item ?itemLabel WHERE {{
  ?item wdt:P31 wd:{qclass} .
  {sitelink}
  ?item rdfs:label ?itemLabel . FILTER(LANG(?itemLabel) = "tr")
  FILTER NOT EXISTS {{ ?item wdt:P577 ?anypub }}
}}
"""

# --all (opt-in): the FULL corpus regardless of language, paginated. Kept as-is (heavy; the
# label-service + ORDER BY can still time out on the public endpoint) but now fail-soft --
# a timed-out page stops pagination with a warning instead of crashing. Not used by the
# default --local build path.
QUERY_ALL_PAGE = """
SELECT DISTINCT ?item ?itemLabel (YEAR(?pub) AS ?year) WHERE {{
  ?item wdt:P31 wd:{qclass} .
  OPTIONAL {{ ?item wdt:P577 ?pub }}
  SERVICE wikibase:label {{ bd:serviceParam wikibase:language "tr,en". }}
}}
ORDER BY ?item
LIMIT {lim} OFFSET {off}
"""


def year_buckets(step: int = 5, start: int = 1900):
    """Yield (y0, y1) inclusive year windows covering ALL dated works up to next year.

    The first window is open-below (1 .. start-1) as a single bounded query so early/
    edge-dated works (e.g. 1888-1899 cinema) aren't silently dropped between the bucket
    floor and the date-less sweep (which excludes every P577-bearing item). It's sparse,
    so one extra request covers the whole pre-`start` tail; windows then tile forward.
    """
    end = datetime.datetime.now().year + 1
    yield (1, start - 1)
    y = start
    while y <= end:
        yield (y, min(y + step - 1, end))
        y += step


def wikidata_id(uri: str) -> str:
    return uri.rsplit("/", 1)[-1]


class SparqlError(RuntimeError):
    """A SPARQL request failed after all TRANSIENT retries (429 / 5xx / network / timeout)."""


class SparqlTooHeavy(RuntimeError):
    """The endpoint returned a 200 that was non-JSON or truncated, or cut the stream mid-body.

    This means the query is too heavy for the public endpoint's 60s / response-size limits.
    Retrying the SAME query just re-truncates, so run_sparql does NOT retry it -- the caller
    SPLITS the year window into smaller ranges (fewer rows per request) and retries those.
    """


# Signatures of WDQS's HTTP-200 *error* body: on a hard query timeout the endpoint returns
# 200 with a Java exception dump (not JSON). The old status-only check let this straight into
# json.loads, which crashed the whole run on the first bad response.
_SERVER_ERROR_SIGNATURES = ("java.util.concurrent", "TimeoutException", "QueryTimeout", "at java.lang.Thread")


def run_sparql(query: str, *, retries: int = 5) -> list:
    """Return results.bindings; retry TRANSIENT failures, raise on persistent ones.

    Two failure classes, handled differently:
      * TRANSIENT (429 / 5xx / network / read-timeout) -> retry with backoff; 429 HONOURS
        Retry-After (a short fixed backoff just re-429s inside the same rate window).
        Raises SparqlError after `retries`.
      * TOO-HEAVY (HTTP-200 Java-error body, truncated JSON, or a mid-stream cut) -> raise
        SparqlTooHeavy IMMEDIATELY (no retry); the caller splits the query smaller.
    """
    last = None
    for attempt in range(1, retries + 1):
        retry_after = None
        try:
            resp = requests.get(
                WIKIDATA_SPARQL,
                params={"query": query, "format": "json"},
                headers={"User-Agent": USER_AGENT, "Accept": "application/sparql-results+json"},
                timeout=180,
            )
            if resp.status_code == 429:
                ra = (resp.headers.get("Retry-After") or "").strip()
                retry_after = int(ra) if ra.isdigit() else None  # seconds; header may be absent
                raise SparqlError("HTTP 429 Too Many Requests")
            if resp.status_code in (500, 502, 503, 504):
                raise SparqlError(f"HTTP {resp.status_code} {resp.reason}")
            resp.raise_for_status()
            text = resp.text
            if "json" not in resp.headers.get("Content-Type", "").lower() \
                    or any(sig in text for sig in _SERVER_ERROR_SIGNATURES):
                raise SparqlTooHeavy("HTTP 200 non-JSON/server-error body (query too heavy / timed out)")
            try:
                # strict=False: Wikidata labels occasionally carry raw control chars.
                data = json.loads(text, strict=False)
            except json.JSONDecodeError as e:
                raise SparqlTooHeavy(f"truncated JSON @char {e.pos} ({e.msg})") from e
            return data.get("results", {}).get("bindings", [])
        except SparqlTooHeavy:
            raise  # don't retry the same heavy query -- caller splits it
        except requests.exceptions.ChunkedEncodingError as e:
            raise SparqlTooHeavy(f"stream cut mid-response ({e})") from e  # heavy-body cut -> split
        except (SparqlError, requests.RequestException) as e:
            last = e
            if attempt == retries:
                break
            # Honour Retry-After on 429; else exponential backoff capped at 120s.
            wait = retry_after if retry_after is not None else min(5 * (2 ** (attempt - 1)), 120)
            logger.warning(f"  SPARQL attempt {attempt}/{retries} failed ({e}); retry in {wait}s")
            time.sleep(wait)
    raise SparqlError(str(last))


def _binding_year(r: dict):
    """Extract an int year from a binding's `?year` (YEAR-cast, --all path) or `?pub`
    (raw xsd:dateTime, tr bucket path), or None."""
    v = (r.get("year", {}) or {}).get("value")
    if v and v.lstrip("-").isdigit():
        return int(v)
    pub = (r.get("pub", {}) or {}).get("value")
    if pub:
        m = re.match(r"-?\d+", pub)  # leading (possibly BCE) year of "2010-05-01T..."
        if m:
            try:
                return int(m.group(0))
            except ValueError:
                return None
    return None


def fetch_kind(subtype: str, qclass: str, keep_all: bool) -> dict:
    """Return {qid: {name, year, subtype}} for one work subtype. Dedups by QID,
    keeping the earliest publication year when multiple are present.

    Every request is FAIL-SOFT: a bucket/page that the flaky public endpoint can't serve
    (after run_sparql's retries) is logged and skipped, never crashing the whole run --
    partial coverage of one subtype must not lose the others.
    """
    out: dict = {}

    def _ingest(rows):
        for r in rows:
            qid = wikidata_id(r["item"]["value"])
            name = (r.get("itemLabel", {}).get("value") or "").strip()
            if len(name) < 2 or name == qid:  # unlabelled item — skip
                continue
            year = _binding_year(r)
            prev = out.get(qid)
            if prev is None:
                out[qid] = {"name": name, "year": year, "subtype": subtype}
            elif year and (prev["year"] is None or year < prev["year"]):
                prev["year"] = year

    if keep_all:
        off = 0
        while True:
            try:
                page = run_sparql(QUERY_ALL_PAGE.format(qclass=qclass, lim=PAGE, off=off))
            except (SparqlError, SparqlTooHeavy) as e:
                logger.warning(f"  {subtype} all@{off}: {e} — stopping pagination")
                break
            _ingest(page)
            logger.info(f"  {subtype}: +{len(page)} (offset {off}), {len(out)} total")
            if len(page) < PAGE:
                break
            off += PAGE
            time.sleep(1)  # be polite to the public endpoint
        return out

    # Default tr path: year-bucketed sitelink sweep + a date-less sweep. A window the public
    # endpoint truncates (too heavy) is SPLIT into halves and retried, down to a single year,
    # so dense decades still load instead of being dropped whole.
    def _sweep(y0, y1, depth=0):
        try:
            _ingest(run_sparql(QUERY_BUCKET.format(qclass=qclass, sitelink=_SITELINK, y0=y0, y1=y1)))
        except SparqlTooHeavy as e:
            if y1 > y0 and depth < 8:
                mid = (y0 + y1) // 2
                logger.warning(f"  {subtype} {y0}-{y1}: {e} — splitting {y0}-{mid} / {mid + 1}-{y1}")
                _sweep(y0, mid, depth + 1)
                _sweep(mid + 1, y1, depth + 1)
            else:
                logger.warning(f"  {subtype} {y0}-{y1}: too heavy at min window / max split depth — skipped")
        except SparqlError as e:
            logger.warning(f"  {subtype} {y0}-{y1}: {e} — skipped")
        time.sleep(1)

    for (y0, y1) in year_buckets():
        _sweep(y0, y1)
    try:
        _ingest(run_sparql(QUERY_NODATE.format(qclass=qclass, sitelink=_SITELINK)))
    except (SparqlError, SparqlTooHeavy) as e:  # no year to split on -> skip
        logger.warning(f"  {subtype} no-date: {e} — skipped")
    logger.info(f"  {subtype}: {len(out)} works (tr.wikipedia sitelink)")
    return out


def to_records(items: dict) -> list[dict]:
    records = []
    for qid, it in items.items():
        attrs = {"subtype": it["subtype"]}
        if it["year"]:
            attrs["year"] = it["year"]
        records.append(cc.make_record(
            entity_type=cc.ENTITY_WORK,
            source=SOURCE,
            source_id=f"wd:{qid}",
            name=it["name"],
            keys={"wikidata": qid},
            attrs=attrs,
        ))
    return records


def main():
    parser = argparse.ArgumentParser(description="Wikidata Works Fetcher (films + video games)")
    parser.add_argument("--local", action="store_true", help="Write data/raw/wikidata-works.jsonl")
    parser.add_argument("--all", action="store_true", help="All works, not just Turkish-labelled (paginates)")
    parser.add_argument("--kind", choices=list(WORK_CLASSES), help="Limit to one subtype (default: all)")
    args = parser.parse_args()

    kinds = [args.kind] if args.kind else list(WORK_CLASSES)
    merged = {}
    for subtype in kinds:
        logger.info(f"Querying {subtype}...")
        merged.update(fetch_kind(subtype, WORK_CLASSES[subtype], keep_all=args.all))

    by_type = {}
    for it in merged.values():
        by_type[it["subtype"]] = by_type.get(it["subtype"], 0) + 1
    logger.info(f"Total works: {len(merged)} | by subtype: {by_type}")

    if args.local:
        records = to_records(merged)
        path = cc.write_records(SOURCE, records)
        logger.info(f"Wrote {len(records)} records -> {path}")
    else:
        for qid, it in list(merged.items())[:15]:
            logger.info(f"  {qid}  {it['name']} ({it['year'] or '?'}) [{it['subtype']}]")
        logger.info("Run with --local to write data/raw/wikidata-works.jsonl")


if __name__ == "__main__":
    main()

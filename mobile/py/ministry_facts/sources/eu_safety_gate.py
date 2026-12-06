"""EU Safety Gate (RAPEX) weekly-report alerts, filtered to Türkiye-origin products.

REVIVED 2026-07-21. The old JSON API (`/public/api/notifications/`) is dead (404) and the
SPA's live JSON endpoints sit behind an OWASP/Dynatrace WAF (owasp=1 challenge HTML). But the
WEEKLY-REPORT XML EXPORT is fully open — no `/public` prefix, no WAF, no auth, clean XML:

  LIST   GET /api/download/weeklyReport/list/xml/2005
         -> <Safety-Gate><weeklyReport>* : <reference> (Report-YYYY-WW), <publicationDate>
            (dd/mm/yyyy) and a per-report detail <URL> carrying the numeric report id.
  DETAIL GET /api/download/weeklyReport/detail/xml/<ID>?language=en&search=WEB_REPORT|:|<ID>,
         -> <Safety-Gate><report_date/><notifications>* : each alert carries <brand>,
            <product>, <barcode>, <riskType>, <danger>, <countryOfOrigin>, <caseNumber>.

We walk the report list newest-first (it is chronological), stop once a report predates the
`since` watermark, fetch each report's detail XML, keep only countryOfOrigin == Türkiye, and
map to a MinistryEntry. GOTCHAS: the `2005` / `language=2005` in the LIST url is the API's
internal report_language token, NOT a year; the DETAIL call needs `language=en` (language=2005
there 400s via the WAF). `search=WEB_REPORT|:|<ID>,` must be single-encoded — pass it via the
requests `params=` dict, not a pre-encoded string (double-encoding the %7C → 400).

`pages` caps how many recent weekly reports to pull per run (default 20 ≈ 5 months); the
per-source watermark makes daily runs incremental. The zero-fetch guard still protects against
future drift. Override the host with env SAFETYGATE_API; a local ministry_facts_data/
safetygate-raw.xml (the LIST xml) overrides the network for offline replay.
"""
import os
import re
import logging
import xml.etree.ElementTree as ET
from pathlib import Path
from collections.abc import Iterator

import requests
from ministry_facts.sources.base import Source
from ministry_facts.core.models import MinistryEntry, normalize_gtin

logger = logging.getLogger("ministry.eu")

# Download host (NOT the /public/api SPA endpoints — those are WAF-guarded). Env-overridable.
API_BASE = os.environ.get("SAFETYGATE_API", "https://ec.europa.eu/safety-gate-alerts").rstrip("/")
LIST_PATH = "/api/download/weeklyReport/list/xml/2005"
_UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                     "(KHTML, like Gecko) Chrome/126.0 Safari/537.36",
       "Accept": "application/xml, text/xml, */*"}
RAW_FILE = Path(__file__).resolve().parents[1] / "ministry_facts_data" / "safetygate-raw.xml"


def _is_turkey(text: str) -> bool:
    t = (text or "").strip().lower()
    if t == "tr":  # ISO 3166 alpha-2, exact (never substring — 'tr' is in too many words)
        return True
    return any(k in t for k in ("türkiye", "turkiye", "turkey"))


def _iso_date(dmy: str) -> str | None:
    """'17/07/2026' -> '2026-07-17'; passthrough an already-ISO date; else None."""
    dmy = (dmy or "").strip()
    m = re.match(r"^(\d{2})/(\d{2})/(\d{4})$", dmy)
    if m:
        return f"{m.group(3)}-{m.group(2)}-{m.group(1)}"
    if re.match(r"^\d{4}-\d{2}-\d{2}", dmy):
        return dmy[:10]
    return None


# Safety Gate <riskType> is a controlled vocabulary, but the whole export is English
# (Türkiye isn't an EU language and the DETAIL call is language=en). Map each risk token
# to a Turkish phrase so the built fact statement reads Turkish. Substring + ordered so
# variant / slash-joined values still resolve; unknown -> generic Turkish, never English.
# The brand/product name is deliberately kept as-is (proper names, like the TR sources).
# Order matters: within one risk token the FIRST matching key wins, so more specific
# hazards must precede the broad catch-alls (e.g. "hearing"/"sight"/"health" before the
# last-resort "damage"; "Damage to hearing" must map to hearing, not property-damage).
_RISK_TR: list[tuple[str, str]] = [
    ("electric", "Elektrik çarpması riski"),
    ("chemical", "Kimyasal risk"),
    ("microbiolog", "Mikrobiyolojik risk"),
    ("strangulation", "Boğulma (asılma) riski"),
    ("choking", "Boğulma riski (küçük parçalar)"),
    ("suffocation", "Nefessiz kalma riski"),
    ("drowning", "Suda boğulma riski"),
    ("trap", "Sıkışma riski"),          # entrapment / trapping
    ("fire", "Yangın riski"),
    ("burn", "Yanık riski"),
    ("cut", "Kesik riski"),
    ("hearing", "İşitme hasarı riski"),
    ("sight", "Görme hasarı riski"),
    ("noise", "Gürültü riski"),
    ("environment", "Çevresel risk"),
    ("injur", "Yaralanma riski"),
    ("health", "Sağlık riski"),
    ("damage", "Maddi hasar riski"),    # last-resort: property/material damage only if nothing more specific matched
]
_RISK_TR_DEFAULT = "Güvenli olmayan ürün"


def risk_type_tr(risk_type: str) -> str:
    """Map a Safety Gate <riskType> to a Turkish violation phrase.

    Splits a multi-risk value on /,; and maps each token IN SOURCE ORDER (the authority
    lists the primary risk first — don't reorder), first matching key per token wins.
    Unique phrases joined by ' / '; unknown/empty -> generic Turkish (never English)."""
    tokens = [tok for tok in re.split(r"[/,;]", risk_type or "") if tok.strip()]
    out: list[str] = []
    for tok in tokens:
        tl = tok.lower()
        for key, tr in _RISK_TR:
            if key in tl:
                if tr not in out:
                    out.append(tr)
                break
    return " / ".join(out) if out else _RISK_TR_DEFAULT


def _first_gtin(barcode: str) -> str | None:
    """A <barcode> may carry several codes (space/comma/;/newline-separated). Take the first
    token that cleans to a valid GTIN; a run-together blob (no separator) normalizes to None."""
    for tok in re.split(r"[\s,;/|]+", (barcode or "").strip()):
        g = normalize_gtin(tok)
        if g:
            return g
    return None


def normalize_to_entry(raw: dict, turkey_only: bool = True) -> MinistryEntry | None:
    """Map ONE parsed weekly-report notification (flat dict of its XML child tags) to a
    MinistryEntry, or None if it is not a usable Türkiye-origin product alert."""
    origin = raw.get("countryOfOrigin") or raw.get("origin") or ""
    if turkey_only and not _is_turkey(origin):
        return None
    brand = (raw.get("brand") or "").strip()
    product = (raw.get("product") or raw.get("name") or "").strip()
    if not brand and not product:
        return None
    risk = (raw.get("riskType") or raw.get("category") or "").strip()
    # violation must be Turkish -> derive it from the (English) riskType, NOT the raw
    # English <danger>. category_hint keeps the raw English risk for category.py._eu_risk.
    violation = risk_type_tr(risk)
    alert_id = (raw.get("caseNumber") or raw.get("id") or "").strip()
    announced = _iso_date(raw.get("report_date") or raw.get("publicationDate") or "")
    gtin = _first_gtin(raw.get("barcode") or raw.get("gtin") or raw.get("ean") or "")
    return MinistryEntry(
        source="eu_safety_gate",
        firma=(brand or product)[:255],
        marka=(brand or None),
        urun=(product or None),
        violation=str(violation)[:900],
        category_hint=risk,
        province=None, district=None, batch=None,
        announced_at=announced,
        source_url=(raw.get("reference") or "https://ec.europa.eu/safety-gate-alerts").strip(),
        # Persist the source fields (riskType/danger/brand/product) into fact_sources.raw_json
        # so a future statement rebuild / audit can recompute WITHOUT re-scraping. Previously
        # only alert_id+origin were kept, which made any offline backfill impossible.
        raw={"alert_id": alert_id, "origin": origin, "riskType": risk,
             "danger": (raw.get("danger") or "").strip(), "brand": brand, "product": product},
        gtin=gtin,
    )


# --- pure XML parsers (network-free, unit-tested against fixtures) -----------------------

def _text(elem, tag) -> str:
    c = elem.find(tag)
    return (c.text or "").strip() if c is not None and c.text else ""


def parse_report_list(xml: str) -> list[tuple[str, str]]:
    """LIST xml -> [(report_id, publication_date_iso)], in document order (newest-first)."""
    out = []
    root = ET.fromstring(xml)
    for wr in root.findall("weeklyReport"):
        m = re.search(r"/detail/xml/(\d+)", _text(wr, "URL"))
        if not m:
            continue
        out.append((m.group(1), _iso_date(_text(wr, "publicationDate")) or ""))
    return out


def parse_report_detail(xml: str) -> tuple[str, list[dict]]:
    """DETAIL xml -> (report_date_iso, [notification flat dicts])."""
    root = ET.fromstring(xml)
    report_date = _iso_date(_text(root, "report_date")) or ""
    notes = [{c.tag: (c.text or "").strip() for c in n if c.tag}
             for n in root.findall("notifications")]
    return report_date, notes


# --- network wrappers -------------------------------------------------------------------

def _fetch_xml(path: str, **params) -> str:
    r = requests.get(API_BASE + path, headers=_UA, params=params or None, timeout=90)
    r.raise_for_status()
    return r.text


def _report_list() -> list[tuple[str, str]]:
    if RAW_FILE.exists():
        logger.info(f"Using local {RAW_FILE.name}")
        return parse_report_list(RAW_FILE.read_text(encoding="utf-8"))
    return parse_report_list(_fetch_xml(LIST_PATH))


def _report_notifications(report_id: str) -> tuple[str, list[dict]]:
    xml = _fetch_xml(f"/api/download/weeklyReport/detail/xml/{report_id}",
                     language="en", search=f"WEB_REPORT|:|{report_id},")
    return parse_report_detail(xml)


class EuSafetyGateSource(Source):
    name = "eu"

    def __init__(self, pages: int | None = None):
        # max recent weekly reports to pull in one run (~1 report/week). Env-overridable
        # so a backfill can walk further back than the daily default without a code change
        # (e.g. SAFETYGATE_PAGES=40 to recover a multi-month backlog).
        self.pages = pages if pages is not None else int(os.environ.get("SAFETYGATE_PAGES", "20"))

    def fetch(self, since: str | None = None) -> Iterator[MinistryEntry]:
        seen = set()
        pulled = 0
        for report_id, pub_iso in _report_list():
            if self.pages and pulled >= self.pages:
                break
            # The list is chronological (newest-first): once a report predates `since`,
            # every older one does too -> stop walking.
            if since and pub_iso and pub_iso < since:
                break
            try:
                report_date, notes = _report_notifications(report_id)
            except Exception as e:
                logger.warning(f"report {report_id} detail failed: {e}")
                continue
            pulled += 1
            for raw in notes:
                raw.setdefault("report_date", report_date or pub_iso)
                e = normalize_to_entry(raw)
                if not e:
                    continue
                aid = e.raw.get("alert_id") or (e.marka, e.urun, e.announced_at)
                if aid in seen:
                    continue
                seen.add(aid)
                if since and e.announced_at and e.announced_at[:10] < since:
                    continue
                yield e

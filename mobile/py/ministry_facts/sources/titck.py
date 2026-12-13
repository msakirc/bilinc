"""TİTCK güvensiz ürün dinamikmodul HTML tables (113 kozmetik, 122 biyosidal, 124 cihaz)."""
import re
import logging
from collections.abc import Iterator

import requests
from bs4 import BeautifulSoup

from ministry_facts.sources.base import Source, SchemaError
from ministry_facts.core.models import MinistryEntry, normalize_gtin
from ministry_facts.core import http

logger = logging.getLogger("ministry.titck")
BASE = "https://www.titck.gov.tr"

MODULES = {
    "titck:113": "/dinamikmodul/113",   # kozmetik
    "titck:122": "/dinamikmodul/122",   # biyosidal
    "titck:124": "/dinamikmodul/124",   # tıbbi cihaz
}

# Order matters: more specific firm-keys ("ürün sahibi") must precede the
# generic "ürün" so a header like "Firma/Ürün Sahibi Adı" maps to firma.
_HEADER_MAP = {
    "firma": "firma", "ürün sahibi": "firma", "ürün sahibi adı": "firma",
    "unvan": "firma", "ithalatçı": "firma",
    "ürün": "urun", "ürün tanımı": "urun", "ürün adı": "urun",
    "lot": "batch", "seri": "batch", "barkod": "batch",
    "gerekçe": "violation", "güvensizlik": "violation",
    "neden": "violation", "yaptırım": "violation",
    "tarih": "date",
}


# TİTCK lists the product barcode inline in the cell text (e.g.
# "8807779000970 Barkod numaralı ...") rather than in its own column. Pulling it
# out and cleaning it to a GTIN lets these cosmetics hit CatalogMatcher's exact
# GTIN tier instead of relying on a brittle name match.
_BARCODE_RE = re.compile(r"(\d{8,14})\s*Barkod|Barkod[^0-9]{0,12}(\d{8,14})", re.IGNORECASE)
_DIGITS_RE = re.compile(r"\b(\d{12,14})\b")


def extract_gtin(text: str | None) -> str | None:
    """Best-effort barcode -> GTIN from free cell text. A number explicitly
    labelled 'Barkod' (either order) wins; otherwise a checksum-valid 12-14 digit
    run. normalize_gtin rejects lot/SKT noise and bad check digits, so a non-GTIN
    number returns None."""
    if not text:
        return None
    for m in _BARCODE_RE.finditer(text):
        g = normalize_gtin(m.group(1) or m.group(2))
        if g:
            return g
    for m in _DIGITS_RE.finditer(text):
        g = normalize_gtin(m.group(1))
        if g:
            return g
    return None


# Barkod label tokens that surround/precede the digit-run in product cells,
# e.g. "Barkod Numaralı", "Barkod No:", "Barkod:". Matched case-insensitively;
# the optional "no"/"numaralı" qualifier and trailing colon are all consumed.
_BARCODE_LABEL_RE = re.compile(
    r"\bBarkod(?:\s*(?:numaral[ıi]|no))?\s*:?", re.IGNORECASE
)
# Standalone barcode digit-run (length 8-14) left behind after the label drops.
_BARCODE_NUM_RE = re.compile(r"\b\d{8,14}\b")
# Leftover separators at either end after the label/number are stripped.
_EDGE_JUNK_RE = re.compile(r"^[\s\-:,]+|[\s\-:,]+$")


def _clean_product_name(text: str | None) -> str | None:
    """Strip inline barcode noise from a TİTCK product cell.

    Removes the "Barkod"/"Barkod No"/"Barkod Numaralı"/"Barkod:" label (either
    order relative to the digits) and the 8-14 digit barcode run, then collapses
    whitespace (incl. NBSP) and trims leftover " - ", ":", "," separators.
    Returns None if nothing meaningful remains. The barcode itself is preserved
    separately via extract_gtin -- this only touches the human-readable name."""
    if not text:
        return None
    cleaned = _BARCODE_LABEL_RE.sub(" ", text)
    cleaned = _BARCODE_NUM_RE.sub(" ", cleaned)
    cleaned = cleaned.replace("\xa0", " ")
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    cleaned = _EDGE_JUNK_RE.sub("", cleaned).strip()
    return cleaned or None


def _classify_headers(header_cells: list[str]) -> dict[int, str]:
    mapping = {}
    for idx, h in enumerate(header_cells):
        hl = h.strip().lower()
        for kw, field in _HEADER_MAP.items():
            if kw in hl:
                mapping[idx] = field
                break
    return mapping


def parse_table(html: str, source: str) -> Iterator[MinistryEntry]:
    soup = BeautifulSoup(html, "html.parser")
    table = soup.find("table")
    if not table:
        return

    # Headers: prefer <thead>, fall back to the first row.
    thead = table.find("thead")
    if thead and thead.find("tr"):
        header_row = thead.find("tr")
        header_cells = header_row.find_all(["th", "td"])
    else:
        rows = table.find_all("tr")
        if not rows:
            return
        header_row = rows[0]
        header_cells = header_row.find_all(["th", "td"])

    headers = [c.get_text(" ", strip=True) for c in header_cells]
    colmap = _classify_headers(headers)

    # Data rows: prefer <tbody>, else every <tr> after the header row.
    tbody = table.find("tbody")
    if tbody:
        data_rows = tbody.find_all("tr")
    else:
        data_rows = [tr for tr in table.find_all("tr") if tr is not header_row]

    # Schema-drift guard: a header row exists but no known column matched, so
    # every data row would silently yield no firma -> 0 entries. That is column
    # drift, not an empty source. Raise loudly (unless there were no data rows
    # to begin with -- a legitimately empty table is fine).
    if not colmap and data_rows:
        raise SchemaError("titck header drift: no known columns")

    src_url = f"{BASE}{MODULES.get(source, '')}"

    for tr in data_rows:
        cells = [c.get_text(" ", strip=True) for c in tr.find_all("td")]
        if not cells:
            continue
        fields = {colmap[i]: cells[i] for i in range(len(cells)) if i in colmap}
        firma = fields.get("firma", "")
        if not firma:
            continue
        yield MinistryEntry(
            source=source, firma=firma, marka=None,
            urun=_clean_product_name(fields.get("urun")),
            violation=fields.get("violation") or "Güvensiz ürün",
            category_hint=source, province=None, district=None,
            batch=fields.get("batch") or None,
            announced_at=_to_iso(fields.get("date")),
            source_url=src_url,
            raw=dict(zip(headers, cells)),
            gtin=extract_gtin(" ".join(cells)),
        )


def _to_iso(d: str | None) -> str | None:
    if not d:
        return None
    parts = d.strip().replace("/", ".").split(".")
    if len(parts) == 3 and len(parts[2]) == 4:  # DD.MM.YYYY
        return f"{parts[2]}-{parts[1].zfill(2)}-{parts[0].zfill(2)}"
    return None


class TitckSource(Source):
    name = "titck"

    def fetch(self, since: str | None = None) -> Iterator[MinistryEntry]:
        for source, path in MODULES.items():
            try:
                resp = http.get(
                    f"{BASE}{path}",
                    headers={"User-Agent": "Mozilla/5.0"},
                    timeout=60,
                )
            except Exception as e:
                logger.error(f"{source} fetch failed: {e}")
                continue
            # A2: parse_table runs OUTSIDE the network try/except, so a
            # SchemaError (header drift) propagates loudly instead of being
            # swallowed as a per-module fetch failure.
            for entry in parse_table(resp.text, source):
                if since and entry.announced_at and entry.announced_at[:10] < since:
                    continue
                yield entry

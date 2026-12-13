"""Normalized cross-source entry + idempotency keys."""
import re
import hashlib
from dataclasses import dataclass, field
from ministry_facts.core.slugify import slugify

# Company-form noise stripped when deriving a stable firm key for source_id/matching.
_SUFFIXES = re.compile(
    r'\b(san|tic|ltd|sti|şti|a\.?ş|aş|ve|inc|paz|ith|ihr|koll|kom)\b\.?',
    re.IGNORECASE)


def normalize_name(name: str | None) -> str:
    """Normalized comparison key: company-form words stripped, TR-folded slug."""
    return slugify(_SUFFIXES.sub(' ', name or ''))


def normalize_gtin(value) -> str | None:
    """Clean a raw barcode to a GTIN-8/12/13/14 string, or None if unusable.

    Delegates to the catalog's single gtin rule (catalog_common) so a ministry
    entry's gtin matches the catalog strong-key index it is looked up against --
    if the two normalizations diverged, exact lookups would silently miss. Also
    inherits the H2 fix: rejects "nan"/sentinel barcodes that would otherwise
    false-merge every barcodeless product into one entity.
    """
    import catalog_common as cc  # lazy: isolates the catalog coupling to this fn
    return cc._clean_key_value("gtin", value)


@dataclass
class MinistryEntry:
    source: str
    firma: str
    marka: str | None
    urun: str | None
    violation: str
    category_hint: str
    province: str | None
    district: str | None
    batch: str | None
    announced_at: str | None
    source_url: str
    raw: dict = field(default_factory=dict)
    gtin: str | None = None  # cleaned barcode (product strong key) when a source carries one

    def firm_key(self) -> str:
        """Stable slug of brand-or-firm with company-form words removed."""
        return normalize_name(self.marka or self.firma or "")

    def external_key(self) -> str:
        """Per-entry idempotency key for fact_sources."""
        if self.source == "gubis":
            return str(self.raw.get("BildirimNo", "")) or self._hash()
        if self.source == "eu_safety_gate":
            return str(self.raw.get("alert_id", "")) or self._hash()
        return self._hash()

    def _hash(self) -> str:
        parts = "|".join([
            self.firma or "", self.marka or "", self.urun or "",
            self.batch or "", self.announced_at or "",
        ])
        return hashlib.sha1(parts.encode("utf-8")).hexdigest()

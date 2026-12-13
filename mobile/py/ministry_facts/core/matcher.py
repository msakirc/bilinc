"""Match a ministry entry to an existing catalog listing (DynamoDB via Turso FTS)."""
import logging
from ministry_facts.core.models import normalize_name
from ministry_facts.core.cities import province_to_code

logger = logging.getLogger("ministry.matcher")

_MIN_LEN = 3  # don't match on ultra-short normalized keys (false-positive risk)

# Generic business/category nouns carry no identity. Dropping them lets
# "Ülfet" attach to "Ülfet Gıda Sanayi", while still refusing to merge two
# unrelated firms that only share such a word ("Acme Gıda" vs "Zeta Gıda").
# (Company-form words -- san/tic/ltd/şti/a.ş/... -- are already stripped by
#  normalize_name, so they need not be repeated here.)
_GENERIC = {
    "gida", "sanayi", "ticaret", "urunleri", "urun", "kozmetik", "ilac",
    "saglik", "group", "grup", "holding", "market", "magaza", "limited",
    "sirketi", "sirket", "anonim", "kollektif", "ithalat", "ihracat",
    "pazarlama", "uretim", "dis", "company", "co", "gmbh",
}
_DISTINCTIVE_MIN = 5  # a lone shared token must be this long to justify a merge


def _sig_tokens(name) -> set[str]:
    """Identity-bearing tokens of a name: TR-folded, company-form + generic
    nouns removed, sub-2-char fragments dropped."""
    return {t for t in normalize_name(name).split("-")
            if len(t) >= 2 and t not in _GENERIC}


def _sig_match(want_sig: set[str], cand_name: str) -> bool:
    """Conservative fuzzy match used only after exact fails. One significant-token
    set must equal or be a subset of the other (no partial drift), and the smaller
    set must be distinctive: >=2 tokens, or a single token >= _DISTINCTIVE_MIN."""
    csig = _sig_tokens(cand_name)
    if not csig:
        return False
    if want_sig == csig or csig <= want_sig:
        smaller = csig if csig <= want_sig else want_sig
    elif want_sig <= csig:
        smaller = want_sig
    else:
        return False
    return len(smaller) >= 2 or any(len(t) >= _DISTINCTIVE_MIN for t in smaller)


class CatalogMatcher:
    def __init__(self, fetch_candidates, fetch_gtin=None):
        """fetch_candidates(name) -> list[{id, name, entity_type, city_code?}].
        fetch_gtin(gtin) -> canonical listing id | None (exact product key)."""
        self.fetch = fetch_candidates
        self.fetch_gtin = fetch_gtin
        self.last_tier = None  # "gtin" | "exact" | "fuzzy" | None — match confidence
        self.last_match = None  # chosen candidate dict (name tiers); None for gtin

    def match(self, entry) -> str | None:
        """Return an existing listing id on a confident match, else None.

        Tier 0: exact GTIN -- the barcode identifies the precise product/SKU, so
        it is authoritative and beats any name match. Tier 1: exact-normalized
        name. Tier 1b: conservative significant-token name match. `last_tier`
        records which tier fired so callers can grade fact confidence.
        """
        self.last_tier = None
        self.last_match = None
        gtin = getattr(entry, "gtin", None)
        if gtin and self.fetch_gtin:
            try:
                gid = self.fetch_gtin(gtin)
            except Exception as e:
                logger.warning(f"gtin fetch failed for {gtin!r}: {e}")
                gid = None
            if gid:
                self.last_tier = "gtin"
                return gid

        # Province (when the entry carries one) breaks ties between same-name
        # catalog rows in different cities -- a recall in İzmir attaches to the
        # İzmir business, not a namesake in Ankara.
        want_code = province_to_code(getattr(entry, "province", None)) or None

        targets = []
        if entry.marka:
            targets.append((entry.marka, ("brand", "product")))
        if entry.firma:
            targets.append((entry.firma, ("business", "brand")))
        for name, prefs in targets:
            want = normalize_name(name)
            if len(want) < _MIN_LEN:
                continue
            try:
                cands = self.fetch(name) or []
            except Exception as e:
                logger.warning(f"match fetch failed for {name!r}: {e}")
                continue
            # Tier 1: exact normalized name.
            pick = self._prefer([c for c in cands
                                 if normalize_name(c.get("name")) == want], prefs, want_code)
            if pick:
                self.last_tier = "exact"
                self.last_match = pick
                return pick.get("id")
            # Tier 1b: conservative significant-token match (handles abbreviations,
            # marka-vs-firma, spacing/suffix variants that exact equality misses).
            want_sig = _sig_tokens(name)
            if want_sig:
                pick = self._prefer([c for c in cands
                                     if _sig_match(want_sig, c.get("name"))], prefs, want_code)
                if pick:
                    self.last_tier = "fuzzy"
                    self.last_match = pick
                    return pick.get("id")
        return None

    @staticmethod
    def _prefer(cands, prefs, want_code=None) -> dict | None:
        """Pick a candidate dict, preferring same-city then entity_type in `prefs` order."""
        if not cands:
            return None
        if want_code:
            coded = [c for c in cands if c.get("city_code") == want_code]
            if coded:
                cands = coded
        for t in prefs:
            for c in cands:
                if c.get("entity_type") == t:
                    return c
        return cands[0]

"""Resolve a ministry product-group string to a LIVE catalog category.

Created ministry listings would otherwise carry no category (search-by-name
only, invisible in browse). The ministry sources give a Turkish product-group
string (tarım UrunGrupAdi e.g. "Et ve Et Ürünleri", GÜBİS ürün grubu). We match
it against the category NAMES that are actually live (fetched at runtime) — so
this adapts to whatever taxonomy is deployed, instead of hard-coding slugs that
may not exist. Matching is prefix-aware on tokens so Turkish plural/suffix
variants (Yağlar~Yağ, Süt Ürünleri~Süt) still hit.
"""
import logging
from ministry_facts.core.models import normalize_name

logger = logging.getLogger("ministry.catalog_category")

# Category-noise nouns that carry no identity (distinct from matcher._GENERIC,
# which targets company forms). normalize_name already strips "ve".
_GENERIC = {
    "urunleri", "urun", "urunler", "mamuller", "mamul", "cesni",
    "vericiler", "soslar", "diger", "ile", "cesitleri", "grubu",
}
_COVERAGE = 0.5  # fraction of product-group tokens that must be covered


def _tokens(name) -> set[str]:
    return {t for t in normalize_name(name).split("-")
            if len(t) >= 2 and t not in _GENERIC}


def _shared(a: set[str], b: set[str]) -> int:
    """Count a-tokens covered by b, treating a >=3-char prefix as a match so
    Turkish plural/suffix forms (yaglar~yag) overlap."""
    n = 0
    for x in a:
        for y in b:
            if x == y or (len(x) >= 3 and len(y) >= 3 and (x.startswith(y) or y.startswith(x))):
                n += 1
                break
    return n


class CategoryResolver:
    def __init__(self, fetch_categories):
        """fetch_categories() -> list[{id, slug, name}] of LIVE categories."""
        self._fetch = fetch_categories
        self._cats = None

    def categories(self) -> list[dict]:
        if self._cats is None:
            self._cats = self._fetch() or []
        return self._cats

    def resolve(self, product_group) -> dict | None:
        """Best live category for the product-group, or None if no confident hit."""
        want = _tokens(product_group)
        if not want:
            return None
        best, best_key = None, (0.0, 0, 0)
        for c in self.categories():
            ct = _tokens(c.get("name"))
            if not ct:
                continue
            shared = _shared(want, ct)
            if not shared:
                continue
            coverage = shared / len(want)
            if coverage < _COVERAGE:
                continue
            # Prefer higher coverage, then more shared tokens, then a tighter
            # (fewer-token) category — i.e. the most specific confident match.
            key = (coverage, shared, -len(ct))
            if key > best_key:
                best, best_key = c, key
        return best

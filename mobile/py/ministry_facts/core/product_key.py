"""Product identity key + violation cleaning shared by the injector and the
dedup backfill.

`product_tokens` groups ministry facts that describe the SAME product but differ
only in grammage spelling (1000G vs 1KG), unit words (5 LİTRE vs 5 LT), word
order, or which raw field (Marka vs UrunAdi) carries the brand. Descriptive
modifiers (TAZE, TAM YAĞLI, SOĞUK SIKIM) are KEPT — fresh vs matured / full-fat
are genuinely different products, so they must not collapse.
"""
import re
from ministry_facts.core.slugify import _TR
from ministry_facts.core.models import normalize_name
from ministry_facts.core.matcher import _GENERIC

# Product-level de-dup applies only to sources where the violation is a PROPERTY of
# the product (adulteration / güvensizlik) — so repeated lots/dates of the SAME
# product are one finding and the violations union. Safety-RECALL sources
# (eu_safety_gate, gubis) are EXCLUDED: each alert/notification is a distinct event
# and product names are generic ("Passenger car"), so product-merge would collapse
# unrelated recalls into one fact. Those keep per-(source, external_key) idempotency.
PRODUCT_DEDUP_FAMILIES = frozenset({"tarim", "titck"})


def dedup_eligible(source: str | None) -> bool:
    return (source or "").split(":")[0] in PRODUCT_DEDUP_FAMILIES

# A GRAMMAGE is a number glued/adjacent to a unit ("1000g", "5 litre", "30 kg") —
# i.e. a package SIZE. It is noise for product identity and is stripped. Units are
# listed longest-first so "1000gram" matches "gram", not "gr". A BARE number
# (e.g. lipstick "No:25", "Base Coat 07") is NOT stripped — for cosmetics it is a
# shade/variant identity, and merging distinct shades would be an over-merge. So we
# only fold true size variants (food/volume), never numbered SKU variants.
_UNIT = r"(?:kilo|litre|gram|adet|kg|gr|ml|cl|lt|lik|luk|li|lu|ad|g|l)"
_GRAMMAGE = re.compile(r"\d+[.,]?\d*\s*" + _UNIT + r"\b", re.IGNORECASE)
_PACK = re.compile(r"\d+\s*[x*]\s*\d+")


def _fold(s: str) -> str:
    for tr, en in _TR.items():
        s = s.replace(tr, en)
    return s.lower()


def product_tokens(marka: str | None, urun: str | None) -> frozenset[str]:
    """Order-independent identity token set for a ministry product.

    Built over `Marka + " " + UrunAdi` (brand-field agnostic). Grammage/pack SIZES
    are stripped (so 1000G == 1KG == 1000 GR), then company-form + generic-noun
    tokens are dropped (normalize_name + the matcher's _GENERIC set) and sub-2-char
    fragments removed. Descriptive modifiers (TAZE, ...) and bare numbers (shade
    numbers) are KEPT. Empty when there is no identity-bearing token — callers MUST
    NOT merge on an empty key.
    """
    s = _fold(f"{marka or ''} {urun or ''}")
    s = _GRAMMAGE.sub(" ", s)
    s = _PACK.sub(" ", s)
    slug = normalize_name(s)
    toks = [t for t in slug.split("-") if len(t) >= 2 and t not in _GENERIC]
    return frozenset(toks)


def raw_product_fields(source: str | None, raw: dict | None) -> tuple[str | None, str | None]:
    """(marka, product) from a fact_sources.raw_json, per source schema. Used by
    offline tools (backfill / re-resolve) where the raw row is the source of truth
    for identity — unlike the rendered statement, it preserves in-name colons
    (cosmetic shade "No:25") and other punctuation that the statement parser loses."""
    raw = raw or {}
    fam = (source or "").split(":")[0]
    if fam == "titck":
        return None, raw.get("Ürün")
    if fam == "gubis":
        return raw.get("marka"), raw.get("urun")
    # tarim:* (and any default) carry Marka / UrunAdi; eu_safety_gate carries
    # neither (only alert_id) -> ("", "") -> empty key -> caller falls back.
    return raw.get("Marka"), raw.get("UrunAdi")


def product_tokens_from_raw(source: str | None, raw: dict | None) -> frozenset[str]:
    marka, urun = raw_product_fields(source, raw)
    return product_tokens(marka, urun)


def identity_tokens_from_statement(statement: str | None) -> frozenset[str]:
    """Recover a fact's product identity token set from its rendered statement.

    build_statement emits `{subject} — {product}: {violation}. (Kaynak: ...)`,
    uniformly across all four sources, so parsing subject+product back out is
    source-agnostic (no per-source raw_json schema needed). Returns the same key
    space as `product_tokens`, so an existing fact and a new entry compare directly.
    """
    s = statement or ""
    s = re.split(r"\s*\(Kaynak", s, maxsplit=1)[0]   # drop the source tail
    subject, sep, rest = s.partition(" — ")
    if sep:
        product = rest.split(":", 1)[0]              # product precedes the violation
    else:
        product, subject = subject, ""               # no separator: treat all as product
    return product_tokens(subject.strip(), product.strip())


def norm_violations(raw: str | None) -> str:
    """Clean a ministry violation string: expand <br> to a separator, strip other
    tags, split, trim, drop empties, dedup (order-preserving), rejoin with ", ".

    Kills the `,, ,` artifact produced when a raw value like
    `...Olması,</br></br>Eritme...` is naively de-tagged.
    """
    if not raw:
        return ""
    s = re.sub(r"</?br\s*/?>", ",", raw)   # <br>, </br>, <br/> -> comma
    s = re.sub(r"<[^>]+>", "", s)          # strip any remaining tags
    seen, out = set(), []
    for part in s.split(","):
        p = part.strip()
        if p and p not in seen:
            seen.add(p)
            out.append(p)
    return ", ".join(out)

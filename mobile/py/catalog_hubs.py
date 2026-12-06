#!/usr/bin/env python3
"""Data-driven, deterministic, PRE-MERGE inputs for the business fuzzy matcher.

WHAT SHIPS: `build_extra_generic()` returns GEO_STOPWORDS − SINGLE_TOKEN_BRANDS only.
  - GEO_STOPWORDS  : official district names (geo_stopwords.py, from db/districts.sql) —
                     bounded, zero-collateral; blocks bare place-name hubs ("Gebze Plaza").
  - SINGLE_TOKEN_BRANDS : raw single-token brand names, EXEMPTED from the stoplist so a
                     national brand sharing a district name (Kumru) stays cross-source dedupable.

RETAINED BUT UNWIRED: `mine_hubs()` (a SUPPORT-RATIO venue detector, unit-tested below). On
the real 1.7M corpus it flagged ~22k tokens dominated by numeric/address fragments and common
surnames — NOT venues — halving dedup (3.1%→1.1%) with no blob reduction beyond GEO_STOPWORDS,
so it is intentionally NOT called by the shipped path. Kept for future use behind a real noise
filter. See build_extra_generic's docstring + the 2026-07 handoff."""
from collections import Counter, defaultdict

import catalog_common as cc
from geo_stopwords import GEO_STOPWORDS

MIN_SOLE = 2       # a bare hub record must appear at least twice
MIN_RATIO = 2.0    # distinct-standalone-cobrands / sole_count


def single_token_brand_names(raw_records) -> frozenset:
    """Folded names of raw BRAND entities whose whole name is a single token."""
    out: set = set()
    for r in raw_records:
        if r.get("entity_type") != cc.ENTITY_BRAND:
            continue
        toks = cc.name_tokens(r.get("name", ""))
        if len(toks) == 1:
            out.add(next(iter(toks)))
    return frozenset(out)


def mine_hubs(business_names, single_token_brands, *, min_sole=MIN_SOLE, min_ratio=MIN_RATIO) -> frozenset:
    """Support-ratio venue-hub detection over raw business names (base generic removed)."""
    sole = Counter()
    cobrands = defaultdict(set)
    for name in business_names:
        real = cc.name_tokens(name) - cc.GENERIC_BIZ_TOKENS
        if not real:
            continue
        if len(real) == 1:
            sole[next(iter(real))] += 1
        for t in real:
            cobrands[t] |= (real - {t})
    hubs = {
        t for t, sc in sole.items()
        if sc >= min_sole and t not in single_token_brands and len(cobrands[t]) / sc >= min_ratio
    }
    return frozenset(hubs)


def build_extra_generic(single_token_brands) -> frozenset:
    """EXTRA_GENERIC for the business matcher = GEO_STOPWORDS − SINGLE_TOKEN_BRANDS.

    MINED_HUBS (mine_hubs) is intentionally NOT wired in. On the real 1.7M corpus the
    support ratio flags ~22k tokens dominated by numeric/address fragments ('01','12',
    '1903') and common surnames — NOT venue names — because a mall and a surname are
    token-indistinguishable (both stand alone AND embed with many others). It halved the
    dedup rate (3.1% → 1.1%, ~35k legit cross-source merges suppressed) with no blob
    reduction beyond what GEO_STOPWORDS already delivers (>=10-src blobs already 0). The
    bounded, zero-collateral district gazetteer is the shipped hub kill; the few genuinely
    un-listed mall hubs are accepted as residual (geo-capped 200m). mine_hubs is retained
    (unit-tested) for future use behind a real noise filter. See the 2026-07 handoff."""
    return frozenset(GEO_STOPWORDS - single_token_brands)

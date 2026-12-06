#!/usr/bin/env python3
"""
Bilinc -- cross-source catalog merge / dedup engine.

Reads every data/raw/<source>.jsonl produced by the scrapers, clusters records
that refer to the same real-world entity, and writes one canonical record per
cluster to data/catalog/<entity_type>.jsonl. DB-independent: runs entirely on
local files while Supabase + Turso are paused.

Dedup is two-tier (union-find over records):
  1. STRONG KEY  — any shared identity key (gtin / mbid / wikidata / gers /
     fsq / osm) unions two records immediately, even across sources/types.
     Barcodes, MBIDs and QIDs are exact → zero false merges.
  2. FUZZY (per type, only for records with no strong-key link) —
     business : Haversine <= 120m AND Turkish-folded name match
     product  : same brand + name Jaccard >= 0.6   (no barcode case)
     brand    : name Jaccard >= 0.7
     work     : name Jaccard >= 0.7 AND same year (if both known)

Fuzzy is conservative — a missed merge is a cleanable dup; a wrong merge hides a
real entity. Strong keys do the heavy lifting; fuzzy only mops up keyless rows.

Canonical record = union of all members: strong keys merged, sources[] = every
(source, source_id), name = longest/diacritic-richest, fields filled from the
richest non-null member. Field-level provenance kept in `_provenance`.

Usage:
    python merge-catalog.py                 # merge all raw -> data/catalog/
    python merge-catalog.py --report        # dedup stats only, write nothing
"""

import os
import sys
import json
import math
import logging
import argparse
from array import array
from pathlib import Path
from collections import defaultdict

import catalog_common as cc
from catalog_common import (
    CATALOG_DIR, ENTITY_BUSINESS, name_tokens,
)
from catalog_backfill import canonical_id_for  # deterministic uuid5 id (shared scheme)
import catalog_hubs
import catalog_links

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s",
                    datefmt="%H:%M:%S")
logger = logging.getLogger("merge-catalog")


def _load_overrides() -> list:
    """Load admin ownership overrides from data/ownership_overrides.jsonl.

    Returns an empty list when the file is absent (open-world: no overrides yet).
    Prints the count so callers get the same feedback as before."""
    ov_path = os.path.join(os.path.dirname(__file__), "data", "ownership_overrides.jsonl")
    if not os.path.exists(ov_path):
        return []
    with open(ov_path, encoding="utf-8") as fh:
        overrides = [json.loads(line) for line in fh if line.strip()]
    print(f"loaded {len(overrides)} ownership overrides")
    return overrides

if sys.platform == "win32":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

# Pair matchers + their thresholds live in catalog_common (cc.matcher_for); this
# file owns only the blocking that generates candidate pairs.
GRID_DP = 3  # ~100m blocking cell


# ---------------------------------------------------------------------------
# Union-Find
# ---------------------------------------------------------------------------

class UF:
    def __init__(self, n):
        self.p = list(range(n))
        self.r = [0] * n

    def find(self, x):
        while self.p[x] != x:
            self.p[x] = self.p[self.p[x]]
            x = self.p[x]
        return x

    def union(self, a, b):
        ra, rb = self.find(a), self.find(b)
        if ra == rb:
            return
        if self.r[ra] < self.r[rb]:
            ra, rb = rb, ra
        self.p[rb] = ra
        if self.r[ra] == self.r[rb]:
            self.r[ra] += 1


# ---------------------------------------------------------------------------
# Blocking + pair matching
# ---------------------------------------------------------------------------

def _grid_key(lat, lon):
    return (round(lat, GRID_DP), round(lon, GRID_DP))


def fuzzy_pairs(records, idxs, *, dedup_business=True):
    """Yield (i, j) candidate pairs within one entity_type via cheap blocking.

    business → spatial grid (3x3 neighbourhood). everything else → shared name
    token (first 2 chars of each token) so we never do a full O(n^2) sweep.

    dedup_business=False drops the business `seen` set (the low-mem path uses this to
    avoid a multi-GB pair-set at 6M+ POIs). It is OUTPUT-NEUTRAL: in the business branch
    each unordered pair (i, j) is generated exactly once — j lives in exactly one grid
    cell and only the i<j side yields — so `seen` never actually suppresses a business
    pair. Kept True by default so the reference `run()` path is byte-for-byte unchanged.
    """
    if not idxs:
        return
    etype = records[idxs[0]]["entity_type"]

    if etype == ENTITY_BUSINESS:
        grid = defaultdict(list)
        for i in idxs:
            r = records[i]
            if r.get("lat") is not None:
                grid[_grid_key(r["lat"], r["lon"])].append(i)
            else:
                grid[("nogeo",)].append(i)
        step = 10 ** (-GRID_DP)
        seen = set() if dedup_business else None
        for i in idxs:
            r = records[i]
            if r.get("lat") is None:
                cells = [("nogeo",)]
            else:
                gk = _grid_key(r["lat"], r["lon"])
                cells = [(round(gk[0] + dx, GRID_DP), round(gk[1] + dy, GRID_DP))
                         for dx in (-step, 0, step) for dy in (-step, 0, step)]
            for cell in cells:
                for j in grid.get(cell, ()):
                    if i < j and (seen is None or (i, j) not in seen):
                        if seen is not None:
                            seen.add((i, j))
                        yield i, j
    else:
        token_idx = defaultdict(list)
        for i in idxs:
            for t in name_tokens(records[i]["name"]):
                token_idx[t[:3]].append(i)
        seen = set()
        for bucket in token_idx.values():
            for a in range(len(bucket)):
                for b in range(a + 1, len(bucket)):
                    i, j = bucket[a], bucket[b]
                    if i > j:
                        i, j = j, i
                    if (i, j) not in seen:
                        seen.add((i, j))
                        yield i, j


# ---------------------------------------------------------------------------
# Canonical merge
# ---------------------------------------------------------------------------

def _best_name(members):
    # Prefer the longest name; tie-break toward one carrying Turkish diacritics.
    def score(n):
        return (len(n), sum(ch in "şŞıİğĞüÜöÖçÇ" for ch in n))
    return max((m["name"] for m in members), key=score)


def merge_cluster(members):
    keys = {}
    sources = []
    public, private, attrs = {}, {}, {}
    aliases = set()
    lat = lon = None
    prov = {}

    # Richest-first so first-writer-wins fills from the most complete member.
    members = sorted(members, key=lambda m: -(len(m.get("public", {})) + len(m.get("attrs", {}))))

    for m in members:
        sources.append({"source": m["source"], "source_id": m["source_id"]})
        for k, v in m.get("keys", {}).items():
            keys.setdefault(k, v)
        for k, v in m.get("public", {}).items():
            if v and k not in public:
                public[k] = v
                prov[f"public.{k}"] = m["source"]
        for k, v in m.get("private", {}).items():
            if v and k not in private:
                private[k] = v
        for k, v in m.get("attrs", {}).items():
            if v and k not in attrs:
                attrs[k] = v
        for a in m.get("aliases", []):
            aliases.add(a)
        if lat is None and m.get("lat") is not None:
            lat, lon = m["lat"], m["lon"]

    canonical_name = _best_name(members)
    aliases.update(m["name"] for m in members if m["name"] != canonical_name)

    etype = members[0]["entity_type"]
    # A business never carries a brand-level QID as an identity key -- keep it as brand
    # metadata (useful for brand linking / category) but out of `keys`, so nothing
    # downstream (loader XKEY, id seed) treats it as the POI's identity.
    if etype == ENTITY_BUSINESS and "wikidata" in keys:
        attrs.setdefault("brand_wikidata", keys.pop("wikidata"))

    return {
        "id": canonical_id_for(members),   # deterministic, stable across rebuilds
        "entity_type": etype,
        "name": canonical_name,
        "keys": keys,
        "lat": lat, "lon": lon,
        "public": public,
        "private": private,
        "attrs": attrs,
        "aliases": sorted(aliases),
        "sources": sources,
        "_provenance": prov,
    }


# ---------------------------------------------------------------------------
# Driver
# ---------------------------------------------------------------------------

def run(report_only: bool):
    records = list(cc.iter_raw())
    if not records:
        logger.warning("No raw records in data/raw/. Run scrapers with their local sink first.")
        return
    logger.info(f"Loaded {len(records)} raw records from data/raw/*.jsonl")

    uf = UF(len(records))

    # Tier 1: strong keys union across EVERYTHING (cross-type allowed — a brand
    # and a product may share a wikidata id; that's a real link). IDENTITY keys only:
    # a business drops brand-level wikidata, so a chain QID never unions distinct
    # branches (or pulls a brand entity into a POI). See catalog_common.identity_keys.
    key_owner = {}
    for i, r in enumerate(records):
        for kname, v in cc.identity_keys(r["entity_type"], r.get("keys", {})).items():
            if not v:
                continue
            kk = (kname, v)
            if kk in key_owner:
                uf.union(key_owner[kk], i)
            else:
                key_owner[kk] = i
    strong_clusters = len({uf.find(i) for i in range(len(records))})
    logger.info(f"After strong-key union: {strong_clusters} clusters")

    # Hub kill: extend the generic set with the district gazetteer (from RAW brand records
    # we compute the single-token-brand exemption so a brand sharing a district name — Kumru —
    # stays dedupable). Blocks bare place-name hubs ("Gebze Plaza") from binding a mall's
    # distinct tenants. MINED_HUBS is intentionally not wired (noise-dominated at scale —
    # see catalog_hubs.build_extra_generic).
    stb = catalog_hubs.single_token_brand_names(records)
    cc.set_extra_generic(catalog_hubs.build_extra_generic(stb))
    logger.info(f"EXTRA_GENERIC: {len(cc.EXTRA_GENERIC)} tokens "
                f"({len(stb)} single-token brands exempted)")

    # Tier 2: fuzzy, per entity_type, only among records still keyless-isolated
    # (we still run it over all — union is idempotent and catches partial keys).
    by_type = defaultdict(list)
    for i, r in enumerate(records):
        by_type[r["entity_type"]].append(i)

    fuzzy_unions = 0
    capped_unions = 0
    for etype, idxs in by_type.items():
        matcher = cc.matcher_for(etype)
        if not matcher:
            logger.warning(f"No fuzzy matcher for type '{etype}' — strong keys only")
            continue
        # Businesses cap their cluster's geographic spread to break transitive chaining
        # (A~B, B~C) that would otherwise merge a venue's distinct tenants into one blob.
        geo_capped = etype == ENTITY_BUSINESS
        root_bbox = {}
        if geo_capped:
            for i in idxs:
                r = records[i]
                if r.get("lat") is None:
                    continue
                root = uf.find(i)
                la, lo = r["lat"], r["lon"]
                bb = root_bbox.get(root)
                root_bbox[root] = ((min(bb[0], la), min(bb[1], lo), max(bb[2], la), max(bb[3], lo))
                                   if bb else (la, lo, la, lo))
        for i, j in fuzzy_pairs(records, idxs):
            ri, rj = uf.find(i), uf.find(j)
            if ri == rj:
                continue
            if not matcher(records[i], records[j]):
                continue
            if geo_capped:
                bi, bj = root_bbox.get(ri), root_bbox.get(rj)
                if bi and bj:
                    cmb = (min(bi[0], bj[0]), min(bi[1], bj[1]), max(bi[2], bj[2]), max(bi[3], bj[3]))
                    if cc.bbox_diameter_m(cmb) > cc.BIZ_DIAMETER_CAP_M:
                        capped_unions += 1
                        continue  # would stretch the cluster too wide -> reject the chain
            uf.union(i, j)
            fuzzy_unions += 1
            if geo_capped:
                nr = uf.find(i)
                merged = cmb if (bi and bj) else (bi or bj)
                if merged:
                    root_bbox[nr] = merged
    logger.info(f"Fuzzy unions: {fuzzy_unions} (rejected {capped_unions} over-wide)")

    # Build clusters
    clusters = defaultdict(list)
    for i in range(len(records)):
        clusters[uf.find(i)].append(records[i])

    canon = [merge_cluster(ms) for ms in clusters.values()]
    dupes = len(records) - len(canon)
    logger.info(f"Canonical entities: {len(canon)} "
                f"({dupes} duplicates collapsed, {dupes / len(records) * 100:.1f}%)")

    # Post-merge brand-linking: stamp attrs.parent_id (brand cid) onto products + dealer POIs
    # so brand->product / brand->dealer browse resolves via serving GSI4. DIRECTED NAV edge
    # only -- never a merge (a dealer keeps its own reviews). See catalog_links / design §5.2.
    link_stats = catalog_links.link_brand_edges(canon)
    logger.info(f"Brand edges: {link_stats['product_linked']} products, "
                f"{link_stats['dealer_linked']} dealers linked to a brand")

    # Post-merge OWNERSHIP-linking: resolve owner QIDs -> canonical ids into attrs.owners
    # (open-world DROP when the owner org isn't in our catalog). One corporate tier up from the
    # brand edges; same non-merging, metadata-only guarantee. See catalog_links / design §5.2.
    # §3d: fold admin ownership overrides (exported by ownership_overrides.py) if present.
    own_stats = catalog_links.link_ownership_edges(canon, overrides=_load_overrides())
    logger.info(f"Ownership edges: {own_stats['owner_edges']} owner links resolved")

    # Per-type + per-source-overlap report
    by_canon_type = defaultdict(int)
    multi_source = 0
    for c in canon:
        by_canon_type[c["entity_type"]] += 1
        if len({s["source"] for s in c["sources"]}) > 1:
            multi_source += 1
    for t, n in sorted(by_canon_type.items()):
        logger.info(f"  {t}: {n}")
    logger.info(f"Entities backed by >1 source: {multi_source}")

    if report_only:
        logger.info("[REPORT] nothing written")
        return

    CATALOG_DIR.mkdir(parents=True, exist_ok=True)
    out = defaultdict(list)
    for c in canon:
        out[c["entity_type"]].append(c)
    for t, recs in out.items():
        path = CATALOG_DIR / f"{t}.jsonl"
        with open(path, "w", encoding="utf-8") as f:
            for r in recs:
                f.write(json.dumps(r, ensure_ascii=False) + "\n")
        logger.info(f"Wrote {len(recs)} -> {path}")


# ---------------------------------------------------------------------------
# Low-memory driver (--low-mem)
# ---------------------------------------------------------------------------
#
# Byte-identical to run(), but never holds the whole fat corpus in RAM. The FSQ merge
# (6.48M records) OOMs run() at load (~19GB). Here the O(n)-heavy union-find phase reads
# only SLIM fields (name/lat/lon/keys) — the fat fields (public/private/attrs/aliases/
# sources) are needed once per cluster at write time, so they stay on disk until then.
#
# 3 phases (peak ~3-4GB): A) slim union-find; B) external group-by via root-sharded temp
# files, one shard resident at a time -> merge_cluster -> data/catalog/<type>.jsonl;
# C) streaming brand/ownership link over the written files. Correctness rests on the SAME
# union-find graph + the SAME merge_cluster/canonical_id_for (both functions of the member
# SET only, order-independent) + the SAME matchers/thresholds — nothing is reimplemented.

_ETYPE_CODE = {cc.ENTITY_BUSINESS: 0, cc.ENTITY_PRODUCT: 1, cc.ENTITY_BRAND: 2, cc.ENTITY_WORK: 3}
_ETYPE_NAME = {v: k for k, v in _ETYPE_CODE.items()}
_SHARD_DIR = Path(__file__).resolve().parent / "tmp"
_N_SHARDS = 128


class _SlimView:
    """A read-only ``records``-shaped view for the blocking + matchers, backed by parallel
    arrays for the millions of business POIs and by the intact raw dicts for the ~20K abstract
    (product/brand/work) records. ``view[i]`` returns the minimal dict each matcher reads
    (business: entity_type/name/lat/lon; abstract types: their original dict verbatim), so
    fuzzy_pairs() and cc.matcher_for() run UNCHANGED over it."""

    def __init__(self, names, lats, lons, etypes, abstract):
        self._names = names
        self._lats = lats
        self._lons = lons
        self._etypes = etypes
        self._abstract = abstract   # i -> full raw dict, non-business only

    def __getitem__(self, i):
        full = self._abstract.get(i)
        if full is not None:
            return full             # product/brand/work: exact original record
        la, lo = self._lats[i], self._lons[i]
        return {
            "entity_type": cc.ENTITY_BUSINESS,
            "name": self._names[i],
            "lat": None if math.isnan(la) else la,
            "lon": None if math.isnan(lo) else lo,
        }


def _shard_path(s):
    return _SHARD_DIR / f"shard_{s}.jsonl"


def run_low_mem(report_only: bool):
    # --- Phase A: stream once, build the SLIM view + strong-key/fuzzy union-find ---------
    names: list = []
    lats = array("d")
    lons = array("d")
    etypes = array("b")
    keyblobs: list = []          # "\x1fk:v" identity-key blob per record (strong-key union)
    abstract: dict = {}          # i -> full raw dict for non-business records
    stb: set = set()             # single-token folded BRAND names (hub-kill exemption)

    for i, r in enumerate(cc.iter_raw()):
        et = r["entity_type"]
        etypes.append(_ETYPE_CODE[et])
        nm = r.get("name", "")
        names.append(nm)
        la, lo = r.get("lat"), r.get("lon")
        lats.append(la if la is not None else math.nan)
        lons.append(lo if lo is not None else math.nan)
        ik = cc.identity_keys(et, r.get("keys") or {})
        keyblobs.append("\x1f".join(f"{k}:{v}" for k, v in ik.items() if v))
        if et != cc.ENTITY_BUSINESS:
            abstract[i] = r                       # keep intact -> exact matcher input + fat write
            if et == cc.ENTITY_BRAND:
                toks = name_tokens(nm)
                if len(toks) == 1:
                    stb.add(next(iter(toks)))

    n = len(names)
    if not n:
        logger.warning("No raw records in data/raw/. Run scrapers with their local sink first.")
        return
    logger.info(f"[low-mem] Loaded {n} raw records (slim); {len(abstract)} abstract kept fat")

    uf = UF(n)

    # Tier 1: strong-key union over the identity-key blobs (== run()'s cc.identity_keys loop).
    key_owner = {}
    for i in range(n):
        kb = keyblobs[i]
        if not kb:
            continue
        for part in kb.split("\x1f"):
            kname, _, v = part.partition(":")
            kk = (kname, v)
            if kk in key_owner:
                uf.union(key_owner[kk], i)
            else:
                key_owner[kk] = i
    del keyblobs, key_owner
    logger.info(f"[low-mem] After strong-key union: {len({uf.find(i) for i in range(n)})} clusters")

    # Hub kill (identical to run(): GEO_STOPWORDS − single-token brands).
    cc.set_extra_generic(catalog_hubs.build_extra_generic(frozenset(stb)))
    logger.info(f"[low-mem] EXTRA_GENERIC: {len(cc.EXTRA_GENERIC)} tokens "
                f"({len(stb)} single-token brands exempted)")

    slim = _SlimView(names, lats, lons, etypes, abstract)

    by_type = defaultdict(list)
    for i in range(n):
        by_type[_ETYPE_NAME[etypes[i]]].append(i)

    # Tier 2: fuzzy per type — same blocking / matcher / geo-cap as run(), reading the slim view
    # (geo-cap reads the lat/lon arrays directly for speed). dedup_business=False drops the
    # provably-redundant business `seen` set (the RAM sink at scale).
    fuzzy_unions = 0
    capped_unions = 0
    for etype, idxs in by_type.items():
        matcher = cc.matcher_for(etype)
        if not matcher:
            logger.warning(f"No fuzzy matcher for type '{etype}' — strong keys only")
            continue
        geo_capped = etype == ENTITY_BUSINESS
        root_bbox = {}
        if geo_capped:
            for i in idxs:
                la = lats[i]
                if math.isnan(la):
                    continue
                root = uf.find(i)
                lo = lons[i]
                bb = root_bbox.get(root)
                root_bbox[root] = ((min(bb[0], la), min(bb[1], lo), max(bb[2], la), max(bb[3], lo))
                                   if bb else (la, lo, la, lo))
        for i, j in fuzzy_pairs(slim, idxs, dedup_business=False):
            ri, rj = uf.find(i), uf.find(j)
            if ri == rj:
                continue
            if not matcher(slim[i], slim[j]):
                continue
            if geo_capped:
                bi, bj = root_bbox.get(ri), root_bbox.get(rj)
                if bi and bj:
                    cmb = (min(bi[0], bj[0]), min(bi[1], bj[1]), max(bi[2], bj[2]), max(bi[3], bj[3]))
                    if cc.bbox_diameter_m(cmb) > cc.BIZ_DIAMETER_CAP_M:
                        capped_unions += 1
                        continue
                uf.union(i, j)
                fuzzy_unions += 1
                nr = uf.find(i)
                merged = cmb if (bi and bj) else (bi or bj)
                if merged:
                    root_bbox[nr] = merged
            else:
                uf.union(i, j)
                fuzzy_unions += 1
    logger.info(f"[low-mem] Fuzzy unions: {fuzzy_unions} (rejected {capped_unions} over-wide)")

    # Finalise roots (full path compression) — the shard routing key for Phase B.
    root = array("l", (uf.find(i) for i in range(n)))
    del uf, slim, names, lats, lons, abstract, by_type

    # --- Phase B: external group-by. Re-stream the fat corpus, route each record to the shard
    # of its cluster root (all members share a root -> same shard), then merge one shard at a
    # time. Peak RAM = a single shard's fat records. -----------------------------------------
    if _SHARD_DIR.exists():
        for old in _SHARD_DIR.glob("shard_*.jsonl"):
            old.unlink()
    _SHARD_DIR.mkdir(parents=True, exist_ok=True)
    shard_files = [open(_shard_path(s), "w", encoding="utf-8") for s in range(_N_SHARDS)]
    try:
        for i, r in enumerate(cc.iter_raw()):
            r["_root"] = int(root[i])
            shard_files[root[i] % _N_SHARDS].write(json.dumps(r, ensure_ascii=False) + "\n")
    finally:
        for fh in shard_files:
            fh.close()
    del root

    # Merge each shard -> canonical records. Members within a shard keep their raw-file
    # (index-ascending) order — identical to run()'s clusters[find(i)].append(records[i]) —
    # so merge_cluster's stable richest-first sort produces byte-identical output.
    if not report_only:
        CATALOG_DIR.mkdir(parents=True, exist_ok=True)
    out_handles: dict = {}
    counts = defaultdict(int)
    multi_source = 0
    try:
        for s in range(_N_SHARDS):
            groups = defaultdict(list)
            with open(_shard_path(s), encoding="utf-8") as f:
                for line in f:
                    rec = json.loads(line)
                    groups[rec.pop("_root")].append(rec)
            for members in groups.values():
                c = merge_cluster(members)
                et = c["entity_type"]
                counts[et] += 1
                if len({sc["source"] for sc in c["sources"]}) > 1:
                    multi_source += 1
                if not report_only:
                    fh = out_handles.get(et)
                    if fh is None:
                        fh = out_handles[et] = open(CATALOG_DIR / f"{et}.jsonl", "w", encoding="utf-8")
                    fh.write(json.dumps(c, ensure_ascii=False) + "\n")
    finally:
        for fh in out_handles.values():
            fh.close()

    total = sum(counts.values())
    dupes = n - total
    logger.info(f"[low-mem] Canonical entities: {total} "
                f"({dupes} duplicates collapsed, {dupes / n * 100:.1f}%)")
    for t, cnt in sorted(counts.items()):
        logger.info(f"  {t}: {cnt}")
    logger.info(f"[low-mem] Entities backed by >1 source: {multi_source}")

    # --- Phase C: streaming link over the written catalog files (skipped in report mode:
    # link stats need the written files; the reference count is run(--report)). ---------------
    if not report_only:
        _link_streaming()

    for s in range(_N_SHARDS):
        _shard_path(s).unlink(missing_ok=True)
    logger.info("[low-mem] done" + ("" if not report_only else " [REPORT] nothing written"))


def _link_streaming():
    """Phase C: brand + ownership edges without holding products/businesses in RAM.

    Brands are tiny -> load them fully, stamp ownership (mutates brands), build the brand index,
    rewrite brand.jsonl. Then STREAM product.jsonl + business.jsonl through stamp_brand_edge()
    and rewrite each. Same functions run() uses -> identical stamps."""
    brand_path = CATALOG_DIR / f"{cc.ENTITY_BRAND}.jsonl"
    if not brand_path.exists():
        logger.info("[low-mem] no brand.jsonl — no edges to link")
        return
    with open(brand_path, encoding="utf-8") as f:
        brands = [json.loads(line) for line in f if line.strip()]

    # §3d: fold admin ownership overrides if present (same file, same logic as run()).
    own_stats = catalog_links.link_ownership_edges(brands, overrides=_load_overrides())  # mutates brands in place
    index = catalog_links.build_brand_index(brands)

    tmp = brand_path.with_suffix(".jsonl.tmp")
    with open(tmp, "w", encoding="utf-8") as f:
        for b in brands:
            f.write(json.dumps(b, ensure_ascii=False) + "\n")
    os.replace(tmp, brand_path)
    logger.info(f"[low-mem] Ownership edges: {own_stats['owner_edges']} owner links resolved")

    stats = {"product_linked": 0, "dealer_linked": 0}
    for et, key in ((cc.ENTITY_PRODUCT, "product_linked"), (cc.ENTITY_BUSINESS, "dealer_linked")):
        path = CATALOG_DIR / f"{et}.jsonl"
        if not path.exists():
            continue
        tmp = path.with_suffix(".jsonl.tmp")
        with open(path, encoding="utf-8") as fin, open(tmp, "w", encoding="utf-8") as fout:
            for line in fin:
                if not line.strip():
                    continue
                rec = json.loads(line)
                kind = catalog_links.stamp_brand_edge(rec, index)
                if kind == "product":
                    stats["product_linked"] += 1
                elif kind == "dealer":
                    stats["dealer_linked"] += 1
                fout.write(json.dumps(rec, ensure_ascii=False) + "\n")
        os.replace(tmp, path)
    logger.info(f"[low-mem] Brand edges: {stats['product_linked']} products, "
                f"{stats['dealer_linked']} dealers linked to a brand")


def main():
    p = argparse.ArgumentParser(description="Cross-source catalog merge / dedup")
    p.add_argument("--report", action="store_true", help="Stats only, write nothing")
    p.add_argument("--low-mem", action="store_true",
                   help="Streaming/sharded merge (~3-4GB peak) — byte-identical output, for the FSQ-scale corpus")
    args = p.parse_args()
    if args.low_mem:
        run_low_mem(report_only=args.report)
    else:
        run(report_only=args.report)


if __name__ == "__main__":
    main()

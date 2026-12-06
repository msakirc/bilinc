#!/usr/bin/env python3
"""Panoramax storefront discovery — tile-scan TR, spatial-match, store-link (Handoff A).

One-time SERVER job (run on the user's box; the Claude sandbox blocks provider
egress). We HOTLINK Panoramax (stable URLs, NO download / NO rehost, ~$0):

    1. Tile-enumerate Turkey over the Panoramax STAC API (tokenless), subdividing
       any tile that hits the result cap (a naive single bbox call undercounts the
       real corpus ~500x — measured 735,757 pics nationwide).
    2. Collect image points {image_id, lat, lon, compass_angle, sd/hd/thumb href,
       author, license, image_page_url}; skip non-CC-BY-SA/non-etalab licences.
    3. Spatial-match each business (data/catalog/business.jsonl, 1.69M, has lat/lon)
       to the nearest street image within ~30m, PREFERRING one whose compass_angle
       faces the business. Special-category businesses (health/clinics, religious,
       political/union) are SUPPRESSED — by category slug OR, since ~80% of catalog
       rows have no slug, a Turkish name-keyword fallback — the client hotlink would
       otherwise disclose "user viewing clinic X" to Panoramax per view (KVKK
       special-category, record S3).
    4. Store-link: upsert a Supabase `listing_photos` row per the shared contract
       (source='panoramax', url=<sd href>, attribution, status='active',
       is_primary iff no primary yet, + provider_image_id/captured_lat/captured_lon
       fallback columns). Idempotent + resumable via the seed_street_images Ledger.

The write is GATED: `--write` (Supabase spend/live). Default is a dry-run that prints
the covered-business count + a sample row without writing. Everything that touches
the wire or DB is injected, so the tiling math + spatial-match + attribution +
suppression + ledger resume unit-test offline with zero network (catalog_tests).

Shared contract / decision: docs/research/2026-07-11-storefront-images-decision.md
(§5/§6/§11), docs/handoff/2026-07-11-storefront-A-panoramax-discovery-handoff.md.
Reuses panoramax_images (STAC helpers) + seed_street_images.Ledger.
"""
import argparse
import json
import math
import os
import time
import uuid
from pathlib import Path

import panoramax_images as px
from seed_street_images import Ledger

try:  # .env optional; the base URL has a working public default
    from dotenv import load_dotenv

    load_dotenv(Path(__file__).parent / ".env")
except Exception:  # pragma: no cover - dotenv absent / unreadable .env
    pass

PANORAMAX_BASE = px.PANORAMAX_BASE
SEARCH_PATH = px.SEARCH_PATH

# Turkey bounding box (minLon, minLat, maxLon, maxLat), padded to the coast/borders.
TURKEY_BBOX = (25.5, 35.7, 45.1, 42.5)

# Per-tile result cap. The Panoramax API caps a page; a tile returning >= this many
# features is assumed truncated and gets subdivided into quadrants.
DEFAULT_TILE_LIMIT = 10_000
# Recursion guard: TR bbox is ~20deg wide; 14 quad-splits -> sub-milli-degree tiles.
MAX_SUBDIVIDE_DEPTH = 14

# Spatial match tuning.
DEFAULT_RADIUS_M = 30.0     # nearest street image must be within this of the business
DEFAULT_FOV_DEG = 60.0      # compass_angle within +-FOV of the bearing -> "facing"

# DB CHECK bounds the row must satisfy (db/listing_photos_url_check.sql, APPLIED):
# url ~ '^https?://' AND length <= 2048; attribution NULL or length <= 1024.
ATTRIBUTION_MAXLEN = 1024
URL_MAXLEN = 2048

_EARTH_R_M = 6_371_000.0

# Licences we accept for hotlinking (mandatory-attribution open licences). Anything
# else (e.g. "proprietary" / "all rights reserved") is skipped — we never hotlink it.
ACCEPTED_LICENSES = frozenset({
    "cc-by-sa-4.0", "cc-by-sa", "cc-by-4.0", "cc-by", "cc0-1.0", "cc0",
    "etalab-2.0",
})

# Special-category businesses: suppress the storefront hotlink (KVKK Art.6 — the
# per-view hotlink would leak "this viewer looked at a clinic/mosque/party office"
# to Panoramax). Explicit L2 slug set + a few L1 prefixes so future taxonomy L2s
# under saglik-/dini-/siyasi- are auto-covered. Kept explicit to avoid the substring
# false positives ("parti-kostum" = costume shop, "dernekpazari" = a district).
SPECIAL_CATEGORY_SLUGS = frozenset({
    # health
    "doktor-uzman", "eczane", "hastane-klinik", "veteriner",
    "saglik-diger", "saglik-guzellik", "saglik-urunleri", "tibbi-cihaz",
    # religious sites (future taxonomy)
    "ibadethane", "cami", "kilise", "sinagog", "dini-yer",
    # political / union offices (future taxonomy)
    "siyasi-parti", "sendika", "siyasi-ofis",
})
SPECIAL_CATEGORY_PREFIXES = ("saglik-", "dini-", "siyasi-")

# Turkish -> ASCII fold applied BEFORE lower() when matching names. Python's str.lower()
# maps 'İ' (U+0130) to 'i' + combining dot and 'I' to 'i' (not the dotless 'ı'), so a
# naive .lower() of an ALL-CAPS Turkish name ("DİŞ KLİNİĞİ") never substring-matches an
# ASCII stem ("klini") — which would silently defeat suppression on caps signage. Fold
# first (same fix as ministry_facts/core/slugify), and keep the keyword lists ASCII-folded.
_TR_FOLD = {"ş": "s", "Ş": "s", "ı": "i", "İ": "i", "ğ": "g", "Ğ": "g",
            "ü": "u", "Ü": "u", "ö": "o", "Ö": "o", "ç": "c", "Ç": "c"}


def _fold_tr(s):
    """Lowercased ASCII fold of a Turkish string (diacritics + dotted/dotless I)."""
    s = s or ""
    for tr, en in _TR_FOLD.items():
        s = s.replace(tr, en)
    return s.lower()


# NAME fallback: ~80% of catalog rows have NO category_slug, so the slug/category sets
# can't suppress them — ~35k slug-less clinics/mosques/party+union offices measured in the
# current catalog. Match high-signal Turkish name STEMS (ASCII-folded; survive suffixes:
# "Kliniği"/"Hastanesi"/"Camii"). Intentionally LIBERAL: a false positive only drops a
# bonus storefront image, but a false negative HOTLINKS a special-category business =
# a per-view KVKK Art.6 leak. The cost asymmetry favours over-suppression.
SPECIAL_CATEGORY_NAME_KEYWORDS = (
    # health (ASCII-folded stems)
    "eczane", "hastane", "poliklini", "klini", "diyaliz", "veteriner",
    "tip merkez", "fizik tedavi", "saglik oca", "dis hekim", "agiz ve dis",
    "disci", "aile sagligi", "cerrahi",
    # religious
    "camii", "cami ", " cami", "mescit", "mescid", "kilise", "sinagog",
    "havra", "cemevi",
    # political / union. "baskanligi" kept (real party offices read "CHP/AKP İlçe
    # Başkanlığı" — acronym, not "partisi"); it also tags a few kazı/spor/muhtar
    # başkanlıkları, but those rarely front a storefront and only lose a bonus photo,
    # whereas missing a party office would leak political-opinion inference.
    "sendika", "partisi", "baskanligi",
)

# NEGATIVE override (ASCII-folded): Turkish idiom uses "hastane"/"klinik" for electronics
# REPAIR shops ("Bilgisayar Hastanesi" = computer hospital, "Cep Klinik" = phone clinic).
# If any tech/repair term is present, a health NAME match is cancelled — a real clinic
# never carries them, so this can't re-leak a genuine special-category business.
NON_SPECIAL_NAME_OVERRIDES = (
    "bilgisayar", "bilisim", "telefon", "televizyon", "cep ", " cep",
    "notebook", "laptop", "tablet", "teknik", "iletisim", "elektronik",
)


# --- pure geo -------------------------------------------------------------

def haversine_m(lat1, lon1, lat2, lon2):
    """Great-circle distance in metres between two lat/lon points."""
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlmb = math.radians(lon2 - lon1)
    a = math.sin(dphi / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dlmb / 2) ** 2
    return 2 * _EARTH_R_M * math.asin(min(1.0, math.sqrt(a)))


def bearing_deg(lat1, lon1, lat2, lon2):
    """Initial compass bearing (0-360, 0=N) from point 1 toward point 2."""
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dl = math.radians(lon2 - lon1)
    y = math.sin(dl) * math.cos(p2)
    x = math.cos(p1) * math.sin(p2) - math.sin(p1) * math.cos(p2) * math.cos(dl)
    return (math.degrees(math.atan2(y, x)) + 360.0) % 360.0


def angular_diff(a, b):
    """Smallest absolute difference between two compass angles (0-180)."""
    d = abs((a - b) % 360.0)
    return min(d, 360.0 - d)


# --- pure: tile enumeration -----------------------------------------------

def quad_subdivide(box):
    """Split a (minLon, minLat, maxLon, maxLat) box into 4 quadrant boxes."""
    minlon, minlat, maxlon, maxlat = box
    mlon = (minlon + maxlon) / 2.0
    mlat = (minlat + maxlat) / 2.0
    return [
        (minlon, minlat, mlon, mlat),
        (mlon, minlat, maxlon, mlat),
        (minlon, mlat, mlon, maxlat),
        (mlon, mlat, maxlon, maxlat),
    ]


def grid_tiles(box, step_deg):
    """Cover `box` with a grid of ~step_deg tiles. Integer stepping (no fp drift)."""
    minlon, minlat, maxlon, maxlat = box
    ncols = max(1, math.ceil((maxlon - minlon) / step_deg))
    nrows = max(1, math.ceil((maxlat - minlat) / step_deg))
    for i in range(ncols):
        lo = minlon + i * step_deg
        hi = min(lo + step_deg, maxlon)
        for j in range(nrows):
            la = minlat + j * step_deg
            ha = min(la + step_deg, maxlat)
            yield (lo, la, hi, ha)


def _feature_count(stac):
    return len((stac or {}).get("features") or [])


# --- pure: STAC feature -> discovery image point --------------------------

def _compass(props):
    """Camera heading in degrees from the STAC picture properties, else None."""
    for key in ("view:azimuth", "pers:heading", "geovisio:heading"):
        v = props.get(key)
        if isinstance(v, (int, float)):
            return float(v) % 360.0
    return None


def _self_link(feat):
    for link in feat.get("links") or []:
        if isinstance(link, dict) and link.get("rel") == "self" and link.get("href"):
            return link["href"]
    return None


def image_page_url(image_id, base=PANORAMAX_BASE, self_href=None):
    """Human-facing Panoramax viewer deep link for a picture (attribution target)."""
    if image_id:
        return f"{base.rstrip('/')}/#focus=pic&pic={image_id}"
    return self_href or base.rstrip("/")


def parse_image_points(stac_json, base=PANORAMAX_BASE):
    """STAC FeatureCollection -> [image point] for pictures with a servable asset
    under an accepted licence. Each point:
        {image_id, lat, lon, compass_angle, sd/hd/thumb hrefs, author, license,
         image_page_url}."""
    out = []
    for feat in (stac_json or {}).get("features", []):
        assets_in = feat.get("assets") or {}
        hrefs = {}
        for key in px._ASSET_PREF:  # ("hd", "sd", "thumb")
            a = assets_in.get(key)
            if isinstance(a, dict) and a.get("href"):
                hrefs[key] = a["href"]
        if not hrefs:
            continue
        props = feat.get("properties") or {}
        lic = props.get("license")
        if lic is not None:
            # skip proprietary/all-rights-reserved AND any malformed non-string licence
            # (can't confirm it's attribution-safe) — one bad third-party record must not
            # abort the whole tile's parse. Missing licence (None) keeps the CC-BY-SA default.
            if not isinstance(lic, str) or lic.strip().lower() not in ACCEPTED_LICENSES:
                continue
        geom = feat.get("geometry") or {}
        coords = geom.get("coordinates")
        if isinstance(coords, list) and coords and isinstance(coords[0], list):
            coords = coords[0]
        if not (isinstance(coords, list) and len(coords) >= 2):
            continue  # no geo -> cannot spatial-match
        image_id = feat.get("id")
        out.append({
            "image_id": image_id,
            "lon": coords[0],
            "lat": coords[1],
            "compass_angle": _compass(props),
            "hd": hrefs.get("hd"),
            "sd": hrefs.get("sd"),
            "thumb": hrefs.get("thumb"),
            "author": props.get("geovisio:producer") or px._producer_from_providers(feat),
            "license": lic,
            "image_page_url": image_page_url(image_id, base, _self_link(feat)),
        })
    return out


def serving_href(img):
    """Hotlink URL for the listing_photos row: sd preferred (contract), then hd/thumb."""
    for key in ("sd", "hd", "thumb"):
        if img.get(key):
            return img[key]
    return ""


def is_writable_url(url):
    """True if `url` satisfies the applied `listing_photos_url_valid` CHECK
    (absolute http(s), length <= URL_MAXLEN). Guards against a relative STAC asset
    href — allowed by the spec — that would otherwise fail the DB CHECK on write."""
    return bool(url) and url[:8].lower().startswith(("http://", "https://")) \
        and len(url) <= URL_MAXLEN


# --- pure: attribution (per-image page link, contract string) -------------

def build_attribution(img):
    """Mandatory credit: '<author>, <licence> — Panoramax (<image page url>)'.

    Uses the per-item licence label and the per-image viewer link (NOT the bare
    site link the reused px.build_attribution emits — record N2). Reconcile the
    exact wording with Handoff D's renderer."""
    label = px._license_label(img.get("license")) or px.DEFAULT_LICENSE
    author = img.get("author") or "Panoramax contributors"
    page = img.get("image_page_url") or px.ATTRIBUTION_LINK
    return f"{author}, {label} — Panoramax ({page})"


# --- pure: special-category suppression ------------------------------------

def is_special_category(slug):
    """True if a business category must be suppressed from Panoramax storefronts."""
    if not slug:
        return False
    s = slug.strip().lower()
    if s in SPECIAL_CATEGORY_SLUGS:
        return True
    return any(s.startswith(p) for p in SPECIAL_CATEGORY_PREFIXES)


def business_category(biz):
    return ((biz or {}).get("public") or {}).get("category_slug")


def is_special_category_name(name):
    """True if a business NAME looks special-category (slug-less fallback).

    Turkish-folds before matching so ALL-CAPS signage ("DİŞ KLİNİĞİ") isn't missed.
    Cancels the match when a tech/repair override term is present (the "computer
    hospital" idiom) — those are electronics shops, not health facilities."""
    n = _fold_tr(name)
    if not n:
        return False
    if not any(k in n for k in SPECIAL_CATEGORY_NAME_KEYWORDS):
        return False
    if any(o in n for o in NON_SPECIAL_NAME_OVERRIDES):
        return False
    return True


def _effective_category_slug(biz):
    """Best category slug for a business, remapping the RAW `public.category` (filled on
    ~97% of slug-less rows) through the catalog taxonomy — the reliable signal the sparse
    `category_slug` (~20% filled) misses. None on failure / import issue (degrade safely)."""
    try:
        from catalog_categories import effective_category_slug
        return effective_category_slug(biz)
    except Exception:  # pragma: no cover - defensive: never let a mapping error un-suppress
        return None


def should_suppress(biz):
    """Suppress the Panoramax hotlink for a special-category business (KVKK Art.6).

    Three layers, because no single signal covers the catalog: (1) the pre-set
    `category_slug` (~20% filled); (2) the RAW `public.category` remapped through the
    taxonomy (~97% filled — catches an English/acronym-named clinic the name misses);
    (3) the Turkish name keywords (slug-less rows). Any one firing suppresses."""
    if is_special_category(business_category(biz)):
        return True
    if is_special_category(_effective_category_slug(biz)):
        return True
    return is_special_category_name((biz or {}).get("name"))


# --- spatial index --------------------------------------------------------

class SpatialGrid:
    """Bucket image points into a lat/lon grid so each business only tests nearby
    images (a local join over 1.69M businesses x ~735k images, no rate limit).

    Cell size = radius in latitude-degrees, so a same cell is exactly `radius` metres
    tall (±1 lat cell covers the radius). BUT a same-degree cell spans FEWER metres in
    LONGITUDE (× cos lat), so one lon cell is NARROWER than the radius — a point up to
    `radius` east of a business at its cell edge can land 2+ cells away. So the lon scan
    widens dynamically to ±ceil(1/cos lat) cells, which is exactly enough for
    k·cell_lon_metres ≥ radius at every Turkish latitude (a fixed 3×3 would silently drop
    matches near eastern cell boundaries — the reason a naïve grid under-covers).
    """

    def __init__(self, points, radius_m=DEFAULT_RADIUS_M):
        self.radius_m = radius_m
        self.cell = max(radius_m / px._EARTH_M_PER_DEG, 1e-6)  # degrees (= radius m in lat)
        self._buckets = {}
        for p in points:
            lat, lon = p.get("lat"), p.get("lon")
            if lat is None or lon is None:
                continue
            self._buckets.setdefault(self._key(lat, lon), []).append(p)

    def _key(self, lat, lon):
        return (int(math.floor(lat / self.cell)), int(math.floor(lon / self.cell)))

    def _nearby(self, lat, lon):
        ci, cj = self._key(lat, lon)
        # a lon cell is only cos(lat)·radius metres wide -> scan enough lon cells that
        # k·cell_lon_metres >= radius, i.e. k = ceil(1/cos lat). lat cell == radius -> ±1.
        cos_lat = max(math.cos(math.radians(lat)), 1e-6)
        n_lon = max(1, math.ceil(1.0 / cos_lat))
        for di in (-1, 0, 1):
            for dj in range(-n_lon, n_lon + 1):
                for p in self._buckets.get((ci + di, cj + dj), ()):
                    yield p

    def match_ranked(self, lat, lon, *, radius_m=None, fov_deg=DEFAULT_FOV_DEG):
        """All images within radius, best-first: FACING before non-facing, then nearest.
        Each element is (facing: bool, dist_m: float, image)."""
        radius_m = self.radius_m if radius_m is None else radius_m
        scored = []
        for img in self._nearby(lat, lon):
            d = haversine_m(lat, lon, img["lat"], img["lon"])
            if d > radius_m:
                continue
            compass = img.get("compass_angle")
            if compass is None:
                facing = False
            else:
                b = bearing_deg(img["lat"], img["lon"], lat, lon)
                facing = angular_diff(compass, b) <= fov_deg
            scored.append((facing, d, img))
        scored.sort(key=lambda t: (not t[0], t[1]))  # facing first, then nearest
        return scored

    def match(self, lat, lon, *, radius_m=None, fov_deg=DEFAULT_FOV_DEG):
        """Nearest FACING image within radius, else nearest within radius, else None."""
        ranked = self.match_ranked(lat, lon, radius_m=radius_m, fov_deg=fov_deg)
        return ranked[0][2] if ranked else None


# --- store-link row (shared contract) -------------------------------------

def to_listing_uuid(cid):
    """Canonical dashed UUID for a catalog id.

    Catalog ids are `uuid.uuid5(...).hex` (32 dashless hex chars). Supabase
    `listings.id` / `listing_photos.listing_id` are UUID columns; Postgres accepts
    dashless hex and normalises to dashed, and UUID equality is on the 128-bit value —
    so a dashed listing_id matches a listings row seeded from the same id regardless of
    dash style. We emit the canonical dashed form. A non-UUID id (test fixture / bad
    data) is returned unchanged so it fails loudly at the DB rather than silently."""
    try:
        return str(uuid.UUID(str(cid)))
    except (ValueError, AttributeError, TypeError):
        return cid


def build_photo_row(biz, img, *, is_primary=True):
    """A Supabase `listing_photos` row for a matched (business, image) pair.

    Contract (record §6): source='panoramax', url=<sd href>, attribution,
    status='active', is_primary iff the business has no primary yet, plus the
    fallback columns provider_image_id / captured_lat / captured_lon (Handoff B).

    `listing_id` is the catalog id normalised to a dashed UUID (see to_listing_uuid).
    The parent listings row is guaranteed to exist because the go-live writer
    upserts it first (ensure_listing_row, mirroring the ministry-facts resolver) —
    catalog businesses have no Supabase listings row until mirrored.

    attribution is truncated to ATTRIBUTION_MAXLEN so it satisfies the applied
    `listing_photos_attribution_len` CHECK even for a pathologically long producer."""
    attribution = build_attribution(img)
    if attribution and len(attribution) > ATTRIBUTION_MAXLEN:
        attribution = attribution[:ATTRIBUTION_MAXLEN]
    return {
        "listing_id": to_listing_uuid(biz.get("id")),
        "url": serving_href(img),
        "source": "panoramax",
        "attribution": attribution,
        "status": "active",
        "is_primary": is_primary,
        "provider_image_id": img.get("image_id"),
        "captured_lat": img.get("lat"),
        "captured_lon": img.get("lon"),
    }


def ensure_listing_row(biz):
    """A minimal Supabase `listings` upsert row mirroring a catalog business, so the
    `listing_photos.listing_id` FK resolves. The 1.8M catalog lives in DynamoDB/Turso
    only — a business has NO Supabase listings row until mirrored (same gap the ministry
    resolver fills via `_ensure_supabase_listing`; app reviews/facts rely on the same
    mirroring). Upsert on_conflict='id' is idempotent + additive: a richer cutover seed
    or a prior review-mirror keeps its fields. Returns None if the business can't form a
    valid row (no id, or no city_code — `listings_location_check` requires it for a
    business; catalog is 100% city_code, but guard anyway)."""
    from ministry_facts.core.slugify import listing_slug  # reuse the canonical slugger

    cid = biz.get("id")
    pub = biz.get("public") or {}
    city_code = pub.get("city_code")
    if not cid or not city_code:
        return None
    lid = to_listing_uuid(cid)
    name = (biz.get("name") or "?")[:255]
    row = {
        "id": lid,
        "name": name,
        "slug": listing_slug(name, lid),
        "entity_type": "business",
        "status": "active",
        "source": "catalog",
        "city_code": city_code,
    }
    lat, lon = biz.get("lat"), biz.get("lon")
    if lat is not None and lon is not None:
        row["latitude"] = lat
        row["longitude"] = lon
    return row


# --- impure: STAC fetch (injected in tests / discovery) -------------------

def _default_fetch(box, limit):  # pragma: no cover - live network
    import requests

    params = {"bbox": ",".join(f"{v:.6f}" for v in box), "limit": limit}
    resp = requests.get(PANORAMAX_BASE + SEARCH_PATH, params=params, timeout=90,
                        headers={"User-Agent": "BilincApp/1.0 (https://bilinc.app)"})
    resp.raise_for_status()
    return resp.json()


# --- tile-scan driver (subdivide-on-cap, throttled, resumable) ------------

class Throttle:
    """Minimum-interval limiter between tile calls (Panoramax rate-limit courtesy).
    `now`/`sleep` are injected so the wait maths unit-test with no real time."""

    def __init__(self, min_interval_s=0.0, *, now=time.monotonic, sleep=time.sleep):
        self.min_interval = min_interval_s
        self._now, self._sleep = now, sleep
        self._last = None

    def __call__(self):
        if self.min_interval <= 0:
            return
        if self._last is not None:
            gap = self._now() - self._last
            if gap < self.min_interval:
                self._sleep(self.min_interval - gap)
        self._last = self._now()


def _box_key(box):
    """Stable string key for a tile box (rounded so fp jitter can't split a tile)."""
    return ",".join(f"{v:.6f}" for v in box)


class ScanCheckpoint:
    """Append-only resume log for the tile scan. One JSON line per COMPLETED box:
    `{"b": key, "c": 1}` for a capped (subdivided) box, or `{"b": key, "c": 0,
    "p": [points]}` for a leaf with its collected image points. On reload it rebuilds
    the point set + which boxes are done/capped, so a resume re-derives the exact work
    tree (skip done boxes; re-expand a capped box's children) without re-fetching."""

    def __init__(self, path):
        self.path = Path(path)
        self.points = {}
        self.done = set()
        self.capped = set()
        self._fh = None
        if self.path.exists():
            with open(self.path, encoding="utf-8") as fh:
                for line in fh:
                    line = line.strip()
                    if not line:
                        continue
                    try:
                        rec = json.loads(line)
                    except ValueError:
                        continue
                    bk = rec.get("b")
                    if bk is None:
                        continue
                    self.done.add(bk)
                    if rec.get("c"):
                        self.capped.add(bk)
                    for p in rec.get("p") or []:
                        iid = p.get("image_id")
                        if iid and iid not in self.points:
                            self.points[iid] = p

    def _write(self, rec):
        if self._fh is None:  # pragma: no cover - real file handle, exercised via record*
            self.path.parent.mkdir(parents=True, exist_ok=True)
            self._fh = open(self.path, "a", encoding="utf-8")
        self._fh.write(json.dumps(rec, ensure_ascii=False) + "\n")
        self._fh.flush()

    def record_capped(self, bk):
        self._write({"b": bk, "c": 1})

    def record_leaf(self, bk, points):
        self._write({"b": bk, "c": 0, "p": points})

    def close(self):  # pragma: no cover - trivial
        if self._fh is not None:
            self._fh.close()
            self._fh = None


def enumerate_images(fetch, box=TURKEY_BBOX, *, limit=DEFAULT_TILE_LIMIT,
                     base=PANORAMAX_BASE, max_depth=MAX_SUBDIVIDE_DEPTH,
                     throttle=None, checkpoint=None, _out=None):
    """Iteratively tile-scan `box`, subdividing any tile that hits `limit` features.

    `fetch(box, limit) -> STAC dict` is injected. Returns {image_id: image_point},
    deduped across overlapping tiles. `throttle()` (if given) is called before each
    fetch. `checkpoint` (ScanCheckpoint) makes the scan RESUMABLE: already-completed
    boxes are skipped without re-fetching, capped boxes re-expand their children, and
    each completed box is logged so a crash mid-scan resumes where it left off.

    Iterative (explicit stack) not recursive — so a resume can replay the checkpoint's
    completed boxes and rebuild the work tree deterministically."""
    if _out is not None:
        out = _out
    elif checkpoint is not None:
        out = checkpoint.points
    else:
        out = {}
    done = checkpoint.done if checkpoint is not None else set()
    capped = checkpoint.capped if checkpoint is not None else set()
    stack = [(box, max_depth)]
    while stack:
        b, depth = stack.pop()
        bk = _box_key(b)
        if bk in done:  # resume: skip re-fetch, but re-expand a capped box's children
            if bk in capped and depth > 0:
                stack.extend((sub, depth - 1) for sub in quad_subdivide(b))
            continue
        if throttle is not None:
            throttle()
        stac = fetch(b, limit)
        if _feature_count(stac) >= limit and depth > 0:
            done.add(bk)
            capped.add(bk)
            if checkpoint is not None:
                checkpoint.record_capped(bk)
            stack.extend((sub, depth - 1) for sub in quad_subdivide(b))
        else:
            pts = parse_image_points(stac, base)
            for p in pts:
                iid = p.get("image_id")
                if iid and iid not in out:
                    out[iid] = p
            done.add(bk)
            if checkpoint is not None:
                checkpoint.record_leaf(bk, pts)
    return out


# --- discovery orchestration ----------------------------------------------

def discover(businesses, image_points, *, ledger=None, radius_m=DEFAULT_RADIUS_M,
             fov_deg=DEFAULT_FOV_DEG, suppress=should_suppress, ensure_fn=None,
             write_fn=None, dry_run=True, limit=None, max_image_reuse=None):
    """Match businesses to street images and (unless dry_run) store-link them.

    `businesses` is an iterable of catalog business rows ({id, lat, lon, public:{
    category_slug, city_code}, name}). `image_points` is an iterable of parsed image
    points (or a prebuilt SpatialGrid). Returns a tally + one sample row.

    On a real run (not dry_run) each matched business first has its Supabase `listings`
    row mirrored via `ensure_fn(biz)` (so the photo FK resolves), then the photo is
    written; the outcome is recorded in the ledger so a resume skips it. `ensure_fn`
    returning falsy = transient failure -> NOT recorded, retried on resume.

    `max_image_reuse` caps how many businesses one image may become primary for (None =
    unlimited, the contract default) so a single street photo can't front dozens of shops.

    A DRY RUN writes NOTHING — not the DB and not the ledger — so it can't poison a
    later --write into skipping those businesses as already 'done'. Stats split matches
    into `facing` (camera pointed at the shop) vs `nearest` (fallback) to gauge how much
    of the corpus is useful storefront imagery vs incidental roadside."""
    grid = image_points if isinstance(image_points, SpatialGrid) \
        else SpatialGrid(image_points, radius_m)
    stats = {"scanned": 0, "matched": 0, "facing": 0, "nearest": 0,
             "suppressed": 0, "no_match": 0, "reuse_skipped": 0, "skipped": 0,
             "written": 0, "ensure_failed": 0, "write_failed": 0, "sample": None}
    used = {}  # image_id -> times assigned as a primary (reuse cap)
    for biz in businesses:
        bid = biz.get("id")
        lat, lon = biz.get("lat"), biz.get("lon")
        if bid is None or lat is None or lon is None:
            continue
        if ledger is not None and ledger.is_done(bid):
            stats["skipped"] += 1
            continue
        stats["scanned"] += 1
        if suppress(biz):
            stats["suppressed"] += 1
            if ledger is not None and not dry_run:
                ledger.record(bid, "none")  # cached: don't re-scan a suppressed biz
            if limit is not None and stats["scanned"] >= limit:
                break
            continue
        ranked = grid.match_ranked(lat, lon, radius_m=radius_m, fov_deg=fov_deg)
        chosen, chosen_facing = None, False
        for facing, _d, img in ranked:
            iid = img.get("image_id")
            if (max_image_reuse is not None and iid is not None
                    and used.get(iid, 0) >= max_image_reuse):
                continue  # this image is already primary for enough shops
            if not is_writable_url(serving_href(img)):
                continue  # relative/oversize href would fail the url CHECK — unusable
            chosen, chosen_facing = img, facing
            break
        if chosen is None:
            if ranked:
                # candidates existed but none was assignable (all over the reuse cap or
                # unwritable url) — NOT cached: it's a policy/data skip a later run (higher
                # cap, fixed hrefs) may cover, so leave it retryable.
                stats["reuse_skipped"] += 1
            else:
                stats["no_match"] += 1  # real coverage gap — cache it so a resume skips
                if ledger is not None and not dry_run:
                    ledger.record(bid, "none")
        else:
            row = build_photo_row(biz, chosen)
            stats["matched"] += 1
            stats["facing" if chosen_facing else "nearest"] += 1
            iid = chosen.get("image_id")
            if iid is not None:
                used[iid] = used.get(iid, 0) + 1
            if stats["sample"] is None:
                stats["sample"] = row
            if not dry_run and write_fn is not None:
                # mirror the listings row FIRST so the photo FK resolves. A transient
                # ensure failure is left UNRECORDED so the resume retries it.
                if ensure_fn is not None and not ensure_fn(biz):
                    stats["ensure_failed"] += 1
                else:
                    # A persistent write failure raises (fail-loud). Catch it per-row so
                    # one poison row can't halt (and re-halt on resume) a multi-day batch:
                    # count it, leave it UNRECORDED (retried), keep going. Record 'ok' ONLY
                    # on a truthy write (falsy = transient). The writer arbitrates the
                    # is_primary 409 collision (S1) internally.
                    try:
                        wrote = write_fn(row)
                    except Exception:
                        stats["write_failed"] += 1
                    else:
                        if wrote:
                            stats["written"] += 1
                            if ledger is not None:
                                ledger.record(bid, "ok")
        if limit is not None and stats["scanned"] >= limit:
            break
    return stats


# --- go-live Supabase writer (GATED — spends; run on the user's box) -------

# --- HTTP retry/backoff (testable; injected clock) ------------------------

RETRY_STATUSES = (429, 500, 502, 503, 504)


def request_with_retry(do_request, *, max_attempts=5, base_delay=0.5,
                       sleep=time.sleep, retry_statuses=RETRY_STATUSES):
    """Call `do_request() -> response`, retrying transient failures with exponential
    backoff. A raised exception (network error) or a `response.status_code` in
    `retry_statuses` (rate-limit / 5xx) is retried; a `Retry-After` header, if present,
    raises the delay floor. Returns the final response (the caller inspects its status)
    or re-raises the last exception once attempts are exhausted with no response.

    Pure w.r.t. IO — `do_request`/`sleep` are injected, so the backoff schedule and
    give-up behaviour unit-test offline with no network or real time."""
    last_exc = None
    resp = None
    for attempt in range(max_attempts):
        try:
            resp = do_request()
        except Exception as e:  # transient network error -> retry
            last_exc, resp = e, None
        if resp is not None and resp.status_code not in retry_statuses:
            return resp
        if attempt == max_attempts - 1:
            break
        delay = base_delay * (2 ** attempt)
        ra = getattr(resp, "headers", {}).get("Retry-After") if resp is not None else None
        if ra:
            try:
                delay = max(delay, float(ra))
            except (ValueError, TypeError):
                pass
        sleep(delay)
    if resp is None and last_exc is not None:
        raise last_exc
    return resp


# --- go-live write logic (testable; POST is injected) ---------------------

def insert_photo_row(post, row, *, sleep=time.sleep):
    """Insert one `listing_photos` row via injected `post(json_body) -> response`.

    Retries transient failures (request_with_retry). Arbitrates the
    `idx_listing_photos_primary` partial-unique collision (S1): on the primary-row 409
    it retries once with is_primary=false, so a racing Layer-C primary is never clobbered
    (a 409 on a non-primary row is a real error and re-raises). Returns True; raises on a
    persistent non-retryable failure. Pure w.r.t. IO — `post`/`sleep` injected → tested."""
    resp = request_with_retry(lambda: post(row), sleep=sleep)
    if resp.status_code == 409 and row.get("is_primary"):
        resp = request_with_retry(lambda: post({**row, "is_primary": False}), sleep=sleep)
    resp.raise_for_status()
    return True


def upsert_listing_row(post, biz, *, sleep=time.sleep):
    """Upsert the mirror `listings` row for a catalog business via injected `post`.

    Returns False (never raises) when the business can't form a valid row or the upsert
    fails persistently, so the discover loop leaves it unrecorded for the resume. The
    caller wires `post` to an INSERT..ON CONFLICT DO NOTHING (ignore-duplicates)."""
    row = ensure_listing_row(biz)
    if row is None:
        return False
    try:
        resp = request_with_retry(lambda: post(row), sleep=sleep)
        resp.raise_for_status()
        return True
    except Exception:
        return False


# --- go-live Supabase writers (GATED — spend; run on the user's box) -------

def _supabase_ensure_writer():  # pragma: no cover - live Supabase REST wiring, gated
    """Return ensure_fn(biz)->bool upserting the mirror `listings` row (on_conflict=id).

    Mirrors the ministry resolver: a catalog business has no Supabase listings row until
    written here, and the photo FK needs it. Requires SUPABASE_URL + SUPABASE_SERVICE_KEY."""
    import requests

    url = os.environ["SUPABASE_URL"].rstrip("/") + "/rest/v1/listings?on_conflict=id"
    key = os.environ["SUPABASE_SERVICE_KEY"]
    # ignore-duplicates (INSERT .. ON CONFLICT DO NOTHING), NOT merge: an "ensure exists"
    # must create the mirror only when absent — never overwrite a richer cutover/owner
    # row or resurrect an admin-set status='removed' back to 'active'.
    headers = {
        "apikey": key, "Authorization": f"Bearer {key}",
        "Content-Type": "application/json",
        "Prefer": "resolution=ignore-duplicates,return=minimal",
        "User-Agent": "BilincApp/1.0 (https://bilinc.app)",
    }
    post = lambda body: requests.post(url, headers=headers, json=body, timeout=60)  # noqa: E731
    return lambda biz: upsert_listing_row(post, biz)


def _supabase_writer():  # pragma: no cover - live Supabase REST wiring, gated
    """Return a write_fn(row)->bool inserting into Supabase `listing_photos`.

    Requires SUPABASE_URL + SUPABASE_SERVICE_KEY. The retry + 409-demote logic lives in
    the tested `insert_photo_row`; this only wires the HTTP POST."""
    import requests

    url = os.environ["SUPABASE_URL"].rstrip("/") + "/rest/v1/listing_photos"
    key = os.environ["SUPABASE_SERVICE_KEY"]
    headers = {
        "apikey": key, "Authorization": f"Bearer {key}",
        "Content-Type": "application/json", "Prefer": "return=minimal",
        "User-Agent": "BilincApp/1.0 (https://bilinc.app)",
    }
    post = lambda body: requests.post(url, headers=headers, json=body, timeout=60)  # noqa: E731
    return lambda row: insert_photo_row(post, row)


def _iter_businesses(path):  # pragma: no cover - go-live streaming I/O (1.3 GB)
    with open(path, encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if line:
                yield json.loads(line)


def main(argv=None):  # pragma: no cover - CLI wiring / gated spend step
    ap = argparse.ArgumentParser(
        description="Panoramax storefront discovery: tile-scan TR + spatial-match + "
                    "store-link listing_photos (dry-run by default; --write spends).")
    ap.add_argument("--write", action="store_true",
                    help="GATED go-live step — writes listing_photos to Supabase")
    ap.add_argument("--input", default="data/catalog/business.jsonl",
                    help="canonical business.jsonl (streamed)")
    ap.add_argument("--ledger", default="data/panoramax_discovery_ledger.jsonl",
                    help="resume ledger (append-only)")
    ap.add_argument("--base", default=PANORAMAX_BASE, help="Panoramax API base URL")
    ap.add_argument("--bbox", help="minLon,minLat,maxLon,maxLat (default: Turkey)")
    ap.add_argument("--radius", type=float, default=DEFAULT_RADIUS_M,
                    help="match radius in metres (default 30)")
    ap.add_argument("--fov", type=float, default=DEFAULT_FOV_DEG,
                    help="facing tolerance in degrees (default 60)")
    ap.add_argument("--tile-limit", type=int, default=DEFAULT_TILE_LIMIT,
                    help="per-tile feature cap before subdividing (default 10000)")
    ap.add_argument("--limit", type=int, default=None,
                    help="stop after N businesses scanned (testing)")
    ap.add_argument("--max-reuse", type=int, default=None,
                    help="cap how many shops one image may be primary for (default: unlimited)")
    ap.add_argument("--checkpoint", default="data/panoramax_scan_checkpoint.jsonl",
                    help="resumable tile-scan checkpoint (append-only)")
    ap.add_argument("--scan-interval", type=float, default=0.2,
                    help="min seconds between Panoramax tile calls (rate-limit courtesy)")
    args = ap.parse_args(argv)

    box = TURKEY_BBOX
    if args.bbox:
        box = tuple(float(v) for v in args.bbox.split(","))

    print(f"panoramax-discovery: tile-scanning {box} ...")
    throttle = Throttle(args.scan_interval)
    checkpoint = ScanCheckpoint(args.checkpoint)
    points = enumerate_images(_default_fetch, box, limit=args.tile_limit, base=args.base,
                              throttle=throttle, checkpoint=checkpoint)
    checkpoint.close()
    print(f"panoramax-discovery: collected {len(points)} unique image points")

    ledger = Ledger(args.ledger)
    write_fn = _supabase_writer() if args.write else None
    ensure_fn = _supabase_ensure_writer() if args.write else None
    try:
        stats = discover(_iter_businesses(args.input), points.values(),
                         ledger=ledger, radius_m=args.radius, fov_deg=args.fov,
                         ensure_fn=ensure_fn, write_fn=write_fn,
                         dry_run=not args.write, limit=args.limit,
                         max_image_reuse=args.max_reuse)
    finally:
        ledger.close()

    sample = stats.pop("sample", None)
    print(f"panoramax-discovery: {stats}")
    matched = stats["matched"]
    facing_pct = (100.0 * stats["facing"] / matched) if matched else 0.0
    print(f"  covered businesses (matched) = {matched}  "
          f"(facing {stats['facing']} / {facing_pct:.0f}%, nearest {stats['nearest']})")
    print(f"  suppressed (special-category) = {stats['suppressed']}  "
          f"no_match = {stats['no_match']}  reuse_skipped = {stats['reuse_skipped']}")
    if args.write:
        print(f"  written = {stats['written']}  ensure_failed = {stats['ensure_failed']}  "
              f"write_failed = {stats['write_failed']}")
    if sample is not None:
        print("  sample listing_photos row:")
        print(json.dumps(sample, ensure_ascii=False, indent=2))
    if not args.write:
        print("  DRY RUN — nothing written. Re-run with --write on your box to store-link.")


if __name__ == "__main__":  # pragma: no cover
    main()

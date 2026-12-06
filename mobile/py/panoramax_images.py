#!/usr/bin/env python3
"""Panoramax street-level storefront images — STAC adapter (pure parse/attrib helpers).

Panoramax is open, OSM/IGN-aligned street-level imagery (CC-BY-SA / Licence
Ouverte / Etalab). We use it to *seed* business storefront photos before users
crowdsource their own.

HOTLINK MODEL (decided 2026-07-11, `docs/research/2026-07-11-storefront-images-
decision.md`): Panoramax asset URLs are **stable**, so we HOTLINK them (store the
Panoramax URL on the listing, NO download / NO rehost, ~$0). The one-time server
tile-scan + spatial-match + store-link that consumes this adapter's pure helpers
lives in `panoramax_discovery.py`. We MUST keep the per-item credit + a link back
to Panoramax (CC-BY-SA author attribution is mandatory).

The rehost path below (`PanoramaxProvider.image_bytes`, `_default_download`, and
the `street_imagery.enrich`/`r2_store`/`image_pipeline` loop) is REFERENCE-ONLY /
dead for the storefront route — kept for the deferred Mapillary add (whose URLs
expire and DO need rehosting). The discovery module never calls it.

API shape (verified against the public instance https://api.panoramax.xyz):
  * STAC item-search:  GET {base}/api/search?bbox=minLon,minLat,maxLon,maxLat&limit=N
    -> a GeoJSON FeatureCollection of pictures.
  * Each Feature (a single picture) carries:
      properties.datetime, properties.license (e.g. "etalab-2.0" / "CC-BY-SA-4.0"),
      properties["geovisio:producer"], and a top-level providers[] array.
      assets.hd / assets.sd / assets.thumb  -> {href, type:"image/jpeg", roles:[...]}
    We pick the largest asset (hd > sd > thumb) for the bytes we rehost.

This module owns only the Panoramax-specific bits; the find -> download -> Pillow
ladder -> R2 -> photo loop lives in `street_imagery.enrich`, which REFUSES without
write=True. The HTTP fetch/download sit behind injectable callables so the parser,
bbox builder and attribution unit-test offline with zero network and zero spend.

`source` value emitted to serving photos[] is "panoramax" — add it to
db/photo_sources.sql's listing_photos CHECK before a live --write run.
"""
import argparse
import json
import math
import os
from pathlib import Path

import street_imagery

try:  # .env is optional; the base URL has a working public default
    from dotenv import load_dotenv

    load_dotenv(Path(__file__).parent / ".env")
except Exception:  # pragma: no cover - dotenv absent / unreadable .env
    pass

PANORAMAX_BASE = os.environ.get("PANORAMAX_BASE", "https://api.panoramax.xyz").rstrip("/")
SEARCH_PATH = "/api/search"

# Bbox half-extent around a business point + how many candidates to pull.
DEFAULT_RADIUS_M = 30
DEFAULT_LIMIT = 5

# Largest-first asset preference for the bytes we rehost.
_ASSET_PREF = ("hd", "sd", "thumb")

# Panoramax items almost always carry a license; CC-BY-SA 4.0 is the safe default
# when one is somehow missing (matches the wider Panoramax/OSM corpus).
DEFAULT_LICENSE = "CC-BY-SA 4.0"
ATTRIBUTION_LINK = "https://panoramax.xyz"

# Map the machine license codes Panoramax stores onto human-facing labels.
_LICENSE_LABELS = {
    "etalab-2.0": "Licence Ouverte / Etalab 2.0",
    "cc-by-sa-4.0": "CC-BY-SA 4.0",
    "cc-by-sa": "CC-BY-SA 4.0",
    "cc-by-4.0": "CC-BY 4.0",
    "cc-by": "CC-BY 4.0",
    "cc0-1.0": "CC0 1.0",
    "cc0": "CC0 1.0",
    "proprietary": "all rights reserved",
}

_EARTH_M_PER_DEG = 111_320.0  # metres per degree of latitude (good enough for a bbox)


# --- pure: bounding box around a point ------------------------------------

def bbox(lat, lon, radius_m=DEFAULT_RADIUS_M):
    """(minLon, minLat, maxLon, maxLat) box ~radius_m around (lat, lon)."""
    dlat = radius_m / _EARTH_M_PER_DEG
    cos_lat = max(math.cos(math.radians(lat)), 1e-6)
    dlon = radius_m / (_EARTH_M_PER_DEG * cos_lat)
    return (lon - dlon, lat - dlat, lon + dlon, lat + dlat)


def bbox_str(lat, lon, radius_m=DEFAULT_RADIUS_M):
    """STAC `bbox` query value: 'minLon,minLat,maxLon,maxLat'."""
    return ",".join(f"{v:.6f}" for v in bbox(lat, lon, radius_m))


# --- pure: STAC FeatureCollection -> normalised image records -------------

def _producer_from_providers(feat):
    for prov in feat.get("providers") or []:
        roles = prov.get("roles") or []
        if "producer" in roles and prov.get("name"):
            return prov["name"]
    return None


def parse_items(stac_json):
    """STAC FeatureCollection -> [{id, assets:{hd/sd/thumb:href}, license,
    producer, datetime, coordinates}] for pictures that carry a usable asset."""
    out = []
    for feat in (stac_json or {}).get("features", []):
        assets_in = feat.get("assets") or {}
        hrefs = {}
        for key in _ASSET_PREF:
            a = assets_in.get(key)
            if isinstance(a, dict) and a.get("href"):
                hrefs[key] = a["href"]
        if not hrefs:
            continue  # nothing servable on this item
        props = feat.get("properties") or {}
        geom = feat.get("geometry") or {}
        coords = geom.get("coordinates")
        if isinstance(coords, list) and coords and isinstance(coords[0], list):
            coords = coords[0]  # tolerate a degenerate multi/line geometry
        out.append({
            "id": feat.get("id"),
            "assets": hrefs,
            "license": props.get("license"),
            "producer": props.get("geovisio:producer") or _producer_from_providers(feat),
            "datetime": props.get("datetime"),
            "coordinates": coords,
        })
    return out


def best_asset_href(img):
    """Largest available asset href (hd > sd > thumb), '' if none."""
    assets = (img or {}).get("assets") or {}
    for key in _ASSET_PREF:
        if assets.get(key):
            return assets[key]
    return ""


# --- pure: attribution (reads the per-item license) -----------------------

def _license_label(code):
    if not code:
        return ""
    return _LICENSE_LABELS.get(code.strip().lower(), code.strip())


def build_attribution(img):
    """Mandatory credit string: producer + per-item license + Panoramax link."""
    label = _license_label((img or {}).get("license")) or DEFAULT_LICENSE
    producer = (img or {}).get("producer")
    who = producer or "Panoramax contributors"
    return f"© {who}, {label} — via Panoramax ({ATTRIBUTION_LINK})"


# --- impure helpers (NOT exercised by tests; injected for the loop) -------

def _default_fetch(url, params=None):  # pragma: no cover - live network
    import requests

    resp = requests.get(url, params=params, timeout=60,
                        headers={"User-Agent": "BilincApp/1.0 (https://bilinc.app)"})
    resp.raise_for_status()
    return resp.json()


def _default_download(href):  # pragma: no cover - live network
    import requests

    resp = requests.get(href, timeout=120,
                        headers={"User-Agent": "BilincApp/1.0 (https://bilinc.app)"})
    resp.raise_for_status()
    return resp.content


def _dist2(lat, lon, coords):
    """Squared planar distance (deg, lon cos-scaled) from a point to coords."""
    if not coords or len(coords) < 2:
        return float("inf")
    clon, clat = coords[0], coords[1]
    dlat = clat - lat
    dlon = (clon - lon) * math.cos(math.radians(lat))
    return dlat * dlat + dlon * dlon


# --- the Provider adapter -------------------------------------------------

class PanoramaxProvider:
    """street_imagery.Provider over the Panoramax STAC API.

    `fetch(url, params)->dict` and `download(href)->bytes` are injectable so the
    adapter unit-tests offline; production defaults hit Panoramax over HTTP.
    """

    name = "panoramax"

    def __init__(self, *, base=PANORAMAX_BASE, radius_m=DEFAULT_RADIUS_M,
                 limit=DEFAULT_LIMIT, fetch=None, download=None):
        self.base = base.rstrip("/")
        self.radius_m = radius_m
        self.limit = limit
        self._fetch = fetch or _default_fetch
        self._download = download or _default_download

    def search(self, lat, lon):
        """Nearby pictures, nearest-first. [] when geo is missing / on error."""
        if lat is None or lon is None:
            return []
        params = {"bbox": bbox_str(lat, lon, self.radius_m), "limit": self.limit}
        try:
            data = self._fetch(self.base + SEARCH_PATH, params)
        except Exception:
            return []
        items = parse_items(data)
        items.sort(key=lambda im: _dist2(lat, lon, im.get("coordinates")))
        return items

    def image_bytes(self, img):
        """Download the largest asset for a picture. b'' on no-asset / error."""
        href = best_asset_href(img)
        if not href:
            return b""
        try:
            return self._download(href) or b""
        except Exception:
            return b""

    def attribution(self, img):
        return build_attribution(img)


# --- CLI: gated go-live enrichment ----------------------------------------

def _load_businesses(path):  # pragma: no cover - I/O glue
    """Read [{id,lat,lon}] from a JSONL file; [] when no path is given."""
    if not path:
        return []
    rows = []
    with open(path, encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if line:
                rows.append(json.loads(line))
    return rows


def main(argv=None):  # pragma: no cover - CLI wiring / gated spend step
    parser = argparse.ArgumentParser(
        description="Seed business photos from Panoramax street imagery (GATED)")
    parser.add_argument("--write", action="store_true",
                        help="GATED go-live step — downloads + rehosts to R2 (spends)")
    parser.add_argument("--input", help="JSONL of {id,lat,lon} businesses to enrich")
    parser.add_argument("--base", default=PANORAMAX_BASE, help="Panoramax API base URL")
    parser.add_argument("--radius", type=int, default=DEFAULT_RADIUS_M,
                        help="search radius in metres (default 30)")
    parser.add_argument("--limit", type=int, default=DEFAULT_LIMIT,
                        help="candidates per business (default 5)")
    args = parser.parse_args(argv)

    provider = PanoramaxProvider(base=args.base, radius_m=args.radius, limit=args.limit)
    businesses = _load_businesses(args.input)
    # enrich() itself raises SystemExit unless write=True — the spend gate.
    result = street_imagery.enrich(provider, businesses, write=args.write)
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":  # pragma: no cover
    main()

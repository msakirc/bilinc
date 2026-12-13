#!/usr/bin/env python3
"""Mapillary street-level storefront images — `Provider` adapter for street_imagery.

Mapillary is the only realistic legal source of storefront photos for the Turkish
long-tail catalog before users start crowdsourcing. It exposes street-level images
queryable by bounding box; the served URLs EXPIRE, so we cannot hotlink — the shared
loop in street_imagery downloads the bytes, runs the Pillow ladder, and rehosts to R2.

Rules that shape this module (Mapillary ToS §5 / §11):
  * API ONLY — no scraping.
  * image URLs EXPIRE -> rehost the bytes (street_imagery / image_pipeline / r2_store).
  * MUST credit CC BY-SA 4.0 and link back (the client also renders the Mapillary logo);
    that credit + link lives in `attribution()`.

This file implements the small `Provider` contract street_imagery.enrich() drives:

    name = "mapillary"                  # becomes serving photos[].source
    search(lat, lon) -> [imgrec]        # nearby images ([] if no geo / none found)
    image_bytes(imgrec) -> bytes        # download the (expiring) thumb (b"" on fail)
    attribution(imgrec) -> str          # mandatory CC BY-SA 4.0 credit + link back

The HTTP GET + access token sit behind injected `fetch` / `download` callables (default
to real `requests`), so the pure parser/bbox/attribution and the enrich integration
unit-test offline with no network, no token, and no spend. Everything that touches the
wire or R2 is gated behind `--write`; `main()` refuses without it.

Graph API shape (verified against current docs, June 2026):
    GET https://graph.mapillary.com/images
        ?access_token=MLY|...                       (or Authorization: OAuth MLY|...)
        &bbox=minLon,minLat,maxLon,maxLat           (area must be < 0.01 deg^2)
        &fields=id,thumb_2048_url,thumb_1024_url,captured_at,geometry,compass_angle,is_pano
        &limit=N
    -> {"data": [{"id": "...", "thumb_2048_url": "https://...<expiring>",
                  "captured_at": 1609459200000,
                  "geometry": {"type": "Point", "coordinates": [lon, lat]},
                  "compass_angle": 270.5, "is_pano": false}, ...]}

New `source` values must be added to db/photo_sources.sql's listing_photos CHECK.
"""
import argparse
import math
import os
from pathlib import Path

from dotenv import load_dotenv

import image_pipeline
import r2_store
import street_imagery

load_dotenv(Path(__file__).parent / ".env")

MAPILLARY_TOKEN = os.environ.get("MAPILLARY_TOKEN", "")
GRAPH_API = "https://graph.mapillary.com/images"

# Fields we ask the Graph API for. thumb_*_url are the expiring image URLs; geometry
# is a GeoJSON Point; is_pano lets us drop 360° images (poor storefront cards).
FIELDS = "id,thumb_2048_url,thumb_1024_url,captured_at,geometry,compass_angle,is_pano"

# Thumb preference, largest-first: 2048 is the biggest *named* thumb, plenty given the
# image_pipeline ladder caps the stored original at 1600px.
_THUMB_PREF = ("thumb_2048_url", "thumb_1024_url", "thumb_original_url")

# A degree of latitude is ~111.32 km everywhere; longitude shrinks by cos(lat).
_M_PER_DEG_LAT = 111_320.0

# Default search box radius (metres) around a business and max images to consider.
DEFAULT_RADIUS_M = 30
DEFAULT_LIMIT = 5


# --------------------------------------------------------------------------- pure
def build_bbox(lat: float, lon: float, radius_m: float = DEFAULT_RADIUS_M) -> tuple:
    """A small (minLon, minLat, maxLon, maxLat) box ~radius_m around a point.

    Metres -> degrees: latitude is uniform; longitude is scaled by cos(lat). The
    Graph API rejects boxes whose area is >= 0.01 deg^2, so radius_m stays tens of m.
    """
    dlat = radius_m / _M_PER_DEG_LAT
    dlon = radius_m / (_M_PER_DEG_LAT * max(math.cos(math.radians(lat)), 1e-6))
    return (lon - dlon, lat - dlat, lon + dlon, lat + dlat)


def _largest_thumb(rec: dict) -> str:
    for key in _THUMB_PREF:
        url = rec.get(key)
        if url:
            return url
    return ""


def parse_images(graph_json: dict) -> list:
    """Graph API JSON -> [{"id","url","captured_at","lon","lat","compass_angle"}].

    Picks the largest available thumb as `url` (what image_bytes downloads), flattens
    the GeoJSON Point to lon/lat, and skips records with no thumb or that are panoramas.
    """
    out = []
    for rec in (graph_json or {}).get("data", []) or []:
        if rec.get("is_pano"):
            continue
        url = _largest_thumb(rec)
        if not url:
            continue
        coords = (rec.get("geometry") or {}).get("coordinates") or [None, None]
        out.append({
            "id": rec.get("id"),
            "url": url,
            "captured_at": rec.get("captured_at"),
            "lon": coords[0],
            "lat": coords[1],
            "compass_angle": rec.get("compass_angle"),
        })
    return out


# --------------------------------------------------------------------- network deps
def _default_fetch(params: dict) -> dict:  # pragma: no cover - real Graph API call
    import requests
    resp = requests.get(GRAPH_API, params=params, timeout=60)
    resp.raise_for_status()
    return resp.json()


def _default_download(url: str) -> bytes:  # pragma: no cover - real image download
    import requests
    resp = requests.get(url, timeout=60)
    resp.raise_for_status()
    return resp.content


# ------------------------------------------------------------------------ provider
class MapillaryProvider:
    """street_imagery `Provider` for Mapillary street-level imagery.

    `fetch(params) -> graph_json` and `download(url) -> bytes` are injectable so the
    adapter unit-tests offline; both default to real `requests` calls (only reached on
    a gated --write run, which also needs MAPILLARY_TOKEN).
    """

    name = "mapillary"

    def __init__(self, token: str = None, *, fetch=None, download=None,
                 radius_m: float = DEFAULT_RADIUS_M, limit: int = DEFAULT_LIMIT):
        self.token = token if token is not None else MAPILLARY_TOKEN
        self._fetch = fetch or _default_fetch
        self._download = download or _default_download
        self.radius_m = radius_m
        self.limit = limit

    def search(self, lat, lon) -> list:
        """Nearby image records for a business; [] if it has no geo or none found."""
        if lat is None or lon is None:
            return []
        bbox = build_bbox(lat, lon, self.radius_m)
        params = {
            "bbox": ",".join(f"{c:.6f}" for c in bbox),
            "fields": FIELDS,
            "limit": self.limit,
            "access_token": self.token,
        }
        return parse_images(self._fetch(params))

    def image_bytes(self, img) -> bytes:
        """Download the (expiring) thumb for a record; b"" on any failure."""
        url = (img or {}).get("url")
        if not url:
            return b""
        try:
            return self._download(url) or b""
        except Exception:
            return b""

    def attribution(self, img) -> str:
        """Mandatory CC BY-SA 4.0 credit + link back (ToS §11; logo rendered client-side)."""
        img_id = (img or {}).get("id")
        link = (f"https://www.mapillary.com/app/?pKey={img_id}&focus=photo"
                if img_id else "https://www.mapillary.com")
        return f"Imagery © Mapillary contributors, CC BY-SA 4.0 — {link}"


# -------------------------------------------------------------------------- enrich
def enrich(businesses, *, write: bool = False, provider: MapillaryProvider = None,
           processor=image_pipeline.process, r2_put=r2_store.put_variants) -> dict:
    """Run the shared rehost loop for Mapillary. Gated: SystemExit unless write=True.

    Thin wrapper over street_imagery.enrich that defaults the provider to Mapillary;
    `provider`/`processor`/`r2_put` stay injectable so this is exercised offline.
    """
    provider = provider or MapillaryProvider()
    return street_imagery.enrich(provider, businesses, write=write,
                                 processor=processor, r2_put=r2_put)


def _load_businesses(path: str):  # pragma: no cover - go-live I/O
    """Read {"id","lat","lon"} rows from a JSONL file for the gated run."""
    import json
    rows = []
    with open(path, encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if line:
                rows.append(json.loads(line))
    return rows


def main():  # pragma: no cover - gated spend step, never run in tests
    parser = argparse.ArgumentParser(
        description="Mapillary storefront image enrichment (GATED — spends R2/bandwidth)")
    parser.add_argument("--write", action="store_true",
                        help="GATED go-live step: download + rehost (spends)")
    parser.add_argument("--input", help="JSONL of {id,lat,lon} businesses to enrich")
    args = parser.parse_args()

    if not args.write:
        raise SystemExit("mapillary_images: refusing to run without --write (spends R2/bandwidth)")
    if not MAPILLARY_TOKEN:
        raise SystemExit("mapillary_images: MAPILLARY_TOKEN is not set in py/.env")

    businesses = _load_businesses(args.input) if args.input else []
    result = enrich(businesses, write=True)
    print(f"mapillary_images: rehosted photos for {len(result)} business(es)")


if __name__ == "__main__":  # pragma: no cover
    main()

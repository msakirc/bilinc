#!/usr/bin/env python3
"""KartaView street-level storefront images (adapter — GATED, spends R2).

KartaView (formerly OpenStreetCam) is open, crowdsourced street-level imagery,
licensed CC BY-SA 4.0. We use it to SEED business photos before users crowdsource
their own — it complements Mapillary (union -> more coverage of the Turkish long
tail). This is a `Provider` adapter for the shared `street_imagery.enrich` loop:

    provider.search(lat, lon) -> [image record]   nearby photos for a business
    provider.image_bytes(img) -> bytes            download the full image
    provider.attribution(img) -> str              mandatory CC BY-SA credit + link

`street_imagery` owns the find -> download -> Pillow ladder -> R2 -> photo loop and
REFUSES without --write, so an accidental run cannot spend. The two network hooks
(`fetch` nearby + `http_get` image) are injectable, so the pure parts unit-test
offline with zero network/spend.

API (no auth for reads), researched 2026-06:
  POST https://api.kartaview.org/1.0/list/nearby-photos/
    form: lat, lng, radius (metres), page, ipp
  -> { "status": {...},
       "currentPageItems": [ { "id", "lat", "lng", "username", "distance",
                               "name"/"lth_name"/"th_name"            (legacy: URLs),
                               "fileurlProc"/"fileurl"/"fileurlLTh"/"fileurlTh" (newer)
                             }, ... ],
       "totalFilteredItems": [...] }
  Sources: api.openstreetcam.org/api/doc.html (OpenAPI), trekview.org KartaView guide.

We prefer the PROCESSED full-size image (`fileurlProc` / legacy `name`) — KartaView
blurs faces and licence plates on the processed variant, which is what we want for a
public, KVKK-conscious storefront photo — over the raw full image, then thumbnails.

"kartaview" must be in db/photo_sources.sql's listing_photos source CHECK.
"""
import argparse
import os
from pathlib import Path

from dotenv import load_dotenv

import street_imagery

load_dotenv(Path(__file__).parent / ".env")

NEARBY_URL = "https://api.kartaview.org/1.0/list/nearby-photos/"
# Fallback host for any record that returns a RELATIVE image path (modern responses
# give absolute URLs; this only covers the legacy relative-path edge case).
STORAGE_BASE = os.environ.get("KARTAVIEW_STORAGE_BASE", "https://storage.kartaview.org").rstrip("/")
KARTAVIEW_URL = "https://kartaview.org"
USER_AGENT = "BilincApp/1.0 (https://bilinc.app; storefront image enrichment)"

DEFAULT_RADIUS_M = 30   # storefronts sit within a few tens of metres of the POI
DEFAULT_IPP = 10        # a handful of candidates is plenty; we take the nearest
HTTP_TIMEOUT = 60

# Image fields best-first: processed full-size (faces/plates blurred) > legacy full
# > raw full > large thumb > small thumb. First non-empty wins.
_IMG_FIELDS = ("fileurlProc", "name", "fileurl", "lth_name", "fileurlLTh", "th_name", "fileurlTh")


def nearby_params(lat, lon, radius_m: int = DEFAULT_RADIUS_M, ipp: int = DEFAULT_IPP) -> dict:
    """Build the POST form body for /1.0/list/nearby-photos/ (note: API says `lng`)."""
    return {"lat": lat, "lng": lon, "radius": radius_m, "page": 1, "ipp": ipp}


def _abs_url(u) -> str:
    """Normalise an image reference to an absolute https URL ('' if none)."""
    if not u:
        return ""
    u = str(u).strip()
    if u.startswith("http://"):
        return "https://" + u[len("http://"):]
    if u.startswith("https://"):
        return u
    if u.startswith("//"):
        return "https:" + u
    return f"{STORAGE_BASE}/{u.lstrip('/')}"


def best_image_url(rec: dict) -> str:
    """Pick the largest/most-suitable image URL from a raw photo record ('' if none)."""
    for field in _IMG_FIELDS:
        url = _abs_url(rec.get(field))
        if url:
            return url
    return ""


def _distance(rec: dict) -> float:
    try:
        return float(rec.get("distance"))
    except (TypeError, ValueError):
        return float("inf")   # unknown distance sorts last


def parse_nearby(payload: dict) -> list:
    """Response -> normalised image records, nearest-first, skipping image-less ones.

    Each record: {id, lat, lng, image_url, username, distance}. Pure/offline.
    """
    payload = payload or {}
    items = payload.get("currentPageItems")
    if items is None:
        # be tolerant of a wrapped envelope shape
        items = (payload.get("result") or {}).get("data") or []
    out = []
    for raw in items or []:
        url = best_image_url(raw)
        if not url:
            continue
        out.append({
            "id": raw.get("id"),
            "lat": raw.get("lat"),
            "lng": raw.get("lng"),
            "image_url": url,
            "username": (raw.get("username") or "").strip(),
            "distance": _distance(raw),
        })
    out.sort(key=lambda r: r["distance"])
    return out


def attribution(rec: dict) -> str:
    """Mandatory CC BY-SA 4.0 credit + link back to KartaView (+ contributor)."""
    user = (rec.get("username") or "").strip()
    who = f"{user} / KartaView contributors" if user else "KartaView contributors"
    return f"© {who}, CC BY-SA 4.0 ({KARTAVIEW_URL})"


def _default_fetch(lat, lon, radius_m):  # pragma: no cover - real network, go-live only
    import requests
    resp = requests.post(
        NEARBY_URL,
        data=nearby_params(lat, lon, radius_m),
        headers={"User-Agent": USER_AGENT, "Accept": "application/json"},
        timeout=HTTP_TIMEOUT,
    )
    resp.raise_for_status()
    return resp.json()


def _default_http_get(url):  # pragma: no cover - real network, go-live only
    import requests
    resp = requests.get(url, headers={"User-Agent": USER_AGENT}, timeout=HTTP_TIMEOUT)
    resp.raise_for_status()
    return resp.content


class KartaViewProvider:
    """`street_imagery` Provider backed by KartaView's nearby-photos endpoint.

    `fetch(lat, lon, radius) -> payload` and `http_get(url) -> bytes` are injectable
    so the loop unit-tests offline; defaults hit the live API (only under --write).
    """

    name = "kartaview"

    def __init__(self, *, radius_m: int = DEFAULT_RADIUS_M, fetch=None, http_get=None):
        self.radius_m = radius_m
        self._fetch = fetch or _default_fetch
        self._http_get = http_get or _default_http_get

    def search(self, lat, lon) -> list:
        if lat is None:
            return []
        return parse_nearby(self._fetch(lat, lon, self.radius_m))

    def image_bytes(self, img) -> bytes:
        url = img.get("image_url") if isinstance(img, dict) else ""
        if not url:
            return b""
        try:
            return self._http_get(url) or b""
        except Exception:
            return b""   # expiring/404/network -> skip, never crash the loop

    def attribution(self, img) -> str:
        return attribution(img if isinstance(img, dict) else {})


def _load_businesses():  # pragma: no cover - go-live wiring (catalog query)
    """Businesses needing a seed photo: {"id","lat","lon"}.

    Deferred: the go-live caller plugs in the catalog query here. Empty by default
    so a bare `--write` run is a safe no-op (no network, no spend)."""
    return []


def main(argv=None):
    parser = argparse.ArgumentParser(description="KartaView storefront images (gated, spends R2)")
    parser.add_argument("--write", action="store_true", help="GATED go-live step (download + R2 rehost)")
    parser.add_argument("--radius", type=int, default=DEFAULT_RADIUS_M, help="search radius in metres")
    args = parser.parse_args(argv)
    provider = KartaViewProvider(radius_m=args.radius)
    # enrich REFUSES unless write=True (the gate), so this both runs and refuses correctly.
    return street_imagery.enrich(provider, _load_businesses(), write=args.write)


if __name__ == "__main__":  # pragma: no cover
    main()

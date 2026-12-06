#!/usr/bin/env python3
"""Provider-agnostic street-level image rehost foundation (GATED — spends R2).

Mapillary, KartaView and Panoramax all expose the same shape of data: street-level
photos queryable by lat/lon, served at URLs that EXPIRE — so we must download the
bytes and rehost them (we cannot hotlink). Every provider's photos are CC-BY-SA and
require attribution + a link back.

This module owns the shared loop; per-provider adapters live in `<provider>_images.py`
and implement the small `Provider` contract:

    class Provider:
        name: str                      # serving photos[].source value
        def search(lat, lon) -> list   # nearby image records (provider-shaped)
        def image_bytes(img) -> bytes  # download the (expiring) full image
        def attribution(img) -> str    # mandatory CC-BY-SA credit + link

`enrich()` runs find -> download -> Pillow ladder -> R2 -> photo for each business.
It REFUSES without write=True (rehosting spends R2 + bandwidth), and `processor` /
`r2_put` are injectable so the loop unit-tests offline with no network or spend.

New `source` values must be added to db/photo_sources.sql's listing_photos CHECK.
"""
import image_pipeline
import r2_store

# ladder variant preference for the card image, best-first
_PREF = ("card", "detail", "original", "thumb")


def to_photo(rehosted_urls: dict, *, source: str, attribution: str,
             primary: bool = False) -> dict:
    """Build a serving photos[] entry from rehosted R2 variant URLs."""
    url = next((rehosted_urls[k] for k in _PREF if rehosted_urls.get(k)), None)
    if not url:
        return {}
    return {"url": url, "primary": primary, "source": source, "attribution": attribution}


def rehost_one(image_bytes: bytes, entity_id: str, *,
               processor=image_pipeline.process, r2_put=r2_store.put_variants) -> dict:
    """bytes -> Pillow ladder -> R2 -> {variant: public_url}."""
    return r2_put(entity_id, processor(image_bytes))


def enrich(provider, businesses, *, write: bool = False,
           processor=image_pipeline.process, r2_put=r2_store.put_variants) -> dict:
    """For each business with geo, rehost the nearest provider image.

    Returns {entity_id: photo}. Gated: raises SystemExit unless write=True.
    """
    if not write:
        raise SystemExit(
            f"street_imagery: refusing to run {getattr(provider, 'name', '?')} without "
            "--write (download + R2 rehost spends bandwidth/storage)"
        )
    out = {}
    for b in businesses:
        eid = b.get("id")
        if not eid:
            continue
        imgs = provider.search(b.get("lat"), b.get("lon"))
        if not imgs:
            continue
        data = provider.image_bytes(imgs[0])
        if not data:
            continue
        urls = rehost_one(data, eid, processor=processor, r2_put=r2_put)
        photo = to_photo(urls, source=provider.name,
                         attribution=provider.attribution(imgs[0]), primary=True)
        if photo:
            out[eid] = photo
    return out

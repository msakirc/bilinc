#!/usr/bin/env python3
"""Wikidata/Commons image hotlink helpers.

Wikidata image properties (P154 logo, P18 image) come back from SPARQL as
``http://commons.wikimedia.org/wiki/Special:FilePath/<File>`` — already the
*stable* Commons entry point (unlike ``upload.wikimedia.org/.../thumb/.../480px``
paths, which Wikimedia documents as unstable and may purge).

We hotlink these directly (zero storage). Two adjustments are needed before a
URL is safe to put on a card:

  * **https** — SPARQL returns ``http://``.
  * **rasterise SVG** — many brand logos are SVG; React Native's <Image> cannot
    render SVG. ``Special:FilePath/X.svg?width=480`` makes Commons return a PNG
    render at that width. Raster formats (png/jpg/...) are left untouched.

Commons content is CC-BY / CC-BY-SA / PD, so a credit string is mandatory — see
``commons_attribution``. Reused by both the brand-logo (P154) and place-image
(P18) enrichers.
"""
from urllib.parse import quote, unquote, urlparse

_FILEPATH_MARKER = "Special:FilePath/"
DEFAULT_WIDTH = 480

# Hosts whose images are unambiguously Wikimedia-licensed (safe to hotlink). An OSM
# `image` tag pointing anywhere else has unknown licensing -> we skip it.
_COMMONS_HOSTS = ("upload.wikimedia.org", "commons.wikimedia.org")


def filepath_to_hotlink(url: str, width: int = DEFAULT_WIDTH) -> str:
    """Normalise a Commons Special:FilePath URL into a card-ready hotlink.

    https-forces, and appends ``?width=`` to SVGs so Commons rasterises them to
    PNG. Returns "" for empty input.
    """
    if not url:
        return ""
    url = url.strip()
    if not url:
        return ""
    if url.startswith("http://"):
        url = "https://" + url[len("http://"):]
    base = url.split("?", 1)[0]  # P154/P18 carry no query, but be defensive
    if base.lower().endswith(".svg"):
        return f"{base}?width={width}"
    return base


def commons_attribution(url: str) -> str:
    """Build the mandatory Commons credit string for a Special:FilePath URL.

    Includes the human filename and a link to the file description page (which
    carries the exact author + license). Returns "" if the URL is not a
    Special:FilePath URL.
    """
    if not url:
        return ""
    base = url.split("?", 1)[0]
    if _FILEPATH_MARKER not in base:
        return ""
    raw_name = base.split(_FILEPATH_MARKER, 1)[1]
    filename = unquote(raw_name)
    page = quote(filename.replace(" ", "_"), safe="_()!,.'-:")
    page_url = f"https://commons.wikimedia.org/wiki/File:{page}"
    return f"{filename}, via Wikimedia Commons ({page_url})"


def file_to_filepath(name: str) -> str:
    """A Commons ``File:Foo.jpg`` (or bare filename) -> stable Special:FilePath URL."""
    if not name:
        return ""
    name = name.strip()
    if name.lower().startswith("file:"):
        name = name[len("file:"):].strip()
    if not name:
        return ""
    return f"https://commons.wikimedia.org/wiki/Special:FilePath/{quote(name.replace(' ', '_'))}"


def osm_image_hotlink(tags: dict, width: int = DEFAULT_WIDTH) -> tuple:
    """OSM POI tags -> (hotlink_url, attribution), or ("", "") if nothing usable.

    Only trusts unambiguously-licensed Wikimedia images:
      * ``wikimedia_commons=File:...`` -> Special:FilePath hotlink + Commons credit
        (``Category:...`` is a set, not one image -> skipped).
      * ``image=<url>`` only if the host is a Wikimedia host (else unknown licence).
    A bare ``image`` tag on any other host is intentionally dropped — legal safety.
    """
    tags = tags or {}
    wc = (tags.get("wikimedia_commons") or "").strip()
    if wc.lower().startswith("file:"):
        fp = file_to_filepath(wc)
        return filepath_to_hotlink(fp, width=width), commons_attribution(fp)

    img = (tags.get("image") or "").strip()
    if img:
        host = urlparse(img).netloc.lower()
        if any(host == h or host.endswith("." + h) for h in _COMMONS_HOSTS):
            if _FILEPATH_MARKER in img:
                return filepath_to_hotlink(img, width=width), commons_attribution(img)
            return img, "via Wikimedia Commons"
    return "", ""

"""Tests for commons_media — Wikidata/Commons image hotlink helpers.

P154 (logo) and P18 (image) come back as
``http://commons.wikimedia.org/wiki/Special:FilePath/<File>`` — already the
stable Commons entry point. We only need to:
  * force https,
  * rasterise SVG (mobile RN cannot render SVG) via ``?width=N`` which Commons
    serves as PNG, leaving raster formats untouched,
  * produce a Commons credit string for the mandatory `attribution` column.
"""
import commons_media as cm

FP = "https://commons.wikimedia.org/wiki/Special:FilePath"


def test_svg_is_rasterised_with_width():
    raw = "http://commons.wikimedia.org/wiki/Special:FilePath/Vatkali%20Logo%202024.svg"
    assert cm.filepath_to_hotlink(raw) == f"{FP}/Vatkali%20Logo%202024.svg?width=480"


def test_raster_is_left_untouched_but_https():
    raw = "http://commons.wikimedia.org/wiki/Special:FilePath/DHA%20logo.png"
    assert cm.filepath_to_hotlink(raw) == f"{FP}/DHA%20logo.png"


def test_custom_width():
    raw = "https://commons.wikimedia.org/wiki/Special:FilePath/X.svg"
    assert cm.filepath_to_hotlink(raw, width=160).endswith("X.svg?width=160")


def test_svg_extension_is_case_insensitive():
    raw = "https://commons.wikimedia.org/wiki/Special:FilePath/X.SVG"
    assert cm.filepath_to_hotlink(raw).endswith("?width=480")


def test_empty_returns_empty():
    assert cm.filepath_to_hotlink("") == ""
    assert cm.filepath_to_hotlink(None) == ""


def test_attribution_credits_commons_and_links_file_page():
    raw = "http://commons.wikimedia.org/wiki/Special:FilePath/Vatkali%20Logo%202024.svg"
    attr = cm.commons_attribution(raw)
    assert "Wikimedia Commons" in attr
    # decoded human filename present
    assert "Vatkali Logo 2024.svg" in attr
    # links to the file description page (underscores, File: namespace)
    assert "https://commons.wikimedia.org/wiki/File:Vatkali_Logo_2024.svg" in attr


def test_attribution_empty_for_empty():
    assert cm.commons_attribution("") == ""
    assert cm.commons_attribution(None) == ""


# --- OSM tag -> Commons hotlink (wikimedia_commons / image tags) ---

def test_file_to_filepath_builds_special_filepath_url():
    assert cm.file_to_filepath("File:Galata Tower.jpg") == \
        f"{FP}/Galata_Tower.jpg"


def test_file_to_filepath_without_prefix():
    assert cm.file_to_filepath("Foo Bar.png") == f"{FP}/Foo_Bar.png"


def test_file_to_filepath_empty():
    assert cm.file_to_filepath("") == ""
    assert cm.file_to_filepath(None) == ""


def test_osm_image_from_wikimedia_commons_file_tag():
    url, attr = cm.osm_image_hotlink({"wikimedia_commons": "File:Shop Front.jpg"})
    assert url == f"{FP}/Shop_Front.jpg"
    assert "Wikimedia Commons" in attr


def test_osm_image_rasterises_commons_svg_file_tag():
    url, _ = cm.osm_image_hotlink({"wikimedia_commons": "File:Logo.svg"})
    assert url.endswith("Logo.svg?width=480")


def test_osm_image_skips_category_tag():
    # a Category: is not a single image -> nothing
    assert cm.osm_image_hotlink({"wikimedia_commons": "Category:Shops in Izmir"}) == ("", "")


def test_osm_image_accepts_commons_hosted_image_url():
    u = "https://upload.wikimedia.org/wikipedia/commons/a/ab/Store.jpg"
    url, attr = cm.osm_image_hotlink({"image": u})
    assert url == u
    assert "Wikimedia Commons" in attr


def test_osm_image_rejects_unknown_host_image_url():
    # unknown host = unknown license -> skip (legal safety)
    assert cm.osm_image_hotlink({"image": "https://randomblog.example/photo.jpg"}) == ("", "")


def test_osm_image_empty_when_no_tags():
    assert cm.osm_image_hotlink({}) == ("", "")
    assert cm.osm_image_hotlink(None) == ("", "")

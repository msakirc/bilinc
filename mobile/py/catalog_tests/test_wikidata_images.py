"""Tests for wikidata_images — P18 (place/notable image) -> Commons hotlink.

Low-yield place enrichment (landmarks/malls/chains carry a Wikidata QID; the
Turkish long tail does not). Pure parse + an injectable SPARQL fetcher so it
unit-tests offline with no network.
"""
import wikidata_images as wi


def _binding(qid, img):
    return {"item": {"value": f"http://www.wikidata.org/entity/{qid}"},
            "img": {"value": img}}


def _resp(*bindings):
    return {"results": {"bindings": list(bindings)}}


def test_query_uses_values_and_p18():
    q = wi.build_p18_query(["Q42", "Q1"])
    assert "wd:Q42" in q and "wd:Q1" in q
    assert "wdt:P18" in q and "VALUES" in q


def test_parse_maps_qid_to_hotlink_and_attribution():
    raw = "http://commons.wikimedia.org/wiki/Special:FilePath/Galata%20Tower.jpg"
    out = wi.parse_p18(_resp(_binding("Q9000011", raw)))
    assert out["Q9000011"]["url"] == (
        "https://commons.wikimedia.org/wiki/Special:FilePath/Galata%20Tower.jpg"
    )
    assert out["Q9000011"]["source"] == "commons"
    assert "Wikimedia Commons" in out["Q9000011"]["attribution"]


def test_parse_rasterises_svg_image():
    raw = "https://commons.wikimedia.org/wiki/Special:FilePath/Map.svg"
    out = wi.parse_p18(_resp(_binding("Q1", raw)))
    assert out["Q1"]["url"].endswith("Map.svg?width=480")


def test_parse_skips_empty_image():
    out = wi.parse_p18(_resp(_binding("Q1", "")))
    assert out == {}


def test_resolve_images_uses_injected_fetcher_and_batches():
    calls = []

    def fake_fetch(query):
        calls.append(query)
        return _resp(_binding("Q1", "https://commons.wikimedia.org/wiki/Special:FilePath/A.jpg"))

    out = wi.resolve_images(["Q1", "Q2", "Q3"], fetch=fake_fetch, batch=2)
    # 3 qids, batch 2 -> 2 SPARQL calls
    assert len(calls) == 2
    assert out["Q1"]["url"].endswith("A.jpg")


def test_resolve_images_empty_input_makes_no_calls():
    calls = []
    out = wi.resolve_images([], fetch=lambda q: calls.append(q))
    assert out == {} and calls == []

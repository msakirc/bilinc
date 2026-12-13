"""Tests for validate_street_imagery — the T-E dry-run gate for the image seed.

Two read-only HTTP-reachability checks, both offline-testable because `head` (the
HTTP status probe) is injected:

  * check_provider_sample — resolve nearby images via a Provider.search(), HEAD the
    resolved (expiring) provider URL. Proves the adapter returns LIVE urls before
    the gated --write seed spends bandwidth.
  * check_r2_urls        — rebuild the served R2 custom-domain url and HEAD it.
    Proves the rehosted object + custom-domain edge SSL are live.

Neither touches R2, downloads bytes, or runs Pillow — so the gate costs nothing.
"""
import validate_street_imagery as v


class _FakeProvider:
    """search() returns a live url only for businesses that have geo."""
    name = "testcam"

    def search(self, lat, lon):
        if lat is None:
            return []
        if lat == "nourl":
            return [{"id": "img0"}]  # resolved record but no url
        return [{"id": "img1", "url": f"https://cdn.test/{lat}.jpg"}]


def _head_map(mapping, default=200):
    """Build a fake head(url)->status from a {url_substring: status} map."""
    def head(url):
        for frag, status in mapping.items():
            if frag in url:
                return status
        return default
    return head


# --------------------------------------------------------------- provider gate
def test_provider_sample_ok_when_url_200():
    biz = [{"id": "e1", "lat": 41.0, "lon": 29.0}]
    res = v.check_provider_sample(_FakeProvider(), biz, head=_head_map({}, 200))
    assert res == [{"id": "e1", "url": "https://cdn.test/41.0.jpg",
                    "status": 200, "ok": True, "reason": ""}]


def test_provider_sample_flags_non_200():
    biz = [{"id": "e1", "lat": 41.0, "lon": 29.0}]
    res = v.check_provider_sample(_FakeProvider(), biz, head=_head_map({"cdn.test": 403}))
    assert res[0]["ok"] is False
    assert res[0]["reason"] == "http_403"


def test_provider_sample_no_image_found():
    biz = [{"id": "e2", "lat": None, "lon": None}]
    res = v.check_provider_sample(_FakeProvider(), biz, head=_head_map({}))
    assert res[0]["ok"] is False
    assert res[0]["reason"] == "no_image_found"
    assert res[0]["status"] is None


def test_provider_sample_resolved_but_no_url():
    biz = [{"id": "e3", "lat": "nourl", "lon": 1.0}]
    res = v.check_provider_sample(_FakeProvider(), biz, head=_head_map({}))
    assert res[0]["ok"] is False
    assert res[0]["reason"] == "no_url"


# ------------------------------------------- provider-agnostic url extraction
class _ShapeProvider:
    """search() returns one caller-supplied record (mimics a real adapter shape)."""
    name = "shapecam"

    def __init__(self, record):
        self._record = record

    def search(self, lat, lon):
        return [self._record]


def test_resolved_url_mapillary_shape():
    assert v.resolved_url({"id": "1", "url": "https://m/a.jpg"}) == "https://m/a.jpg"


def test_resolved_url_kartaview_shape():
    # KartaView records carry the url under image_url, not url.
    assert v.resolved_url({"id": "1", "image_url": "https://k/b.jpg"}) == "https://k/b.jpg"


def test_resolved_url_panoramax_assets_shape():
    # Panoramax has no flat url — nested assets, hd preferred over sd/thumb.
    rec = {"id": "1", "assets": {"thumb": "https://p/t.jpg", "hd": "https://p/hd.jpg"}}
    assert v.resolved_url(rec) == "https://p/hd.jpg"


def test_resolved_url_empty_and_non_dict():
    assert v.resolved_url({}) == ""
    assert v.resolved_url(None) == ""
    assert v.resolved_url({"assets": {}}) == ""


def test_provider_sample_probes_kartaview_shape():
    prov = _ShapeProvider({"id": "img", "image_url": "https://k/b.jpg"})
    res = v.check_provider_sample(prov, [{"id": "e1", "lat": 1.0, "lon": 2.0}],
                                  head=_head_map({}, 200))
    assert res[0]["ok"] is True
    assert res[0]["url"] == "https://k/b.jpg"


def test_provider_sample_probes_panoramax_shape():
    prov = _ShapeProvider({"id": "img", "assets": {"sd": "https://p/sd.jpg"}})
    res = v.check_provider_sample(prov, [{"id": "e1", "lat": 1.0, "lon": 2.0}],
                                  head=_head_map({}, 200))
    assert res[0]["ok"] is True
    assert res[0]["url"] == "https://p/sd.jpg"


def test_provider_sample_empty_dict_record_is_no_url():
    prov = _ShapeProvider({})
    res = v.check_provider_sample(prov, [{"id": "e1", "lat": 1.0, "lon": 2.0}],
                                  head=_head_map({}))
    assert res[0]["ok"] is False
    assert res[0]["reason"] == "no_url"


# --------------------------------------------------------------------- r2 gate
def test_r2_urls_build_public_url_and_probe():
    res = v.check_r2_urls(["ent1"], head=_head_map({}, 200),
                          public_base="https://img.example.net")
    assert res == [{"id": "ent1",
                    "url": "https://img.example.net/catalog/ent1/card.webp",
                    "status": 200, "ok": True, "reason": ""}]


def test_r2_urls_flag_missing_object():
    res = v.check_r2_urls(["ent1"], head=_head_map({"ent1": 404}),
                          public_base="https://img.example.net")
    assert res[0]["ok"] is False
    assert res[0]["reason"] == "http_404"


def test_r2_urls_respects_variant():
    res = v.check_r2_urls(["ent1"], variant="thumb", head=_head_map({}, 200),
                          public_base="https://img.example.net")
    assert res[0]["url"].endswith("/ent1/thumb.webp")


# ------------------------------------------------------------------ aggregate
def test_summarize_counts_and_failures():
    results = [
        {"id": "a", "ok": True, "reason": ""},
        {"id": "b", "ok": False, "reason": "http_404"},
        {"id": "c", "ok": False, "reason": "no_image_found"},
    ]
    s = v.summarize(results)
    assert s["total"] == 3
    assert s["ok"] == 1
    assert s["failed"] == 2
    assert s["failures"] == ["b", "c"]


def test_all_passed_true_only_when_every_check_ok():
    assert v.all_passed([{"id": "a", "ok": True}]) is True
    assert v.all_passed([{"id": "a", "ok": True}, {"id": "b", "ok": False}]) is False


def test_all_passed_false_on_empty():
    # nothing validated is NOT a pass — the seed must stay gated.
    assert v.all_passed([]) is False

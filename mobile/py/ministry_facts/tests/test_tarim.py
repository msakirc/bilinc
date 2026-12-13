import pytest

from ministry_facts.sources.tarim import record_to_entry, TarimSource, LISTS
from ministry_facts.sources.base import SchemaError


def test_record_maps_to_entry():
    rec = {"DuyuruTarihi": "/Date(1741737600000)/", "FirmaAdi": "Acme Gıda",
           "Marka": "Acme", "UrunAdi": "Beyaz Peynir",
           "Uygunsuzluk": "Bitkisel yağ<br>tespit", "PartiSeriNo": "L1",
           "FirmaIlce": "Kadıköy", "FirmaIl": "İstanbul", "UrunGrupAdi": "Süt"}
    e = record_to_entry(rec, "tarim:liste1")
    assert e.firma == "Acme Gıda"
    assert e.marka == "Acme"
    assert e.urun == "Beyaz Peynir"
    assert e.violation == "Bitkisel yağ, tespit"   # <br> -> ", "
    assert e.province == "İstanbul"
    assert e.source == "tarim:liste1"
    assert e.announced_at and e.announced_at.startswith("2025")


# ---- A3: first-page completeness guard ----------------------------------

class _Resp:
    def __init__(self, payload):
        self._payload = payload
        self.status_code = 200

    def raise_for_status(self):
        return None

    def json(self):
        return self._payload


class _FakeSession:
    """Mimics requests.Session for tarim: .get is the warm-up page fetch (via
    http.get), .post returns the scripted DataTables JSON payloads in order."""

    def __init__(self, post_payloads):
        self.headers = {}
        self._post_payloads = list(post_payloads)
        self.post_calls = 0

    def get(self, url, **kwargs):
        return _Resp({})  # warm-up page; body unused

    def post(self, url, **kwargs):
        self.post_calls += 1
        return _Resp(self._post_payloads.pop(0))


def _patch_session(monkeypatch, session):
    import ministry_facts.sources.tarim as tarim_mod
    monkeypatch.setattr(tarim_mod.requests, "Session", lambda: session)


def test_first_page_records_total_positive_but_zero_parsed_raises(monkeypatch):
    # recordsTotal>0 but every record lacks firma/marka -> 0 parsed = drift.
    payload = {"recordsTotal": 5,
               "data": [{"UrunAdi": "x"}, {"UrunAdi": "y"}]}
    sess = _FakeSession([payload])
    _patch_session(monkeypatch, sess)
    with pytest.raises(SchemaError):
        list(TarimSource()._fetch_list("tarim:liste1", since=None))


def test_first_page_with_valid_records_does_not_raise(monkeypatch):
    good = {"FirmaAdi": "Acme", "Marka": "A", "UrunAdi": "Peynir",
            "Uygunsuzluk": "x", "DuyuruTarihi": "/Date(1741737600000)/"}
    # page 1 yields the record, page 2 is empty -> normal stop.
    sess = _FakeSession([
        {"recordsTotal": 1, "data": [good]},
        {"recordsTotal": 1, "data": []},
    ])
    _patch_session(monkeypatch, sess)
    entries = list(TarimSource()._fetch_list("tarim:liste1", since=None))
    assert len(entries) == 1
    assert entries[0].firma == "Acme"


def test_first_page_legitimately_empty_does_not_raise(monkeypatch):
    # recordsTotal 0 + no data -> genuinely empty source, not drift.
    sess = _FakeSession([{"recordsTotal": 0, "data": []}])
    _patch_session(monkeypatch, sess)
    assert list(TarimSource()._fetch_list("tarim:liste1", since=None)) == []

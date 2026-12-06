from pathlib import Path

from ministry_facts.sources.gubis import parse_detail, GubisSource

FIX = Path(__file__).parent / "fixtures" / "gubis_detail.html"


def test_parses_detail_into_entry():
    e = parse_detail(FIX.read_text(encoding="utf-8"), "10705")
    assert e is not None
    assert e.source == "gubis"
    assert e.firma
    assert e.violation
    assert e.raw.get("BildirimNo")   # used for external_key


# ---- C3: cap raised + misses guard still terminates ---------------------

def test_default_max_rid_well_above_25000():
    # Recent recalls live past the old 25000 cap; default must reach far higher
    # and rely on the consecutive-empty guard to actually stop.
    assert GubisSource().max_rid > 25000
    assert GubisSource().max_rid >= 200000


class _Resp:
    def __init__(self, status_code, text=""):
        self.status_code = status_code
        self.text = text

    def raise_for_status(self):
        return None


class _MissSession:
    """Always returns 404 -> every rid is a miss, so the misses guard must end
    the sweep after max_misses consecutive empties."""

    def __init__(self):
        self.headers = {}
        self.calls = 0

    def get(self, url, **kwargs):
        self.calls += 1
        return _Resp(404)


def test_misses_guard_stops_loop_well_before_cap(monkeypatch):
    import ministry_facts.sources.gubis as gubis_mod
    monkeypatch.setattr(gubis_mod.time, "sleep", lambda *_: None)
    sess = _MissSession()
    monkeypatch.setattr(gubis_mod.requests, "Session", lambda: sess)

    src = GubisSource(start_rid=1, max_rid=200000, max_misses=5)
    entries = list(src.fetch())

    assert entries == []                 # nothing parses from 404s
    assert sess.calls == 5               # stopped at max_misses, not max_rid
    assert sess.calls < src.max_rid      # guard, not the cap, terminated it


class _OneHitSession:
    """rid 1 -> a real detail page, then all 404 -> misses guard stops. Verifies
    a found entry resets the miss counter and is yielded."""

    def __init__(self, good_html):
        self.headers = {}
        self.good_html = good_html
        self.calls = 0

    def get(self, url, **kwargs):
        self.calls += 1
        if self.calls == 1:
            return _Resp(200, self.good_html)
        return _Resp(404)


def test_found_entry_yields_then_misses_guard_stops(monkeypatch):
    import ministry_facts.sources.gubis as gubis_mod
    monkeypatch.setattr(gubis_mod.time, "sleep", lambda *_: None)
    good = FIX.read_text(encoding="utf-8")
    sess = _OneHitSession(good)
    monkeypatch.setattr(gubis_mod.requests, "Session", lambda: sess)

    src = GubisSource(start_rid=1, max_rid=200000, max_misses=3)
    entries = list(src.fetch())

    assert len(entries) == 1
    assert entries[0].source == "gubis"
    # 1 hit (resets misses) + 3 consecutive misses to trip the guard.
    assert sess.calls == 4


class _ConstantPageSession:
    """The server returns a CONSTANT valid page (status 200) for invalid rids
    instead of 404 — every rid yields the SAME record. Without a duplicate guard
    the miss counter keeps resetting and the sweep runs to max_rid (the 2026-06-27
    2-hour runaway). The dup guard must treat repeats as misses and stop."""

    def __init__(self, html):
        self.headers = {}
        self.html = html
        self.calls = 0

    def get(self, url, **kwargs):
        self.calls += 1
        return _Resp(200, self.html)  # identical page for every rid


def test_constant_duplicate_page_trips_miss_guard(monkeypatch):
    import ministry_facts.sources.gubis as gubis_mod
    monkeypatch.setattr(gubis_mod.time, "sleep", lambda *_: None)
    good = FIX.read_text(encoding="utf-8")
    sess = _ConstantPageSession(good)
    monkeypatch.setattr(gubis_mod.requests, "Session", lambda: sess)

    src = GubisSource(start_rid=1, max_rid=500, max_misses=5)
    entries = list(src.fetch())

    assert len(entries) == 1            # the record is yielded ONCE; repeats deduped
    assert sess.calls == 6             # 1 unique + 5 duplicate-misses to trip the guard
    assert sess.calls < src.max_rid    # the dup guard stopped it, not the cap

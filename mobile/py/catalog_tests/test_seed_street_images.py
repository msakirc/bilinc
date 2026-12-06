"""Tests for seed_street_images — the resumable local street-image seed runner (T-B).

The runner SPENDS (R2 + provider bandwidth) and touches DynamoDB, so every side effect
is injected; these tests exercise the pure orchestration offline:
  * Ledger      — resume: ok/none skip, error retried, survives reload
  * Throttle    — per-provider min-interval wait maths (injected clock)
  * rehost_business — Mapillary-first fallback, geo/miss/exception handling
  * seed        — skip-done, write+record, none-record, limit
"""
import seed_street_images as s


# ----------------------------------------------------------------- fake providers
class _Provider:
    def __init__(self, name, *, hit=True, raises=False):
        self.name = name
        self._hit = hit
        self._raises = raises

    def search(self, lat, lon):
        if self._raises:
            raise RuntimeError("boom")
        return [{"id": f"{self.name}-img", "url": "u"}] if self._hit else []

    def image_bytes(self, img):
        return b"BYTES"

    def attribution(self, img):
        return f"© {self.name} contributors, CC-BY-SA"


def _proc(b):
    return {"thumb": b, "card": b, "detail": b, "original": b}


def _r2(eid, variants):
    return {k: f"https://img.test/catalog/{eid}/{k}.webp" for k in variants}


# ------------------------------------------------------------------------- Ledger
def test_ledger_records_and_skips_ok_and_none(tmp_path):
    led = s.Ledger(tmp_path / "l.jsonl")
    led.record("a", "ok")
    led.record("b", "none")
    led.record("c", "error")
    assert led.is_done("a") and led.is_done("b")
    assert not led.is_done("c")  # errors are retried
    led.close()


def test_ledger_resumes_from_disk(tmp_path):
    p = tmp_path / "l.jsonl"
    led = s.Ledger(p)
    led.record("a", "ok")
    led.record("c", "error")
    led.close()
    reopened = s.Ledger(p)          # simulate a restart mid-run
    assert reopened.is_done("a")
    assert not reopened.is_done("c")  # error not persisted as done -> reprocessed


def test_ledger_tolerates_garbage_lines(tmp_path):
    p = tmp_path / "l.jsonl"
    p.write_text('{"id":"a","status":"ok"}\nnot json\n\n', encoding="utf-8")
    led = s.Ledger(p)
    assert led.is_done("a")


# ------------------------------------------------------------------------ Throttle
class _Clock:
    def __init__(self):
        self.t = 0.0
        self.sleeps = []

    def now(self):
        return self.t

    def sleep(self, secs):
        self.sleeps.append(secs)
        self.t += secs


def test_throttle_sleeps_when_calls_too_close():
    c = _Clock()
    th = s.Throttle({"kartaview": 36.0}, now=c.now, sleep=c.sleep)
    th.wait("kartaview")   # first call: nothing to wait on
    th.wait("kartaview")   # immediately again -> must wait the full interval
    assert c.sleeps == [36.0]


def test_throttle_no_sleep_when_enough_elapsed():
    c = _Clock()
    th = s.Throttle({"kartaview": 36.0}, now=c.now, sleep=c.sleep)
    th.wait("kartaview")
    c.t = 100.0            # plenty of time passed
    th.wait("kartaview")
    assert c.sleeps == []


def test_throttle_zero_interval_never_sleeps():
    c = _Clock()
    th = s.Throttle({"mapillary": 0}, now=c.now, sleep=c.sleep)
    th.wait("mapillary")
    th.wait("mapillary")
    assert c.sleeps == []


# ------------------------------------------------------------------ rehost_business
def test_rehost_prefers_first_provider():
    providers = [_Provider("mapillary"), _Provider("kartaview")]
    photo = s.rehost_business(providers, {"id": "e1", "lat": 1.0, "lon": 2.0},
                              processor=_proc, r2_put=_r2)
    assert photo["source"] == "mapillary"
    assert photo["primary"] is True
    assert photo["url"].endswith("/e1/card.webp")


def test_rehost_falls_through_to_next_on_miss():
    providers = [_Provider("mapillary", hit=False), _Provider("kartaview")]
    photo = s.rehost_business(providers, {"id": "e1", "lat": 1.0, "lon": 2.0},
                              processor=_proc, r2_put=_r2)
    assert photo["source"] == "kartaview"


def test_rehost_swallows_provider_exception():
    providers = [_Provider("mapillary", raises=True), _Provider("kartaview")]
    photo = s.rehost_business(providers, {"id": "e1", "lat": 1.0, "lon": 2.0},
                              processor=_proc, r2_put=_r2)
    assert photo["source"] == "kartaview"


def test_rehost_none_when_all_miss():
    providers = [_Provider("mapillary", hit=False), _Provider("kartaview", hit=False)]
    assert s.rehost_business(providers, {"id": "e1", "lat": 1.0, "lon": 2.0},
                             processor=_proc, r2_put=_r2) is None


def test_rehost_none_without_geo():
    providers = [_Provider("mapillary")]
    assert s.rehost_business(providers, {"id": "e1", "lat": None, "lon": None},
                             processor=_proc, r2_put=_r2) is None


# ----------------------------------------------------------------------------- seed
def _seed(businesses, providers, ledger, limit=None):
    writes = []
    stats = s.seed(businesses, providers, ledger=ledger, table=None,
                   write_fn=lambda t, eid, photo: writes.append((eid, photo)),
                   processor=_proc, r2_put=_r2, limit=limit)
    return stats, writes


def test_seed_writes_photo_and_records_ok(tmp_path):
    led = s.Ledger(tmp_path / "l.jsonl")
    stats, writes = _seed([{"id": "e1", "lat": 1.0, "lon": 2.0}],
                          [_Provider("mapillary")], led)
    assert stats == {"processed": 1, "ok": 1, "none": 0, "skipped": 0}
    assert writes[0][0] == "e1"
    assert writes[0][1]["source"] == "mapillary"
    assert led.is_done("e1")


def test_seed_records_none_when_no_image(tmp_path):
    led = s.Ledger(tmp_path / "l.jsonl")
    stats, writes = _seed([{"id": "e1", "lat": 1.0, "lon": 2.0}],
                          [_Provider("mapillary", hit=False)], led)
    assert stats["none"] == 1 and stats["ok"] == 0
    assert writes == []
    assert led.is_done("e1")   # cached so a restart won't re-query the gap


def test_seed_skips_ledger_done(tmp_path):
    led = s.Ledger(tmp_path / "l.jsonl")
    led.record("e1", "ok")
    stats, writes = _seed([{"id": "e1", "lat": 1.0, "lon": 2.0},
                           {"id": "e2", "lat": 1.0, "lon": 2.0}],
                          [_Provider("mapillary")], led)
    assert stats == {"processed": 1, "ok": 1, "none": 0, "skipped": 1}
    assert [w[0] for w in writes] == ["e2"]


def test_seed_respects_limit(tmp_path):
    led = s.Ledger(tmp_path / "l.jsonl")
    biz = [{"id": f"e{i}", "lat": 1.0, "lon": 2.0} for i in range(5)]
    stats, writes = _seed(biz, [_Provider("mapillary")], led, limit=2)
    assert stats["processed"] == 2
    assert len(writes) == 2

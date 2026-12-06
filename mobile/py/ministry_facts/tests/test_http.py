import pytest
import requests

from ministry_facts.core import http


class _Resp:
    def __init__(self, status_code: int):
        self.status_code = status_code
        self.raised = False

    def raise_for_status(self):
        # Mirror requests.Response: only 4xx/5xx raise. http.get handles 5xx via
        # retry, so by the time raise_for_status runs the status should be < 400.
        if self.status_code >= 400:
            self.raised = True
            raise requests.exceptions.HTTPError(f"{self.status_code}")


class _Session:
    """Fake session: .get pops from a scripted sequence. Each item is either an
    exception instance (raised) or a status code int (-> _Resp)."""

    def __init__(self, script):
        self.script = list(script)
        self.calls = 0

    def get(self, url, **kwargs):
        self.calls += 1
        item = self.script.pop(0)
        if isinstance(item, Exception):
            raise item
        return _Resp(item)


def _noop_sleep(_seconds):  # never really sleep in tests
    return None


def test_retries_on_timeout_then_succeeds():
    sess = _Session([
        requests.exceptions.Timeout("t1"),
        requests.exceptions.Timeout("t2"),
        200,
    ])
    resp = http.get("http://x", session=sess, retries=3, backoff=1.0, _sleep=_noop_sleep)
    assert resp.status_code == 200
    assert sess.calls == 3  # two failures + one success


def test_retries_on_connection_error_then_succeeds():
    sess = _Session([
        requests.exceptions.ConnectionError("c1"),
        200,
    ])
    resp = http.get("http://x", session=sess, retries=3, _sleep=_noop_sleep)
    assert resp.status_code == 200
    assert sess.calls == 2


def test_retries_on_5xx_then_succeeds():
    sess = _Session([500, 503, 200])
    resp = http.get("http://x", session=sess, retries=3, _sleep=_noop_sleep)
    assert resp.status_code == 200
    assert sess.calls == 3


def test_raises_after_final_attempt_on_persistent_timeout():
    sess = _Session([requests.exceptions.Timeout("t")] * 5)
    with pytest.raises(requests.exceptions.Timeout):
        http.get("http://x", session=sess, retries=3, _sleep=_noop_sleep)
    assert sess.calls == 3  # exactly `retries` attempts


def test_raises_after_final_attempt_on_persistent_5xx():
    sess = _Session([500] * 5)
    with pytest.raises(requests.exceptions.HTTPError):
        http.get("http://x", session=sess, retries=3, _sleep=_noop_sleep)
    assert sess.calls == 3


def test_no_real_sleep_uses_injected_sleep():
    slept = []
    sess = _Session([requests.exceptions.Timeout("t"), 200])
    http.get("http://x", session=sess, retries=3, backoff=2.0,
             _sleep=lambda s: slept.append(s))
    # one retry -> one sleep of backoff * 2**0 == 2.0
    assert slept == [2.0]


def test_4xx_does_not_retry_and_raises():
    # A 404 is a hard client error, not transient -> raise on first attempt.
    sess = _Session([404])
    with pytest.raises(requests.exceptions.HTTPError):
        http.get("http://x", session=sess, retries=3, _sleep=_noop_sleep)
    assert sess.calls == 1


def test_passes_through_kwargs_and_succeeds_first_try():
    captured = {}

    class _CaptureSession:
        def get(self, url, **kwargs):
            captured["url"] = url
            captured["kwargs"] = kwargs
            return _Resp(200)

    resp = http.get("http://y", session=_CaptureSession(),
                    headers={"User-Agent": "X"}, timeout=30, _sleep=_noop_sleep)
    assert resp.status_code == 200
    assert captured["url"] == "http://y"
    assert captured["kwargs"]["headers"] == {"User-Agent": "X"}
    assert captured["kwargs"]["timeout"] == 30

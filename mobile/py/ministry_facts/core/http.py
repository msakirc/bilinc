"""Resilient HTTP GET with retry/backoff for the ministry scrapers.

The big live run sweeps tens of thousands of gov-site detail pages; a single
transient timeout, dropped connection, or 5xx must not abort the run. ``get``
retries those transient failures with exponential backoff and re-raises only
after the final attempt. 4xx responses are hard client errors and are NOT
retried -- they raise immediately via ``raise_for_status``.
"""
import time
import logging

import requests

logger = logging.getLogger("ministry.http")

# Transient transport failures worth retrying.
_RETRY_EXC = (requests.exceptions.Timeout, requests.exceptions.ConnectionError)


def get(url, *, session=None, retries=3, backoff=1.0, _sleep=time.sleep, **kwargs):
    """GET ``url`` with retry on Timeout/ConnectionError and HTTP 5xx.

    Retries up to ``retries`` total attempts with exponential backoff
    (``_sleep(backoff * 2 ** attempt)`` between attempts, attempt starting at 0).
    Re-raises the last transport exception, or raises ``HTTPError`` for a
    persistent 5xx, after the final attempt. 4xx errors raise on the first try.

    ``session`` is used when given, otherwise the module-level ``requests``.
    ``_sleep`` is injectable so tests can pass a no-op. Remaining ``kwargs``
    (headers, timeout, ...) pass straight through to the underlying ``.get``.
    """
    requester = session if session is not None else requests
    last_exc: Exception | None = None
    for attempt in range(retries):
        try:
            resp = requester.get(url, **kwargs)
        except _RETRY_EXC as e:
            last_exc = e
            if attempt + 1 >= retries:
                raise
            logger.warning(f"GET {url} {type(e).__name__} (attempt {attempt + 1}/{retries})")
            _sleep(backoff * 2 ** attempt)
            continue
        # Retry on 5xx (transient server error); let 4xx fall through to raise.
        if 500 <= resp.status_code < 600:
            if attempt + 1 >= retries:
                resp.raise_for_status()  # final attempt -> propagate as HTTPError
                return resp  # pragma: no cover  (raise_for_status always raises here)
            logger.warning(f"GET {url} HTTP {resp.status_code} (attempt {attempt + 1}/{retries})")
            _sleep(backoff * 2 ** attempt)
            continue
        resp.raise_for_status()  # 4xx -> raise now (no retry); 2xx/3xx -> no-op
        return resp
    # Loop only exits via return/raise above; guard for completeness.
    if last_exc is not None:  # pragma: no cover
        raise last_exc
    raise RuntimeError("http.get: exhausted retries without a response")  # pragma: no cover

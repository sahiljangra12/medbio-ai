"""One polite HTTP client shared by every data tool.

Each public service gets a minimum gap between requests, a timeout and a
small number of retries on 429 / 5xx. Tools never call ``requests``
directly, so tests can swap ``HttpClient`` for a fake.
"""

from __future__ import annotations

import os
import threading
import time
from typing import Any
from urllib.parse import urlparse

import requests

# Minimum seconds between requests, per host. NCBI allows 3 requests/s
# without an API key and 10/s with one; the other services publish no hard
# number, so they get a conservative gap.
MIN_GAP_S = {
    "eutils.ncbi.nlm.nih.gov": 0.4,
    "clinicaltrials.gov": 0.25,
    "api.fda.gov": 0.25,
    "www.ebi.ac.uk": 0.25,
    "gnomad.broadinstitute.org": 0.5,
}
DEFAULT_GAP_S = 0.5
RETRY_STATUS = {429, 500, 502, 503, 504}


class HttpError(RuntimeError):
    """A request that failed after retries, or was rejected (4xx)."""

    def __init__(self, url: str, status: int | None, detail: str):
        self.url, self.status, self.detail = url, status, detail
        super().__init__(f"{url} -> {status or 'no response'}: {detail[:200]}")


def _retry_after(resp) -> float:
    """Seconds the server asked us to wait (Retry-After header), capped at 30."""
    try:
        return min(float(getattr(resp, "headers", {}).get("Retry-After", 0)), 30.0)
    except (TypeError, ValueError):
        return 0.0


class HttpClient:
    def __init__(self, timeout_s: float = 30.0, max_attempts: int = 3,
                 session: requests.Session | None = None):
        self.timeout_s = timeout_s
        self.max_attempts = max_attempts
        self.session = session or requests.Session()
        contact = os.environ.get("MEDBIO_EMAIL", "")
        self.session.headers["User-Agent"] = (
            f"medbio-research-assistant/0.1 ({contact or 'no contact set'})"
        )
        self._last: dict[str, float] = {}
        self._lock = threading.Lock()

    def _wait(self, host: str) -> None:
        gap = MIN_GAP_S.get(host, DEFAULT_GAP_S)
        if host == "eutils.ncbi.nlm.nih.gov" and os.environ.get("NCBI_API_KEY"):
            gap = 0.11
        with self._lock:
            due = self._last.get(host, 0.0) + gap
            now = time.monotonic()
            if due > now:
                time.sleep(due - now)
            self._last[host] = time.monotonic()

    def request(self, method: str, url: str, **kwargs: Any) -> requests.Response:
        host = urlparse(url).netloc
        last_error: tuple[int | None, str] = (None, "not attempted")
        for attempt in range(1, self.max_attempts + 1):
            retry_after = 0.0
            self._wait(host)
            try:
                resp = self.session.request(method, url, timeout=self.timeout_s, **kwargs)
            except requests.RequestException as exc:
                last_error = (None, str(exc))
            else:
                if resp.status_code < 400:
                    return resp
                last_error = (resp.status_code, resp.text)
                if resp.status_code not in RETRY_STATUS:
                    break
                retry_after = _retry_after(resp)
            if attempt < self.max_attempts:
                time.sleep(max(1.5 ** attempt, retry_after))
        raise HttpError(url, *last_error)

    def get_json(self, url: str, params: dict | None = None) -> Any:
        return self.request("GET", url, params=params).json()

    def get_text(self, url: str, params: dict | None = None) -> str:
        return self.request("GET", url, params=params).text

    def post_json(self, url: str, payload: dict) -> Any:
        return self.request("POST", url, json=payload).json()


_default: HttpClient | None = None


def default_client() -> HttpClient:
    global _default
    if _default is None:
        _default = HttpClient()
    return _default

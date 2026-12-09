import pytest
import requests

from medbio import http as http_mod
from medbio.http import HttpClient, HttpError


class FakeResponse:
    def __init__(self, status, payload=None, text="", headers=None):
        self.status_code, self._payload, self.text = status, payload, text
        self.headers = headers or {}

    def json(self):
        return self._payload


class FakeSession:
    def __init__(self, outcomes):
        self.outcomes, self.headers, self.sent = list(outcomes), {}, 0

    def request(self, method, url, **kwargs):
        self.sent += 1
        outcome = self.outcomes.pop(0)
        if isinstance(outcome, Exception):
            raise outcome
        return outcome


@pytest.fixture(autouse=True)
def no_sleep(monkeypatch):
    monkeypatch.setattr(http_mod.time, "sleep", lambda s: None)


def test_retries_on_503_then_succeeds():
    session = FakeSession([FakeResponse(503, text="busy"), FakeResponse(200, {"ok": 1})])
    assert HttpClient(session=session).get_json("https://api.fda.gov/x") == {"ok": 1}
    assert session.sent == 2


def test_does_not_retry_a_400():
    session = FakeSession([FakeResponse(400, text="bad query")])
    with pytest.raises(HttpError) as err:
        HttpClient(session=session).get_json("https://api.fda.gov/x")
    assert err.value.status == 400 and session.sent == 1


def test_gives_up_after_max_attempts_on_network_error():
    session = FakeSession([requests.ConnectionError("down")] * 3)
    with pytest.raises(HttpError) as err:
        HttpClient(session=session, max_attempts=3).get_json("https://clinicaltrials.gov/x")
    assert err.value.status is None and session.sent == 3


def test_spaces_requests_to_the_same_host(monkeypatch):
    clock = {"t": 100.0}
    slept = []
    monkeypatch.setattr(http_mod.time, "monotonic", lambda: clock["t"])

    def fake_sleep(seconds):
        slept.append(seconds)
        clock["t"] += seconds

    monkeypatch.setattr(http_mod.time, "sleep", fake_sleep)
    session = FakeSession([FakeResponse(200, {}), FakeResponse(200, {})])
    client = HttpClient(session=session)
    client.get_json("https://eutils.ncbi.nlm.nih.gov/a")
    client.get_json("https://eutils.ncbi.nlm.nih.gov/b")
    assert slept == [pytest.approx(0.4)]


def test_honours_retry_after_header(monkeypatch):
    slept = []
    monkeypatch.setattr(http_mod.time, "sleep", slept.append)
    session = FakeSession([FakeResponse(429, text="slow down", headers={"Retry-After": "7"}),
                           FakeResponse(200, {"ok": 1})])
    HttpClient(session=session).get_json("https://api.fda.gov/x")
    assert 7.0 in slept

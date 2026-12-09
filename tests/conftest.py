"""Test doubles: no test touches the network or needs an API key."""

from types import SimpleNamespace

import pytest

from medbio.http import HttpError


class FakeHttp:
    """Answers requests from a routing table keyed by a URL fragment."""

    def __init__(self, routes: dict):
        self.routes = routes
        self.calls: list[tuple[str, dict]] = []

    def _find(self, url: str, params):
        self.calls.append((url, params or {}))
        for fragment, payload in self.routes.items():
            if fragment in url:
                if isinstance(payload, Exception):
                    raise payload
                return payload(params) if callable(payload) else payload
        raise HttpError(url, 404, "no route in FakeHttp")

    def get_json(self, url, params=None):
        return self._find(url, params)

    def get_text(self, url, params=None):
        return self._find(url, params)

    def post_json(self, url, payload):
        return self._find(url, payload)


class ScriptedClaude:
    """Stands in for anthropic.Anthropic: replays a list of responses."""

    def __init__(self, responses: list):
        self._responses = list(responses)
        self.requests: list[dict] = []
        self.messages = SimpleNamespace(create=self._create)

    def _create(self, **kwargs):
        self.requests.append(kwargs)
        return self._responses.pop(0)


def text_block(text):
    return SimpleNamespace(type="text", text=text)


def tool_use(name, arguments, call_id="toolu_1"):
    return SimpleNamespace(type="tool_use", name=name, input=arguments, id=call_id)


def response(*blocks, stop_reason="end_turn"):
    return SimpleNamespace(content=list(blocks), stop_reason=stop_reason)


@pytest.fixture
def fake_http():
    return FakeHttp

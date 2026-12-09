"""The research agent: a Claude tool-use loop over the data tools, followed
by an automatic citation check."""

from __future__ import annotations

import json
import os
from dataclasses import dataclass, field
from typing import Any, Callable

from . import safety
from .evidence import Ledger, Verification, sources_section, verify
from .tools import TOOL_FUNCTIONS, TOOL_SCHEMAS

DEFAULT_MODEL = os.environ.get("MEDBIO_MODEL", "claude-sonnet-5-5")
MAX_TOOL_RESULT_CHARS = 24_000


@dataclass
class ToolCall:
    name: str
    arguments: dict
    ok: bool
    summary: str


@dataclass
class Answer:
    question: str
    text: str
    verification: Verification | None
    ledger: Ledger
    tool_calls: list[ToolCall] = field(default_factory=list)
    stopped_early: bool = False
    screened: bool = False

    def to_markdown(self) -> str:
        if self.screened:
            return self.text
        parts = [f"# {self.question.strip()}", "", self.text.strip(), ""]
        if self.stopped_early:
            parts += ["> ⚠ The search budget ran out before the assistant finished. "
                      "This answer may be incomplete.", ""]
        if self.verification is not None:
            parts += [sources_section(self.verification, self.ledger), ""]
        parts += ["## How this answer was produced", ""]
        parts += [f"{i}. `{c.name}` {json.dumps(c.arguments, ensure_ascii=False)} → {c.summary}"
                  for i, c in enumerate(self.tool_calls, 1)] or ["_No database lookups were made._"]
        parts += ["", "---", safety.DISCLAIMER]
        return "\n".join(parts)


def _block_attr(block: Any, name: str, default: Any = None) -> Any:
    return block.get(name, default) if isinstance(block, dict) else getattr(block, name, default)


class ResearchAgent:
    """Answer one question with cited evidence.

    ``client`` is an ``anthropic.Anthropic`` instance (or anything with the
    same ``messages.create`` method, which is how the tests drive the loop
    without a network). ``tools`` maps tool names to callables returning
    ``{"source": ..., "records": [...]}``.
    """

    def __init__(self, client: Any = None, model: str = DEFAULT_MODEL, max_steps: int = 14,
                 max_tokens: int = 6000, tools: dict[str, Callable[..., dict]] | None = None,
                 on_event: Callable[[str], None] | None = None):
        if client is None:
            import anthropic  # imported here so tests need no SDK or key
            client = anthropic.Anthropic()  # reads ANTHROPIC_API_KEY from the environment
        self.client, self.model = client, model
        self.max_steps, self.max_tokens = max_steps, max_tokens
        self.tools = tools if tools is not None else TOOL_FUNCTIONS
        self.on_event = on_event or (lambda message: None)

    def _run_tool(self, name: str, arguments: dict, ledger: Ledger) -> tuple[str, bool, str]:
        func = self.tools.get(name)
        if func is None:
            return json.dumps({"error": f"unknown tool {name!r}"}), False, "unknown tool"
        try:
            result = func(**arguments)
        except Exception as exc:  # a failed lookup goes back to the model as an error
            return json.dumps({"error": f"{type(exc).__name__}: {exc}"}), False, f"failed: {exc}"
        ledger.record(result)
        n = len(result.get("records", []))
        total = result.get("total_matches")
        summary = f"{n} record{'s' if n != 1 else ''}" + (f" of {total} matches" if total is not None else "")
        text = json.dumps(result, ensure_ascii=False)
        if len(text) > MAX_TOOL_RESULT_CHARS:
            text = text[:MAX_TOOL_RESULT_CHARS] + '... [truncated: ask for fewer results]'
        return text, True, summary

    def ask(self, question: str) -> Answer:
        ledger = Ledger()
        urgent = safety.screen(question)
        if urgent:
            return Answer(question, urgent, None, ledger, screened=True)

        messages: list[dict] = [{"role": "user", "content": question}]
        calls: list[ToolCall] = []
        text, stopped_early = "", True
        for _ in range(self.max_steps):
            response = self.client.messages.create(
                model=self.model, max_tokens=self.max_tokens, system=safety.SYSTEM_PROMPT,
                tools=TOOL_SCHEMAS, messages=messages)
            content = list(_block_attr(response, "content", []))
            text = "\n".join(_block_attr(b, "text", "") for b in content
                             if _block_attr(b, "type") == "text").strip() or text
            uses = [b for b in content if _block_attr(b, "type") == "tool_use"]
            if _block_attr(response, "stop_reason") != "tool_use" or not uses:
                stopped_early = False
                break
            messages.append({"role": "assistant", "content": content})
            results = []
            for use in uses:
                name, args = _block_attr(use, "name"), dict(_block_attr(use, "input") or {})
                self.on_event(f"{name} {json.dumps(args, ensure_ascii=False)}")
                payload, ok, summary = self._run_tool(name, args, ledger)
                calls.append(ToolCall(name, args, ok, summary))
                results.append({"type": "tool_result", "tool_use_id": _block_attr(use, "id"),
                                "content": payload, **({} if ok else {"is_error": True})})
            messages.append({"role": "user", "content": results})

        return Answer(question, text, verify(text, ledger), ledger, calls, stopped_early)

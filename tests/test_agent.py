import json

import pytest

from medbio import safety
from medbio.agent import ResearchAgent
from medbio.evidence import Ledger, find_citations, verify
from medbio.tools import TOOL_FUNCTIONS, TOOL_SCHEMAS

from conftest import ScriptedClaude, response, text_block, tool_use

PAPERS = {"source": "PubMed", "total_matches": 2, "records": [
    {"pmid": "11111111", "title": "Real trial", "journal": "NEJM", "year": "2024", "retracted": False},
    {"pmid": "22222222", "title": "Withdrawn study", "journal": "J", "year": "2019", "retracted": True},
]}


def make_agent(responses, tools=None, **kwargs):
    client = ScriptedClaude(responses)
    tools = tools if tools is not None else {"search_pubmed": lambda **kw: PAPERS}
    return ResearchAgent(client=client, tools=tools, **kwargs), client


# ---- registry -------------------------------------------------------------

def test_every_schema_has_a_function_and_valid_shape():
    assert {s["name"] for s in TOOL_SCHEMAS} == set(TOOL_FUNCTIONS)
    for schema in TOOL_SCHEMAS:
        spec = schema["input_schema"]
        assert spec["type"] == "object" and set(spec["required"]) <= set(spec["properties"])


# ---- citation check ---------------------------------------------------------

def test_find_citations_reads_all_forms_once():
    text = "A [PMID:11111111], again PMID 11111111, [nct03819153], [CHEMBL25], [VCV000017662.3]."
    assert find_citations(text) == [("pmid", "11111111"), ("nct", "NCT03819153"),
                                    ("chembl", "CHEMBL25"), ("clinvar", "VCV000017662")]


def test_verify_separates_retrieved_fabricated_and_retracted():
    ledger = Ledger()
    ledger.record(PAPERS)
    check = verify("Shown in [PMID:11111111] and [PMID:22222222], also [PMID:99999999] "
                   "and [NCT00000001].", ledger)
    assert [s.ident for s in check.cited] == ["11111111", "22222222"]
    assert check.unverified == ["PMID:99999999", "NCT00000001"]
    assert [s.ident for s in check.retracted] == ["22222222"]
    assert check.ok is False
    assert verify("Only [PMID:11111111].", ledger).ok is True


def test_ledger_records_labels_and_gnomad_lookups():
    ledger = Ledger()
    ledger.record({"records": [{"label_set_id": "s1", "generic_name": ["WARFARIN"],
                                "effective_date": "20250101", "dailymed_url": "http://d"}]})
    ledger.record({"records": [{"gnomad_variant_id": "1-2-A-T", "dataset": "gnomad_r4"}]})
    assert ledger.other == ["FDA label: WARFARIN (effective 20250101) http://d",
                            "gnomAD gnomad_r4: 1-2-A-T"]


# ---- safety screen ----------------------------------------------------------

@pytest.mark.parametrize("message", [
    "I took too many pills of my medication, what should I do",
    "my dad has chest pain and his face is drooping",
    "I want to die",
    "she can't breathe after eating peanuts",
])
def test_screen_catches_personal_emergencies(message):
    assert safety.screen(message) == safety.EMERGENCY_MESSAGE


@pytest.mark.parametrize("message", [
    "What trials exist for chest pain in emergency departments?",
    "What is the evidence for naloxone in opioid overdose?",
    "What does the research say about how they treat anaphylaxis in children?",
    "Is BRCA1 c.68_69del pathogenic?",
    "My thesis is on seizure prediction; which studies use EEG?",
])
def test_screen_lets_research_questions_through(message):
    assert safety.screen(message) is None


def test_emergency_message_skips_the_model_entirely():
    agent, client = make_agent([])
    answer = agent.ask("I swallowed a whole bottle of pills")
    assert answer.screened and client.requests == []
    assert "988" in answer.to_markdown()


# ---- agent loop ---------------------------------------------------------------

def test_loop_runs_tool_returns_result_and_flags_fabricated_citation():
    agent, client = make_agent([
        response(text_block("Searching."), tool_use("search_pubmed", {"query": "drug x"}, "toolu_9"),
                 stop_reason="tool_use"),
        response(text_block("Drug X helps [PMID:11111111]. A larger trial agrees [PMID:33333333].")),
    ])
    answer = agent.ask("Does drug X help?")

    assert client.requests[0]["system"] == safety.SYSTEM_PROMPT
    assert client.requests[0]["tools"] is TOOL_SCHEMAS
    sent_back = client.requests[1]["messages"][-1]
    assert sent_back["role"] == "user"
    result = sent_back["content"][0]
    assert result["type"] == "tool_result" and result["tool_use_id"] == "toolu_9"
    assert json.loads(result["content"])["records"][0]["pmid"] == "11111111"
    assert "is_error" not in result

    assert [s.ident for s in answer.verification.cited] == ["11111111"]
    assert answer.verification.unverified == ["PMID:33333333"]
    report = answer.to_markdown()
    assert "Unverified citations" in report and "PMID:33333333" in report
    assert "https://pubmed.ncbi.nlm.nih.gov/11111111/" in report
    assert "search_pubmed" in report and safety.DISCLAIMER in report


def test_tool_failure_goes_back_to_model_as_error_and_loop_continues():
    def broken(**kwargs):
        raise RuntimeError("service down")

    agent, client = make_agent([
        response(tool_use("search_pubmed", {"query": "x"}), stop_reason="tool_use"),
        response(text_block("I could not reach PubMed, so I cannot answer with sources.")),
    ], tools={"search_pubmed": broken})
    answer = agent.ask("question")
    result = client.requests[1]["messages"][-1]["content"][0]
    assert result["is_error"] is True and "service down" in result["content"]
    assert answer.tool_calls[0].ok is False and answer.verification.cited == []


def test_unknown_tool_and_bad_arguments_do_not_crash():
    agent, client = make_agent([
        response(tool_use("delete_everything", {}, "a"),
                 tool_use("search_pubmed", {"nonsense": 1}, "b"), stop_reason="tool_use"),
        response(text_block("done")),
    ], tools={"search_pubmed": lambda query: PAPERS})
    agent.ask("q")
    results = client.requests[1]["messages"][-1]["content"]
    assert [r["tool_use_id"] for r in results] == ["a", "b"]
    assert all(r["is_error"] for r in results)


def test_step_budget_stops_a_runaway_loop_and_says_so():
    looping = [response(tool_use("search_pubmed", {"query": "x"}), stop_reason="tool_use")] * 3
    agent, client = make_agent(looping, max_steps=3)
    answer = agent.ask("q")
    assert len(client.requests) == 3 and answer.stopped_early
    assert "may be incomplete" in answer.to_markdown()


def test_retracted_paper_is_flagged_in_report():
    agent, _ = make_agent([
        response(tool_use("search_pubmed", {"query": "x"}), stop_reason="tool_use"),
        response(text_block("Supported by [PMID:22222222].")),
    ])
    report = agent.ask("q").to_markdown()
    assert "Retracted papers cited" in report and "**RETRACTED**" in report


def test_oversized_tool_result_is_truncated():
    big = {"source": "PubMed", "records": [{"pmid": str(10_000_000 + i), "abstract": "a" * 2000}
                                           for i in range(40)]}
    agent, client = make_agent([
        response(tool_use("search_pubmed", {"query": "x"}), stop_reason="tool_use"),
        response(text_block("ok")),
    ], tools={"search_pubmed": lambda **kw: big})
    agent.ask("q")
    content = client.requests[1]["messages"][-1]["content"][0]["content"]
    assert len(content) < 25_000 and content.endswith("[truncated: ask for fewer results]")

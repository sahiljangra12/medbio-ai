// Run with:  node --test tests/js/
import test from "node:test";
import assert from "node:assert/strict";
import {
  parsePubmedXml, searchPubmed, searchClinvar, getDrugLabel, Ledger, findCitations,
  verify, screen, EMERGENCY_MESSAGE, ask, toMarkdown, TOOL_SCHEMAS, TOOLS,
} from "../../docs/medbio.js";

const XML = `<?xml version="1.0"?><PubmedArticleSet>
<PubmedArticle><MedlineCitation><PMID Version="1">11111111</PMID><Article>
<Journal><ISOAbbreviation>N Engl J Med</ISOAbbreviation><JournalIssue><PubDate><Year>2024</Year></PubDate></JournalIssue></Journal>
<ArticleTitle>Drug X in <i>kidney</i> disease &amp; diabetes</ArticleTitle>
<Abstract><AbstractText Label="BACKGROUND">Background text.</AbstractText><AbstractText Label="RESULTS">HR 0.76; P&lt;0.001.</AbstractText></Abstract>
<AuthorList><Author><LastName>Rao</LastName><Initials>A</Initials></Author><Author><CollectiveName>FLOW Committees</CollectiveName></Author></AuthorList>
<PublicationTypeList><PublicationType UI="D016449">Randomized Controlled Trial</PublicationType></PublicationTypeList>
</Article></MedlineCitation><PubmedData><ReferenceList><Reference><ArticleIdList><ArticleId IdType="pubmed">99999999</ArticleId></ArticleIdList></Reference></ReferenceList></PubmedData></PubmedArticle>
<PubmedArticle><MedlineCitation><PMID Version="1">22222222</PMID><Article>
<Journal><Title>Some Journal</Title><JournalIssue><PubDate><MedlineDate>2019 Jan-Feb</MedlineDate></PubDate></JournalIssue></Journal>
<ArticleTitle>A withdrawn study</ArticleTitle>
<PublicationTypeList><PublicationType>Retracted Publication</PublicationType></PublicationTypeList>
</Article></MedlineCitation></PubmedArticle></PubmedArticleSet>`;

const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
const textResp = (body) => ({ ok: true, status: 200, text: async () => body, json: async () => JSON.parse(body) });

function router(routes) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url: String(url), init });
    for (const [fragment, reply] of Object.entries(routes)) {
      if (String(url).includes(fragment)) return typeof reply === "function" ? reply(url, init) : reply;
    }
    throw new Error("no route for " + url);
  };
  fn.calls = calls;
  return fn;
}

test("parsePubmedXml reads fields, flattens markup and entities, flags retraction", () => {
  const [a, b] = parsePubmedXml(XML);
  assert.equal(a.pmid, "11111111"); // not the PMID in the reference list
  assert.equal(a.title, "Drug X in kidney disease & diabetes");
  assert.equal(a.abstract, "BACKGROUND: Background text.\nRESULTS: HR 0.76; P<0.001.");
  assert.deepEqual(a.authors, ["Rao A", "FLOW Committees"]);
  assert.deepEqual([a.year, a.journal, a.retracted], ["2024", "N Engl J Med", false]);
  assert.deepEqual([b.year, b.journal, b.retracted, b.abstract], ["2019", "Some Journal", true, ""]);
});

test("searchPubmed keeps search order, caps max_results, skips fetch on no hits", async () => {
  const f = router({
    "esearch.fcgi": json({ esearchresult: { count: "57", idlist: ["22222222", "11111111"], querytranslation: "q" } }),
    "efetch.fcgi": textResp(XML),
  });
  const out = await searchPubmed({ query: "drug x", max_results: 500 }, f);
  assert.equal(out.total_matches, 57);
  assert.deepEqual(out.records.map((r) => r.pmid), ["22222222", "11111111"]);
  assert.match(f.calls[0].url, /retmax=25/);
  const none = router({ "esearch.fcgi": json({ esearchresult: { count: "0", idlist: [] } }) });
  assert.deepEqual((await searchPubmed({ query: "zz" }, none)).records, []);
  assert.equal(none.calls.length, 1);
});

test("searchClinvar puts the exactly named variant first and keeps review status", async () => {
  const rec = (accession, title, description) => ({ accession, title, genes: [{ symbol: "BRCA1" }],
    germline_classification: { description, review_status: "reviewed by expert panel", last_evaluated: "2026/01/31 00:00", trait_set: [{ trait_name: "HBOC" }] } });
  const f = router({
    "esearch.fcgi": json({ esearchresult: { count: "2", idlist: ["1", "2"] } }),
    "esummary.fcgi": json({ result: { 1: rec("VCV000054425", "NM_007294.4(BRCA1):c.1974G>C (p.Met658Ile)", "Conflicting"),
                                      2: rec("VCV000017662", "NM_007294.4(BRCA1):c.68_69del (p.Glu23fs)", "Pathogenic") } }),
  });
  const out = await searchClinvar({ query: "NM_007294.4(BRCA1):c.68_69del" }, f);
  assert.deepEqual(out.records.map((r) => r.clinvar_accession), ["VCV000017662", "VCV000054425"]);
  assert.equal(out.records[0].review_status, "reviewed by expert panel");
  assert.equal(out.records[0].last_evaluated, "2026/01/31");
});

test("getDrugLabel returns present sections, truncates, treats 404 as not found", async () => {
  const label = { results: [{ set_id: "abc", effective_time: "20250101",
    openfda: { generic_name: ["WARFARIN SODIUM"], brand_name: ["Coumadin"] },
    boxed_warning: ["WARNING: BLEEDING RISK"], drug_interactions: ["x".repeat(5000)] }] };
  const rec = (await getDrugLabel({ drug_name: "warfarin", sections: ["boxed_warning", "drug_interactions", "dosage"] },
    router({ "api.fda.gov": json(label) }))).records[0];
  assert.equal(rec.sections.boxed_warning, "WARNING: BLEEDING RISK");
  assert.ok(rec.sections.drug_interactions.endsWith("[truncated]"));
  assert.equal(rec.sections.dosage, undefined);
  assert.ok(rec.dailymed_url.endsWith("setid=abc"));
  const none = await getDrugLabel({ drug_name: "notadrug" }, router({ "api.fda.gov": json({}, 404) }));
  assert.deepEqual(none.records, []);
  await assert.rejects(getDrugLabel({ drug_name: 'x" OR "y' }, router({})));
  await assert.rejects(getDrugLabel({ drug_name: "warfarin" }, router({ "api.fda.gov": json({}, 500) })));
});

test("verify separates retrieved, fabricated and retracted citations", () => {
  const ledger = new Ledger();
  ledger.record({ records: parsePubmedXml(XML) });
  ledger.record({ records: [{ clinvar_accession: "VCV000017662", title: "t", classification: "Pathogenic" }] });
  assert.deepEqual(findCitations("[PMID:11111111] PMID 11111111 [vcv000017662.3]"),
    [{ kind: "pmid", id: "11111111" }, { kind: "clinvar", id: "VCV000017662" }]);
  const check = verify("A [PMID:11111111], B [PMID:22222222], C [PMID:33333333], D [VCV000017662], E [VCV000000001].", ledger);
  assert.deepEqual(check.cited.map((s) => s.id), ["11111111", "22222222", "VCV000017662"]);
  assert.deepEqual(check.unverified.map((u) => u.id), ["33333333", "VCV000000001"]);
  assert.deepEqual(check.retracted.map((s) => s.id), ["22222222"]);
  assert.equal(check.ok, false);
  assert.equal(verify("Only [PMID:11111111].", ledger).ok, true);
});

test("screen catches personal emergencies and lets research questions through", () => {
  for (const m of ["I took too many pills of my medication", "my dad has chest pain and his face is drooping",
                   "I want to die", "she can't breathe after eating peanuts"]) {
    assert.equal(screen(m), EMERGENCY_MESSAGE, m);
  }
  for (const m of ["What trials exist for chest pain in emergency departments?",
                   "What is the evidence for naloxone in opioid overdose?",
                   "semaglutide chronic kidney disease", "Is BRCA1 c.68_69del pathogenic?",
                   "My thesis is on seizure prediction; which studies use EEG?"]) {
    assert.equal(screen(m), null, m);
  }
});

test("schemas match the tools", () => {
  assert.deepEqual(TOOL_SCHEMAS.map((s) => s.name).sort(), Object.keys(TOOLS).sort());
});

const claude = (...turns) => {
  const queue = [...turns];
  return (url, init) => json(queue.shift());
};
const PAPERS = { source: "PubMed", total_matches: 2, records: parsePubmedXml(XML) };

test("ask: runs the tool, returns tool_result, flags a fabricated citation", async () => {
  const f = router({ "api.anthropic.com": claude(
    { stop_reason: "tool_use", content: [{ type: "text", text: "Searching." },
      { type: "tool_use", id: "toolu_9", name: "search_pubmed", input: { query: "drug x" } }] },
    { stop_reason: "end_turn", content: [{ type: "text", text: "Helps [PMID:11111111]. Also [PMID:33333333]." }] }) });
  const seen = [];
  const answer = await ask("Does drug X help?", { apiKey: "k", fetchFn: f, onStep: (s) => seen.push(s.summary),
    tools: { search_pubmed: async () => PAPERS } });

  const first = f.calls[0].init;
  assert.equal(first.headers["x-api-key"], "k");
  assert.equal(first.headers["anthropic-dangerous-direct-browser-access"], "true");
  const sent = JSON.parse(f.calls[1].init.body).messages.at(-1);
  assert.equal(sent.role, "user");
  assert.equal(sent.content[0].type, "tool_result");
  assert.equal(sent.content[0].tool_use_id, "toolu_9");
  assert.equal(sent.content[0].is_error, undefined);
  assert.equal(JSON.parse(sent.content[0].content).records[0].pmid, "11111111");

  assert.deepEqual(seen, ["2 records of 2 matches"]);
  assert.deepEqual(answer.verification.cited.map((s) => s.id), ["11111111"]);
  assert.deepEqual(answer.verification.unverified.map((u) => u.id), ["33333333"]);
  const md = toMarkdown("Does drug X help?", answer);
  assert.match(md, /## Unverified citations[\s\S]*PMID:33333333/);
  assert.match(md, /https:\/\/pubmed\.ncbi\.nlm\.nih\.gov\/11111111\//);
});

test("ask: tool failure and unknown tool go back as errors; loop continues", async () => {
  const f = router({ "api.anthropic.com": claude(
    { stop_reason: "tool_use", content: [
      { type: "tool_use", id: "a", name: "delete_everything", input: {} },
      { type: "tool_use", id: "b", name: "search_pubmed", input: { query: "x" } }] },
    { stop_reason: "end_turn", content: [{ type: "text", text: "Could not search." }] }) });
  const answer = await ask("q", { apiKey: "k", fetchFn: f,
    tools: { search_pubmed: async () => { throw new Error("service down"); } } });
  const results = JSON.parse(f.calls[1].init.body).messages.at(-1).content;
  assert.deepEqual(results.map((r) => [r.tool_use_id, r.is_error]), [["a", true], ["b", true]]);
  assert.match(results[1].content, /service down/);
  assert.equal(answer.verification.cited.length, 0);
});

test("ask: step budget stops a runaway loop; emergency skips the model; API errors are readable", async () => {
  const loop = { stop_reason: "tool_use", content: [{ type: "tool_use", id: "t", name: "search_pubmed", input: { query: "x" } }] };
  const f = router({ "api.anthropic.com": claude(loop, loop, loop) });
  const answer = await ask("q", { apiKey: "k", fetchFn: f, maxSteps: 3, tools: { search_pubmed: async () => PAPERS } });
  assert.equal(f.calls.length, 3);
  assert.equal(answer.stoppedEarly, true);

  const never = router({});
  const urgent = await ask("I swallowed a whole bottle of pills", { apiKey: "k", fetchFn: never });
  assert.equal(urgent.screened, true);
  assert.equal(never.calls.length, 0);

  const bad = router({ "api.anthropic.com": json({ error: { message: "invalid x-api-key" } }, 401) });
  await assert.rejects(ask("q", { apiKey: "bad", fetchFn: bad }), /rejected the API key/);
});

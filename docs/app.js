import {
  searchPubmed, searchClinvar, getDrugLabel, ask, toMarkdown, screen, Ledger,
  SOURCE_URL, sourceLabel,
} from "./medbio.js";

const $ = (id) => document.getElementById(id);
const form = $("ask-form"), question = $("question"), go = $("go"), status = $("status");
const results = $("results"), ledgerList = $("ledger-list"), ledgerEmpty = $("ledger-empty");

// Build DOM with textContent only: everything from the databases is untrusted text.
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value == null || value === false) continue;
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = value;
    else node.setAttribute(key, value);
  }
  for (const child of children.flat()) {
    if (child != null) node.append(child);
  }
  return node;
}
const link = (href, text, cls) => el("a", { href, target: "_blank", rel: "noopener noreferrer", class: cls, text });

const MODES = {
  papers: { label: "Topic or PubMed query", button: "Search PubMed", busy: "Searching PubMed…",
            placeholder: "semaglutide chronic kidney disease" },
  variant: { label: "Variant or gene", button: "Look up in ClinVar", busy: "Asking ClinVar…",
             placeholder: "NM_007294.4(BRCA1):c.68_69del, or rs80357914, or BRCA1[gene]" },
  label: { label: "Drug name", button: "Get FDA label", busy: "Fetching the label…",
           placeholder: "warfarin" },
  ai: { label: "Your research question", button: "Write cited answer", busy: "Working…",
        placeholder: "What is the randomized-trial evidence that GLP-1 receptor agonists slow chronic kidney disease?" },
};
const EXAMPLES = [
  { mode: "papers", text: "semaglutide chronic kidney disease", study: "randomized controlled trial[pt]" },
  { mode: "variant", text: "NM_007294.4(BRCA1):c.68_69del" },
  { mode: "label", text: "warfarin" },
  { mode: "ai", text: "What is the randomized-trial evidence that GLP-1 receptor agonists slow chronic kidney disease?" },
];

const currentMode = () => form.elements.mode.value;

function applyMode() {
  const mode = MODES[currentMode()];
  $("question-label").textContent = mode.label;
  question.placeholder = mode.placeholder;
  go.textContent = mode.button;
  $("options-papers").hidden = currentMode() !== "papers";
  $("options-ai").hidden = currentMode() !== "ai";
}
form.addEventListener("change", (event) => { if (event.target.name === "mode") applyMode(); });

for (const example of EXAMPLES) {
  const button = el("button", { type: "button", text: `${MODES[example.mode].button}: ${example.text}` });
  button.addEventListener("click", () => {
    form.elements.mode.value = example.mode;
    applyMode();
    question.value = example.text;
    $("study-type").value = example.study || "";
    if (example.mode === "ai" && !$("api-key").value) { $("api-key").focus(); return; }
    form.requestSubmit();
  });
  $("examples").append(button);
}

// replaceChildren does not flatten arrays or skip nulls, so do both here.
const show = (...nodes) => results.replaceChildren(...nodes.flat(Infinity).filter((n) => n != null && n !== false));

function setStatus(text, isError = false) {
  status.textContent = text;
  status.className = isError ? "error" : "";
}

// ---- Ledger ---------------------------------------------------------------

let shown = new Set();
function resetLedger() { shown = new Set(); ledgerList.replaceChildren(); ledgerEmpty.hidden = false; }
function showLedger(ledger) {
  for (const [key, s] of ledger.sources) {
    if (shown.has(key)) continue;
    shown.add(key);
    ledgerList.append(el("li", { class: "arrive", "data-key": key },
      link(SOURCE_URL[s.kind](s.id), sourceLabel(s.kind, s.id), "id"),
      el("span", { text: s.title }),
      el("span", { class: "where", text: (s.retracted ? "RETRACTED. " : "") + s.detail })));
  }
  for (const l of ledger.labels) {
    const key = `label:${l.url}`;
    if (shown.has(key)) continue;
    shown.add(key);
    ledgerList.append(el("li", { class: "arrive", "data-key": key },
      l.url ? link(l.url, `FDA label: ${l.name}`, "id") : el("span", { class: "id", text: `FDA label: ${l.name}` }),
      el("span", { class: "where", text: `effective ${formatDate(l.effective_date)}` })));
  }
  ledgerEmpty.hidden = shown.size > 0;
}
const formatDate = (d) => (/^\d{8}$/.test(d) ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}` : d || "date unknown");

// ---- Renderers ----------------------------------------------------------------

const SHORT_TYPES = {
  "Randomized Controlled Trial": "Randomized trial", "Meta-Analysis": "Meta-analysis",
  "Network Meta-Analysis": "Network meta-analysis", "Systematic Review": "Systematic review",
  "Review": "Review", "Clinical Trial": "Clinical trial", "Observational Study": "Observational study",
  "Case Reports": "Case report", "Practice Guideline": "Guideline", "Guideline": "Guideline",
  "Preprint": "Preprint",
};

function paperCard(rec) {
  const tags = rec.publication_types.map((t) => SHORT_TYPES[t]).filter(Boolean);
  return el("article", { class: "record" },
    el("h3", {}, link(SOURCE_URL.pmid(rec.pmid), rec.title || "(no title)")),
    el("p", { class: "byline", text: [rec.authors.join(", "), `${rec.journal} ${rec.year}`.trim(), `PMID ${rec.pmid}`].filter(Boolean).join(". ") }),
    el("ul", { class: "tags" },
      rec.retracted ? el("li", { class: "flag", text: "Retracted" }) : null,
      [...new Set(tags)].map((t) => el("li", { text: t }))),
    rec.abstract
      ? el("details", {}, el("summary", { text: "Abstract" }), el("p", { text: rec.abstract }))
      : el("p", { class: "byline", text: "No abstract in PubMed." }));
}

function renderPapers(out, query) {
  const pubmedUrl = "https://pubmed.ncbi.nlm.nih.gov/?" + new URLSearchParams({ term: out.query });
  const trialsUrl = "https://clinicaltrials.gov/search?" + new URLSearchParams({ term: query });
  show(
    el("h2", { text: out.total_matches ? `${out.records.length} of ${out.total_matches.toLocaleString()} papers` : "No papers found" }),
    el("p", { class: "result-meta" },
      link(pubmedUrl, "Open this search on PubMed"), link(trialsUrl, "Look for registered trials on ClinicalTrials.gov")),
    out.records.length ? out.records.map(paperCard)
      : el("p", { class: "empty", text: "PubMed found nothing for this query. Try fewer or more general words, or remove the study-type filter." }));
}

function renderVariants(out) {
  show(
    el("h2", { text: out.records.length ? `${out.records.length} of ${out.total_matches.toLocaleString()} ClinVar records` : "No ClinVar records found" }),
    el("p", { class: "note", text: "A ClinVar classification describes a variant, not a person. What it means for someone depends on their history and needs a genetics professional." }),
    out.records.length ? out.records.map((rec) => el("article", { class: "record" },
      el("h3", {}, link(SOURCE_URL.clinvar(rec.clinvar_accession), rec.title || rec.clinvar_accession)),
      el("dl", {},
        el("dt", { text: "Classification" }), el("dd", { text: rec.classification || "not provided" }),
        el("dt", { text: "Review status" }), el("dd", { text: rec.review_status || "not provided" }),
        el("dt", { text: "Last evaluated" }), el("dd", { text: rec.last_evaluated || "not provided" }),
        el("dt", { text: "Conditions" }), el("dd", { text: rec.conditions.join("; ") || "not provided" }),
        el("dt", { text: "Accession" }), el("dd", { text: rec.clinvar_accession }))))
      : el("p", { class: "empty", text: "Nothing matched. Try an rsID such as rs80357914, an HGVS name, or a gene such as BRCA1[gene]." }));
}

const SECTION_TITLES = {
  boxed_warning: "Boxed warning", indications: "Indications and usage", dosage: "Dosage and administration",
  contraindications: "Contraindications", warnings_and_precautions: "Warnings and precautions",
  adverse_reactions: "Adverse reactions", drug_interactions: "Drug interactions",
};

function renderLabel(out) {
  const rec = out.records[0];
  if (!rec) {
    show(el("h2", { text: "No FDA label found" }),
      el("p", { class: "empty", text: "openFDA has no label under that name. Check the spelling, or try the generic name instead of the brand name." }));
    return;
  }
  const name = rec.generic_name[0] || rec.brand_name[0] || "Drug";
  show(
    el("h2", { text: `${name} label` }),
    el("p", { class: "result-meta", text: `${rec.brand_name.slice(0, 3).join(", ")}${rec.manufacturer[0] ? `, ${rec.manufacturer[0]}` : ""}. Effective ${formatDate(rec.effective_date)}. ` },
      rec.dailymed_url ? link(rec.dailymed_url, "Read the full label on DailyMed") : null),
    el("p", { class: "note", text: "This is the manufacturer's FDA-approved text, quoted in part. It is not advice for any one person; a pharmacist or prescriber can say how it applies." }),
    el("article", { class: "record" },
      Object.entries(rec.sections).map(([key, text]) =>
        el("section", { class: `label-section${key === "boxed_warning" ? " boxed" : ""}` },
          el("h4", { text: SECTION_TITLES[key] || key }), el("p", { text }))),
      Object.keys(rec.sections).length ? null : el("p", { class: "empty", text: "The label has none of the requested sections." })));
}

// Turn PMID / ClinVar mentions in rendered prose into checked or flagged chips.
function markCitations(root, verification) {
  const good = new Set(verification.cited.map((s) => `${s.kind}:${s.id}`));
  const pattern = /PMID:?\s*(\d{4,9})|\b([VR]CV\d{9})(?:\.\d+)?/gi;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) if (!walker.currentNode.parentElement.closest("a, code")) nodes.push(walker.currentNode);
  for (const node of nodes) {
    const text = node.nodeValue;
    let last = 0, changed = false;
    const frag = document.createDocumentFragment();
    for (const m of text.matchAll(pattern)) {
      const kind = m[1] ? "pmid" : "clinvar";
      const id = m[1] || m[2].toUpperCase();
      const ok = good.has(`${kind}:${id}`);
      frag.append(text.slice(last, m.index));
      const chip = link(SOURCE_URL[kind](id), sourceLabel(kind, id), ok ? "cite" : "cite unverified");
      chip.title = ok ? "Retrieved in this run" : "Not returned by any lookup in this run";
      frag.append(chip);
      last = m.index + m[0].length;
      changed = true;
    }
    if (changed) { frag.append(text.slice(last)); node.replaceWith(frag); }
  }
  for (const s of verification.cited) {
    ledgerList.querySelector(`[data-key="${s.kind}:${s.id}"]`)?.classList.add("cited");
  }
}

function renderAnswer(q, answer) {
  if (answer.screened) {
    show(el("div", { class: "answer" },
      el("div", { class: "prose plain" }, ...answer.text.split("\n\n").map((p) => el("p", { text: p })))));
    return;
  }
  const check = answer.verification;
  const prose = el("div", { class: "prose" });
  prose.innerHTML = window.DOMPurify.sanitize(window.marked.parse(answer.text || "_The model returned no text._"));
  markCitations(prose, check);

  let verdict;
  if (check.unverified.length || check.retracted.length) {
    const parts = [];
    if (check.unverified.length) parts.push(`${check.unverified.length} citation${check.unverified.length === 1 ? "" : "s"} could not be matched to a retrieved record (marked ?)`);
    if (check.retracted.length) parts.push(`${check.retracted.length} cited paper${check.retracted.length === 1 ? " is" : "s are"} retracted`);
    verdict = el("p", { class: "verdict bad", text: `${parts.join(", and ")}. Treat the claims that rely on them as unsupported.` });
  } else if (check.cited.length) {
    verdict = el("p", { class: "verdict", text: `All ${check.cited.length} cited records were retrieved in this run. Read them before relying on a claim.` });
  } else {
    verdict = el("p", { class: "verdict bad", text: "This answer cites no retrieved records, so nothing in it has been checked." });
  }

  const download = el("button", { type: "button", text: "Download report" });
  download.addEventListener("click", () => {
    const blob = new Blob([toMarkdown(q, answer)], { type: "text/markdown" });
    const a = el("a", { href: URL.createObjectURL(blob), download: "medbio_report.md" });
    a.click();
    URL.revokeObjectURL(a.href);
  });

  show(el("div", { class: "answer" },
    verdict,
    answer.stoppedEarly ? el("p", { class: "verdict bad", text: "The search budget ran out before the assistant finished. This answer may be incomplete." }) : null,
    prose,
    el("div", { class: "answer-tools" }, download),
    el("ol", { class: "steps" }, answer.steps.map((s) =>
      el("li", {}, el("code", { text: `${s.name} ${JSON.stringify(s.args)}` }), ` ${s.summary}`))),
    el("p", { class: "disclaimer", text: "MedBio is a research and education tool. It is not a medical device, does not give medical advice, and can be wrong. Decisions about a person's care belong with a qualified clinician." })));
}

// ---- Submit ----------------------------------------------------------------------

function pubmedQuery(text) {
  let query = text;
  if ($("study-type").value) query = `(${query}) AND ${$("study-type").value}`;
  if ($("years").value) {
    const now = new Date().getFullYear();
    query = `(${query}) AND ${now - Number($("years").value)}:${now}[dp]`;
  }
  return query;
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const text = question.value.trim();
  const mode = currentMode();
  if (!text) { setStatus("Type something to look up first.", true); question.focus(); return; }
  if (mode === "ai" && !$("api-key").value.trim()) {
    setStatus("Paste your Anthropic API key to get a written answer. The other three tabs need no key.", true);
    $("api-key").focus();
    return;
  }
  go.disabled = true;
  setStatus(MODES[mode].busy);
  resetLedger();
  results.replaceChildren();
  try {
    const ledger = new Ledger();
    if (mode === "ai") {
      const answer = await ask(text, {
        apiKey: $("api-key").value.trim(), model: $("model").value.trim() || "claude-sonnet-5-5",
        onStep: (step, running) => { setStatus(`${step.name.replace(/_/g, " ")}: ${step.summary}`); showLedger(running); },
      });
      showLedger(answer.ledger);
      renderAnswer(text, answer);
      setStatus(answer.screened ? "" : `Done after ${answer.steps.length} lookup${answer.steps.length === 1 ? "" : "s"}.`);
    } else {
      const urgent = screen(text);
      if (urgent) { renderAnswer(text, { screened: true, text: urgent }); setStatus(""); return; }
      let out;
      if (mode === "papers") {
        out = await searchPubmed({ query: pubmedQuery(text), max_results: 12, sort: $("sort").value });
        renderPapers(out, text);
      } else if (mode === "variant") {
        out = await searchClinvar({ query: text, max_results: 8 });
        renderVariants(out);
      } else {
        out = await getDrugLabel({ drug_name: text, sections: Object.keys(SECTION_TITLES) });
        renderLabel(out);
      }
      ledger.record(out);
      showLedger(ledger);
      setStatus("");
    }
    results.scrollIntoView({ block: "start", behavior: "smooth" });
  } catch (err) {
    const offline = err instanceof TypeError;
    setStatus(offline
      ? "The request could not be sent. Check your connection (or an ad blocker) and try again."
      : err.message, true);
  } finally {
    go.disabled = false;
  }
});

applyMode();

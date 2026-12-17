# MedBio Research Assistant

An AI research assistant for medicine and biology. You ask a question in plain
English; it looks the answer up in authoritative public databases, writes a
synthesis, and **checks every citation against the records it actually
retrieved** before showing you the report.

> **For research and education only.** MedBio is not a medical device. It has
> not been clinically validated and must not be used to diagnose, triage or
> choose treatment for a person. See [Scope and safety](#scope-and-safety).

## Try it in your browser

**https://sahiljangra12.github.io/medbio-ai/**

The static website in `docs/` provides direct PubMed, ClinVar and openFDA
lookups without an account. The Cited AI answer tab defaults to a shared
Netlify Function at https://medbio-sahil-lab.netlify.app/api/review.
OpenAI receives the question and up to six eligible PubMed abstracts for a
new search or 1–10 selected abstracts for a collection. The browser excludes
personal notes and prior queries. Never submit sensitive information.

The backend is managed separately in the medbio-sahil-lab Netlify project.
Netlify AI Gateway bills the site team's credits. The requested quotas are
25 shared attempts per UTC day and three per minute per IP. The server
must enforce these limits. The browser never retries on a paid personal
key. Local development should use the mocked tests since the production
function accepts the GitHub Pages origin only.

Visitors may explicitly select their own OpenAI or Anthropic key instead.
Keys go directly to the selected provider and the field clears on submission.
Never embed a shared key in GitHub Pages. Browser extensions or compromised
scripts could read entered credentials. Personal-key automatic searches can use
multiple billable calls. The Python package still uses Anthropic.

The website covers PubMed, ClinVar and FDA labels. The Python package below
adds ClinicalTrials.gov, ChEMBL and gnomAD, which do not accept requests made
directly from a web page.

## Review workspace

Choose **Try a sample review** to compare fictional records offline. In a PubMed search, save papers, inspect structured abstract sections side by side, take notes and export RIS or plain text. Saved papers and notes live in memory until reload. Export before leaving. An article with a PMC identifier links to its full text. The model reads abstracts only.

**Ask these papers** uses a single paid request to the selected provider with 1–10 saved PubMed abstracts, citation metadata and the question. Notes and previous search terms are excluded. This mode disables search tools and blocks samples, retracted records and missing abstracts. Automatic search remains available. Do not submit sensitive or identifying information.

The review panel pairs individual lines with recognized PMID, ClinVar and bracketed FDA label references. Literal quotation checks normalize whitespace. A string match cannot establish accuracy, context or scientific validity. A missing quote may appear outside a retrieved excerpt. FDA label names may be ambiguous. Check the original records.

Run `node --test tests/js/*.mjs` for browser modules and `python tests/browser_review.py` from the repository root with Playwright and Chromium installed for a mocked browser walkthrough. Set CHROME for a custom browser path. These checks do not validate live API connections or clinical outcomes.

## What it can look up

| Tool | Source | Gives you |
|---|---|---|
| `search_pubmed` | PubMed (NCBI E-utilities) | papers with abstracts, publication type, retraction flag |
| `search_trials`, `get_trial` | ClinicalTrials.gov API v2 | trial status, phase, enrollment, outcomes, eligibility |
| `get_drug_label` | openFDA drug labels | boxed warning, indications, contraindications, interactions |
| `get_drug_mechanism` | ChEMBL | drug ID, highest phase, mechanism of action, targets |
| `search_clinvar` | ClinVar | variant classification with review status |
| `get_gnomad_frequency` | gnomAD v4 | population allele frequency |

A separate module, `medbio.singlecell`, runs a full single-cell RNA-seq
analysis (QC → clustering → cell-type labels → donor-level differential
expression).

## Install

```bash
cd medbio-ai
python -m venv .venv && source .venv/bin/activate
pip install -e ".[app,dev]"            # add ,singlecell for the single-cell module
export ANTHROPIC_API_KEY=...           # from console.anthropic.com; keep it out of code and git
export MEDBIO_EMAIL=you@example.edu    # NCBI asks API users to identify themselves
```

Optional: `NCBI_API_KEY` raises the PubMed/ClinVar rate limit; `MEDBIO_MODEL`
changes the model (default `claude-sonnet-5-5`).

## Use

```bash
# command line
medbio ask "What is the randomized-trial evidence that GLP-1 receptor agonists slow chronic kidney disease?" --out report.md

# web app
streamlit run app.py

# single-cell analysis of an .h5ad file holding raw counts
medbio singlecell data.h5ad --condition-key condition --donor-key donor --reference ctrl --treated stim
```

```python
from medbio.agent import ResearchAgent
answer = ResearchAgent().ask("Is BRCA1 c.68_69del pathogenic, and how common is it?")
print(answer.to_markdown())
print(answer.verification.unverified)   # citations the tools never returned
```

`examples/sample_report.md` shows a finished report.

## How it works

```
question
   │
   ▼
safety.screen ── possible emergency? ──► fixed urgent-help message, no model call
   │
   ▼
agent loop (Claude + tools)          each tool result → evidence ledger
   │   search → read → search again      (every PMID, NCT, ChEMBL, ClinVar ID)
   ▼
draft answer with inline citations
   │
   ▼
citation check: every cited ID must be in the ledger
   │
   ▼
report = answer + verified sources + ⚠ unverified citations + ⚠ retracted papers
         + the exact lookups that were run
```

The citation check exists because language models can produce a
plausible-looking reference that does not exist. MedBio cannot stop the model
writing one, but it will always tell you which citations it could not match.

**What the check does not do:** it confirms a cited record was retrieved, not
that the sentence next to it describes the record correctly. Read the sources
for anything you intend to rely on.

## Scope and safety

MedBio answers research questions. It is built not to:

- diagnose, or interpret one person's symptoms, lab values or genetic test;
- tell someone what drug or dose to take, stop or change (it quotes the FDA label instead);
- help with pathogens, toxins or misuse of prescription drugs.

Two layers enforce this: a keyword screen that answers likely emergencies with
urgent-help contacts instead of a literature search, and the system prompt in
`medbio/safety.py`. The keyword screen is simple on purpose and **will miss
cases**; it is a backstop, not a triage system.

Before any version of this is shown to clinicians or patients, it would need
clinical validation, a regulatory assessment (in the US, the FDA's rules for
clinical decision support software and Software as a Medical Device), privacy
compliance if it ever touches patient data (HIPAA), and review by qualified
clinicians. None of that has been done.

## Test status

`pytest` runs 39 Python tests and `node --test tests/js/*.mjs` runs
31 tests of the website's core, all with no network and no API key (HTTP and
the model are replaced by test doubles).

| Component | Unit tests | Tried against the live service (2026-12-09) |
|---|---|---|
| PubMed | ✅ | ✅ |
| ClinicalTrials.gov | ✅ | ✅ |
| ChEMBL | ✅ | ✅ |
| ClinVar | ✅ | ✅ |
| openFDA label | ✅ | ❌ not reachable from the build machine |
| gnomAD | ✅ | ❌ not reachable from the build machine |
| Agent loop + citation check | ✅ (scripted model) | ❌ needs an API key; not yet run against the real API |
| Streamlit app | — | ❌ not yet launched |
| Website: Papers, Genetic variant, Drug label | ✅ | ✅ on the published site against live PubMed, ClinVar and openFDA |
| Website: Cited AI answer | ✅ (scripted model) | ❌ checked with a stand-in for the Anthropic API only |
| Single-cell module | — | ✅ on GEO GSE96583 (see below) |

So the first things to do on your own machine are: run one `medbio ask`
end to end, call `get_drug_label("semaglutide")` and
`get_gnomad_frequency("17-43124027-ACT-A")` once each, and open the app.

### Single-cell validation

Run on GEO GSE96583 batch 2 (Kang et al. 2018, PMID 29227470; 8 donors,
control vs interferon-β): see `examples/singlecell_validation.md`.

## Known limits

- Reads abstracts, not full texts, so it cannot assess risk of bias in depth.
- PubMed relevance ranking can miss a key paper; the report lists the exact
  searches so you can see what was and was not looked for.
- Marker-based cell-type labels use a blood (PBMC) panel by default; other
  tissues need their own markers.
- No persistent storage, user accounts or patient data handling.

## Roadmap

1. Full-text reading for open-access papers (PubMed Central).
2. Second-pass claim check: a separate model call that compares each cited
   sentence with its abstract.
3. Evaluation set: 50 questions with known answers, scored for citation
   accuracy and correctness.
4. More tools: Open Targets, GWAS Catalog, Reactome, DailyMed.
5. Reference-based cell-type labeling (scANVI) for any tissue.

## Data sources and terms

PubMed and ClinVar: U.S. National Library of Medicine
([NCBI policies](https://www.ncbi.nlm.nih.gov/home/about/policies/)).
ClinicalTrials.gov: U.S. NLM. openFDA: U.S. FDA. ChEMBL: EMBL-EBI (CC BY-SA 3.0).
gnomAD: Broad Institute. Check each source's terms before commercial use.

import {askHosted} from "./gateway.js";
import { inspect, sections, ris, reviewNotes } from "./review.js";
import {
  DEFAULT_OPENAI_MODEL, searchPubmed, searchClinvar, getDrugLabel, ask, askCollection, toMarkdown, screen, Ledger,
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

const shelf = new Map();
const selected = () => [...shelf.values()];
const button = (text,fn) => {
  const b=el("button",{type:"button",text});
  b.addEventListener("click",fn);
  return b;
};
function downloadFile(name,text) {
  const url=URL.createObjectURL(new Blob([text],{type:"text/plain;charset=utf-8"}));
  el("a",{href:url,download:name}).click();
  setTimeout(()=>URL.revokeObjectURL(url),5000);
}
function updateShelf() {
  document.querySelectorAll(".open-shelf").forEach(b=>{
    b.textContent=shelf.size ? "Compare · "+shelf.size : "Collection · 0";
  });
  $("shelf-info").textContent=shelf.size ?
    selected().slice(-3).map(r=>r.title).join(" · ") :
    "Save papers across searches to compare abstracts, take notes and export citations.";
  document.querySelectorAll("[data-save]").forEach(b=>{
    const on=shelf.has(b.dataset.save);
    b.textContent=on?"Saved ✓":"Save paper";
    b.setAttribute("aria-pressed",on);
  });
}
function saveButton(rec) {
  const b=button("Save paper",()=>{
    if (shelf.has(rec.pmid)) shelf.delete(rec.pmid);
    else shelf.set(rec.pmid,rec);
    updateShelf();
  });
  b.dataset.save=rec.pmid;
  return b;
}
function setLayout(table) {
  $("compare").hidden=table;
  $("table-wrap").hidden=!table;
  $("matrix").setAttribute("aria-pressed",table);
  $("cards").setAttribute("aria-pressed",!table);
  if (!table) return;
  const fields=[
    ["Study",r=>r.title],["Source",r=>r.demo?"Sample only":r.journal+" · "+r.year+" · PMID "+r.pmid],
    ["Study type",r=>r.publication_types.join(", ")],
    ["Methods",r=>sections(r).methods.replace(/^[^:]*: */,"")],["Results",r=>sections(r).findings.replace(/^[^:]*: */,"")],
    ["Conclusion",r=>sections(r).conclusion.replace(/^[^:]*: */,"")],["My notes",r=>r.notes||"—"]
  ];
  const gridTable=el("table",{},el("caption",{text:"Excerpts from structured abstracts. Missing sections may still appear in the full text."}));
  for (const [i,[field,get]] of fields.entries()) {
    gridTable.append(el("tr",{},el("th",{scope:"row",text:field}),selected().map(r=>
      el(i?"td":"th",{scope:i?null:"col",text:(!i&&r.retracted?"RETRACTED · ":"")+(get(r)||"Not listed")}))));
  }
  $("table-wrap").replaceChildren(gridTable);
}
$("matrix").onclick=()=>setLayout(true);
$("cards").onclick=()=>setLayout(false);
function compare() {
  $("layout").hidden=!shelf.size;
  setLayout(false);
  const demo=selected().some(r=>r.demo);
  $("shelf-message").textContent=!shelf.size ? "Save a paper from search results to begin." :
    "Compare excerpts from structured abstracts. Expand a paper for the full abstract. Notes last until reload."+
    (demo?" Remove illustrative records before exporting.":"");
  $("exports").hidden=demo || !shelf.size;
  $("compare").replaceChildren(...selected().map(rec=>{
    const notes=el("textarea",{"aria-label":"Notes for "+rec.title,placeholder:"Limitations, follow-up questions…",rows:3});
    notes.value=rec.notes||"";
    notes.oninput=()=>{rec.notes=notes.value};
    const parts=sections(rec);
    const panel=el("article",{class:"record"},
      el("h3",{text:rec.title}),el("p",{class:"byline",text:[rec.journal,rec.year,...rec.publication_types].join(" · ")}),
      rec.retracted?el("p",{class:"warn",text:"Retracted"}):null,
      rec.demo?"Illustration only":link(SOURCE_URL.pmid(rec.pmid),"PMID "+rec.pmid),
      ...Object.entries(parts).filter(([,v])=>v).map(([k,v])=>el("section",{},
        el("h4",{text:{methods:"Design",findings:"Results",conclusion:"Conclusion"}[k]}),el("p",{text:v}))),
      el("details",{open:!Object.values(parts).some(Boolean)},el("summary",{text:"Full abstract"}),
        el("p",{text:rec.abstract||"Abstract unavailable"})),
      el("label",{},"Review notes",notes),
      button("Remove",()=>{shelf.delete(rec.pmid);updateShelf();compare()}));
    return panel;
  }));
}
document.querySelectorAll(".open-shelf").forEach(b=>b.onclick=()=>{compare();$("collection").showModal()});
$("ask-saved").onclick=()=>{
  $("collection").close();
  form.elements.mode.value="ai";
  applyMode();
  $("scope").value="saved";
  question.value="";
  question.placeholder="Where do these studies agree and where do they differ?";
  question.focus();
};
$("close-shelf").onclick=()=>$("collection").close();
$("ris").onclick=()=>downloadFile("MedBio.ris",ris(selected()));
$("notes").onclick=()=>downloadFile("MedBio-review.txt",reviewNotes(selected()));
const providerDefaults={openai:DEFAULT_OPENAI_MODEL,anthropic:"claude-sonnet-5-5"};
function configureProvider(){
  const provider=$("provider").value;
  const hosted=provider==="hosted";
  document.querySelectorAll("[data-personal]").forEach(node=>node.hidden=hosted);
  $("host-info").hidden=!hosted;
  $("scope").options[0].textContent=hosted?"Search PubMed":"Search databases";
  $("api-key").value="";
  if(hosted){$("model").value="";return;}
  const open=provider==="openai";
  const name=open?"OpenAI":"Anthropic";
  $("api-key").value="";
  $("api-key").placeholder=open?"sk-proj-…":"sk-ant-…";
  $("key-label").textContent="Your "+name+" API key";
  $("model").value=providerDefaults[provider];
  $("keys").href=open?"https://platform.openai.com/api-keys":"https://console.anthropic.com/";
  $("keys").textContent="Manage "+name+" keys";
}
$("provider").onchange=configureProvider;
configureProvider();
window.addEventListener("pagehide",()=>{$("api-key").value=""});
$("forget").onclick=()=>{$("api-key").value="";setStatus("Key cleared.")};

function auditView(answer) {
  const records=answer.steps.flatMap(s=>s.result?.records||[]);
  const rows=inspect(answer.text,records);
  const box=el("section",{class:"audit"},el("h3",{text:"Inspect the citations"}),
    el("p",{text:"Open a row to compare the answer with retrieved text. A matching ID or exact quote cannot establish that a claim is correct."}));
  for (const row of rows) {
    const r=row.r;
    const sourceLink=r?.pmid ? SOURCE_URL.pmid(r.pmid) : r?.clinvar_accession ?
      SOURCE_URL.clinvar(r.clinvar_accession) : r?.dailymed_url;
    const risk=!r||r.retracted||/not found|Multiple|No source/.test(row.status);
    box.append(el("details",{},el("summary",{class:risk?"bad":"",text:[row.key,row.status].filter(Boolean).join(" · ")}),
      el("blockquote",{text:row.line}),sourceLink?link(sourceLink,r.title||row.key):null,
      row.source?el("p",{class:"review-source",text:row.source}):null,
      r?.pmid?saveButton({...r,query:answer.steps.find(s=>s.result?.records?.includes(r))?.args.query||"AI search",date:new Date().toISOString()}):null));
  }
  return box;
}

// Decorative illustration, rendered once at the display resolution.
function illustrate() {
  const c=$("ribbon"), ctx=c.getContext("2d");
  const scale=Math.min(2,window.devicePixelRatio||1)*1.35;
  c.width=840*scale;c.height=520*scale;ctx.scale(scale,scale);
  let seed=97;
  const rand=()=> (seed=seed*16807%2147483647)/2147483647;
  function glow(x,y,r,rgb,a){
    const g=ctx.createRadialGradient(x,y,0,x,y,r);
    g.addColorStop(0,"rgba("+rgb+","+a+")");g.addColorStop(1,"rgba("+rgb+",0)");
    ctx.fillStyle=g;ctx.fillRect(x-r,y-r,2*r,2*r);
  }
  const green="88,246,202", blue="84,167,253";
  ctx.globalCompositeOperation="lighter";
  glow(470,248,300,green,.12);glow(717,177,255,blue,.12);
  for(let i=0;i<580;i++){
    const x=rand()*840,y=rand()*520;
    glow(x,y,rand()**6*6+1,rand()<.5?green:blue,rand()*.47);
  }
  ctx.translate(458,226);ctx.rotate(-.49);
  const dots=[];
  function point(t,p,r){
    const a=t*.013+1+p;
    const z=r*Math.sin(a);
    const d=1+z*.00086;
    return [t*d,r*Math.cos(a)*d+24*Math.sin(t*.009),z];
  }
  for(let t=-545;t<550;t+=13){
    const a=point(t,0,99),b=point(t,Math.PI,99);
    for(let j=0;j<=50;j++){
      const u=j/50;
      dots.push([a[0]*(1-u)+b[0]*u,a[1]*(1-u)+b[1]*u,a[2]*(1-u)+b[2]*u,u<.5?green:blue,1.1,.56]);
    }
  }
  for(let i=0;i<28500;i++){
    const t=rand()*1090-545,k=i%2;
    const p=Math.PI*k+(rand()+rand()-1)*.35;
    const [x,y,z]=point(t,p,100+(rand()+rand()-1)*(i%5?24:70));
    dots.push([x,y,z,k?blue:green,.32+rand()**3*1.62,.2+rand()*.66]);
  }
  dots.sort((a,b)=>a[2]-b[2]);
  for(const [x,y,z,rgb,r,a] of dots){
    const depth=Math.max(.09,.58+z*.004);
    ctx.fillStyle='rgba('+rgb+','+a*depth+')';
    ctx.beginPath();ctx.arc(x,y,r*(.75+depth*.58),0,2*Math.PI);ctx.fill();
    if(r>1.73 && z>0)glow(x,y,8,rgb,.18);
  }
}
illustrate();

const MODES = {
  papers: { label: "Topic or PubMed query", button: "Search PubMed", busy: "Searching PubMed…",
            placeholder: "Search a topic, keyword or PubMed query…" },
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

$("examples").append("Examples");
for (const example of EXAMPLES) {
  const button = el("button", { type: "button", text: ({papers:"Kidney disease",variant:"BRCA1",label:"Warfarin",ai:"GLP-1 evidence"})[example.mode] });
  button.addEventListener("click", () => {
    form.elements.mode.value = example.mode;
    applyMode();
    $("scope").value="auto";
    question.value = example.text;
    $("study-type").value = example.study || "";
    if (example.mode === "ai" && $("provider").value!=="hosted" && !$("api-key").value) { $("api-key").focus(); return; }
    question.focus();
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
  const tags = rec.publication_types.map(t=>SHORT_TYPES[t]||t);
  return el("article",{class:"record"},
    el("h3",{},rec.demo?rec.title:link(SOURCE_URL.pmid(rec.pmid),rec.title||"(no title)")),
    el("p",{class:"byline",text:rec.demo?"Fictional example · No clinical findings":
      [rec.authors.join(", "),rec.journal,rec.year,"PMID "+rec.pmid].filter(Boolean).join(" · ")}),
    el("ul",{class:"tags"},
      rec.retracted?el("li",{class:"flag",text:"Retracted"}):null,
      [...new Set(tags)].map(t=>el("li",{text:t}))),
    rec.abstract ? el("details",{},el("summary",{text:"Abstract"}),el("p",{text:rec.abstract})):
      el("p",{class:"byline",text:"No abstract in PubMed."}),
    el("div",{class:"actions"},saveButton(rec),
      /^PMC\d+$/.test(rec.pmc)?link("https://pmc.ncbi.nlm.nih.gov/articles/"+rec.pmc+"/","Full text ↗︎"):null,
      /^10\.\d+\//.test(rec.doi)?link("https://doi.org/"+rec.doi,"DOI ↗︎"):null));
}

function renderPapers(out, query, sort, ledger, fetchFn) {
  const pubmedUrl = "https://pubmed.ncbi.nlm.nih.gov/?" + new URLSearchParams({term:out.query});
  const trialsUrl = "https://clinicaltrials.gov/search?" + new URLSearchParams({term:query});
  const title=el("h2"), list=el("div"), feedback=el("p",{role:"status"});
  const seenIds=new Set();
  let offset=0;
  const more=button("Load more papers",async()=>{
    more.disabled=true;feedback.textContent="Searching PubMed…";
    try {
      const next=await searchPubmed({query:out.query,sort,offset,max_results:12},fetchFn);
      feedback.textContent="";
      append(next);
      if(!list.isConnected)return;
      ledger.record(next);
      showLedger(ledger);
    } catch(err) { feedback.textContent=err.message; }
    finally { more.disabled=false; }
  });
  function append(page) {
    offset+=page.returned;
    for(const rec of page.records) {
      if(seenIds.has(rec.pmid)) continue;
      seenIds.add(rec.pmid);
      list.append(paperCard({...rec,query:out.query,date:new Date().toISOString()}));
    }
    title.textContent=out.total_matches ? seenIds.size+" of "+out.total_matches.toLocaleString()+" papers":"No papers found";
    more.hidden=!page.returned || offset>=Math.min(9999,out.total_matches);
    if(page.returned>page.records.length)feedback.textContent="Some records could not be loaded. Check the PubMed search for the full list.";
    updateShelf();
  }
  show(title,el("p",{class:"result-meta"},link(pubmedUrl,"Open search on PubMed"),link(trialsUrl,"Find registered trials")),
    el("details",{class:"notice"},el("summary",{text:"Search details"}),el("p",{text:out.query}),
       el("p",{text:"PubMed translation — "+(out.query_as_run||"Unavailable")})),
    out.total_matches?null:el("p",{text:"Try fewer words or remove a filter."}),list,feedback,more);
  append(out);
}

$("demo").onclick=()=>{
  resetLedger();
  const samples=[
    ["Reviewing sleep diaries in student surveys","Observational Study","An anonymous survey asked students to record sleep duration.","The authors reported how many diary entries were complete."],
    ["Measuring sleep with wearable devices","Review","Reviewers compared reporting methods in published studies.","The review described differences in how studies recorded missing nights."]
  ].map(([title,type,m,f],i)=>({title,publication_types:[type],pmid:"demo"+i,demo:true,
    journal:"Illustrative record",year:"Sample",abstract:"METHODS: "+m+"\nRESULTS: "+f}));
  show(el("h2",{text:"Sample review"}),el("p",{class:"notice",text:"These two fictional records are for practice. Save both and open your collection to compare them."}),
    button("Compare both samples",()=>{
      for(const r of samples) if(!shelf.has(r.pmid))shelf.set(r.pmid,r);
      updateShelf();compare();setLayout(true);$("collection").showModal();
    }),samples.map(paperCard));
  updateShelf();setStatus("");results.scrollIntoView({block:"start"});
};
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
    el("p", { class: "note", text: "This excerpt comes from one openFDA label. Check the full label and manufacturer. It is not advice for any one person; a pharmacist or prescriber can say how it applies." }),
    el("article", { class: "record" },
      Object.entries(rec.sections).map(([key, text]) =>
        el("section", { class: `label-section${key === "boxed_warning" ? " boxed" : ""}` },
          el("h4", { text: SECTION_TITLES[key] || key }), el("p", { text }))),
      Object.keys(rec.sections).length ? null : el("p", { class: "empty", text: "The label has none of the requested sections." })));
}

// Turn PMID / ClinVar mentions in rendered prose into checked or flagged chips.
function markCitations(root, verification) {
  const good = new Set(verification.cited.map((s) => `${s.kind}:${s.id}`));
  const pattern = /\bPMID:?\s*(\d{1,9})\b|\b([VR]CV\d{9})(?:\.\d+)?/gi;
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
      const retracted=verification.retracted.some(r=>r.kind===kind && r.id===id);
      const ok = !retracted && good.has(`${kind}:${id}`);
      frag.append(text.slice(last, m.index));
      const chip = link(SOURCE_URL[kind](id), sourceLabel(kind, id), ok ? "cite" : "cite unverified");
      if(retracted)chip.textContent+=" RETRACTED";
      chip.title = retracted ? "Retracted paper" : ok ? "Retrieved in this run" : "Not returned by any lookup in this run";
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
  for (const line of (answer.text || "The model returned no text.").split(/\n+/)) {
    prose.append(el(/^#+ /.test(line)?"h3":"p",{text:line.replace(/^#+ /,"").replace(/\*\*/g,"")}));
  }
  markCitations(prose, check);

  let verdict;
  if (check.unverified.length || check.retracted.length) {
    const parts = [];
    if (check.unverified.length) parts.push(`${check.unverified.length} citation${check.unverified.length === 1 ? "" : "s"} could not be matched to a retrieved record (marked ?)`);
    if (check.retracted.length) parts.push(`${check.retracted.length} cited paper${check.retracted.length === 1 ? " is" : "s are"} retracted`);
    verdict = el("p", { class: "verdict bad", text: `${parts.join(", and ")}. Treat the claims that rely on them as unsupported.` });
  } else if (check.cited.length) {
    verdict = el("p", { class: "verdict", text: `${check.cited.length} PMID or ClinVar identifiers matched. Check the passages below before relying on a claim.` });
  } else {
    verdict = el("p", { class: "verdict bad", text: "No matched PMID or ClinVar citation. Review any FDA labels separately." });
  }

  const download = el("button", { type: "button", text: "Download report" });
  download.addEventListener("click", () => {
    const blob = new Blob([toMarkdown(q, answer)+"\n\n## Citation review\n"+inspect(answer.text,answer.steps.flatMap(s=>s.result?.records||[])).map(r=>"- "+(r.key||"Paragraph")+" — "+r.status).join("\n")], { type: "text/markdown" });
    const a = el("a", { href: URL.createObjectURL(blob), download: "medbio_report.md" });
    a.click();
    URL.revokeObjectURL(a.href);
  });

  show(el("div", { class: "answer" },
    verdict,
    answer.stoppedEarly ? el("p", { class: "verdict bad", text: "The assistant reached a search or output limit. This answer may be incomplete." }) : null,
    prose, auditView(answer),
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
  if(go.disabled)return;
  const text = question.value.trim();
  const mode = currentMode();
  if (!text) { setStatus("Type something to look up first.", true); question.focus(); return; }
  if (mode === "ai" && $("provider").value!=="hosted" && !$("api-key").value.trim()) {
    setStatus("Enter your selected provider’s API key to get a written answer. The other three tabs need no key.", true);
    $("api-key").focus();
    return;
  }
  const controller = new AbortController();
  $("stop").onclick=()=>controller.abort();
  $("stop").hidden=false;
  const fetchFn=(url,opts={})=>fetch(url,{...opts,signal:AbortSignal.any([controller.signal,AbortSignal.timeout(90000)])});
  const inputs=[...form.querySelectorAll("input,textarea,select"),...$("examples").querySelectorAll("button"),$("demo"),go];
  inputs.forEach(b=>b.disabled=true);
  setStatus(MODES[mode].busy);
  resetLedger();
  results.replaceChildren();
  try {
    const ledger = new Ledger();
    if (mode === "ai") {
      const provider=$("provider").value;
      const settings = {
        provider,
        fetchFn, apiKey: $("api-key").value.trim(), model: $("model").value.trim() || providerDefaults[provider],
        onStep: (step, running) => { setStatus(`${step.name.replace(/_/g, " ")}: ${step.summary}`); showLedger(running); },
      };
      $("api-key").value="";
      const fromShelf=$("scope").value==="saved";
      const answer=provider==="hosted" ? await askHosted(text,fromShelf?selected():null,settings) : fromShelf ? await askCollection(text,selected(),settings) : await ask(text,settings);
      showLedger(answer.ledger);
      renderAnswer(text, answer); updateShelf();
      setStatus(answer.screened ? "" : fromShelf ? "Reviewed your saved abstracts only." : provider==="hosted" ? "Reviewed PubMed abstracts with OpenAI." : `Done after ${answer.steps.length} lookup${answer.steps.length === 1 ? "" : "s"}.`);
    } else {
      const urgent = screen(text);
      if (urgent) { renderAnswer(text, { screened: true, text: urgent }); setStatus(""); return; }
      let out;
      if (mode === "papers") {
        out = await searchPubmed({ query: pubmedQuery(text), max_results: 12, sort: $("sort").value },fetchFn);
        renderPapers(out, text, $("sort").value, ledger,fetchFn);
      } else if (mode === "variant") {
        out = await searchClinvar({ query: text, max_results: 8 }, fetchFn);
        renderVariants(out);
      } else {
        out = await getDrugLabel({ drug_name: text, sections: Object.keys(SECTION_TITLES) }, fetchFn);
        renderLabel(out);
      }
      ledger.record(out);
      showLedger(ledger);
      setStatus("");
    }
    results.scrollIntoView({ block: "start", behavior: "smooth" });
  } catch (err) {
    if(controller.signal.aborted){setStatus("Stopped.");return;}
    const offline = err instanceof TypeError;
    setStatus(offline
      ? "The request could not be sent. Check your connection (or an ad blocker) and try again."
      : err.message, true);
  } finally {
    inputs.forEach(b=>b.disabled=false);
    $("stop").hidden=true;
  }
});

applyMode();

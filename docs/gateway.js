import {Ledger, screen, searchPubmed, verify} from "./medbio.js";

const endpoint = "https://medbio-sahil-lab.netlify.app/api/review";
const maxBytes = 40000;
const size = data => new TextEncoder().encode(JSON.stringify(data)).length;

export function literatureQuery(question) {
  // Preserve explicit PubMed syntax. For natural questions, remove only framing words.
  const q = question.trim();
  if (/["[\]()]/.test(q) || /\b(?:AND|OR|NOT)\b/.test(q)) return q;
  const stripped = q.replace(/\b(what|when|where|which|why|how|does|did|do|is|are|can|could|would|should|the|a|an|there|of|to|about|in|on|for|with|that|evidence|show|suggest|randomized-trial|say|research)\b/gi," ")
    .replace(/[?,:;]+/g," ").replace(/\s+/g," ").trim();
  return stripped || q;
}

export async function askHosted(question,papers,{fetchFn=fetch,onStep=()=>{}}={}) {
  const ledger=new Ledger(), steps=[];
  const urgent=screen(question);
  if(urgent) return {screened:true,text:urgent,ledger,steps,verification:null};
  if(!question.trim() || question.length>1000) throw new Error("Enter a question up to 1,000 characters.");
  const saved=Array.isArray(papers);
  const query=saved ? null : literatureQuery(question);
  if(saved && (!papers.length || papers.length>10)) throw new Error("Choose 1 to 10 saved papers.");
  if(!saved) {
    onStep({name:"PubMed",summary:"Searching for abstracts…"},ledger);
    const found=await searchPubmed({query,max_results:12},fetchFn);
    papers=found.records;
  }
  const records=[];
  const seen=new Set();
  for(const row of papers) {
    const {pmid,title,abstract,year,journal,publication_types}=row;
    if(row.demo||row.retracted||!abstract?.trim()||!/^\d{1,9}$/.test(pmid)||
        publication_types?.includes("Retracted Publication")) {
      if(saved) throw new Error("Remove samples, retracted papers and papers missing abstracts.");
      continue;
    }
    if(seen.has(pmid))continue;
    const rec={pmid,title:title||"",abstract,year:year||"",journal:journal||"",publication_types:publication_types||[]};
    if(size({question,records:[...records,rec]})>maxBytes) {
      if(saved) throw new Error("The selected abstracts are too long. Choose fewer papers.");
      continue;
    }
    seen.add(pmid);
    records.push(rec);
    if(!saved && records.length===6)break;
  }
  if(!records.length) throw new Error("No eligible PubMed abstracts found. Try specific keywords or save papers first.");
  const result={source:"PubMed",records};
  ledger.record(result);
  const step={name:saved?"selected_abstracts":"search_pubmed",
    args:{...(saved?{}:{query}),pmids:records.map(r=>r.pmid)},ok:true,result,
    summary:records.length+" abstract"+(records.length===1?"":"s")+" sent for review"};
  steps.push(step);
  onStep(step,ledger);
  const response=await fetchFn(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},
    credentials:"omit",referrerPolicy:"no-referrer",redirect:"error",body:JSON.stringify({question,records})});
  if(!response.ok) {
    const reason={
      400:"Check the question and selected abstracts.",
      413:"The submission is too large. Try fewer papers.",
      429:"Shared AI limit reached. Retry later or use your own key. Paper search still works."
    };
    throw new Error(reason[response.status]||"Shared AI is unavailable. Try later, search papers or select a personal key.");
  }
  const answer=await response.json();
  if(typeof answer.text!=="string" || !answer.text.trim()) throw new Error("No answer returned. Please retry later.");
  const text=answer.text.trim();
  return {text,ledger,steps,screened:false,stoppedEarly:!!answer.stoppedEarly,verification:verify(text,ledger)};
}

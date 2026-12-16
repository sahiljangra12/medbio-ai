// Local evidence review. Never turn a matching identifier into an assessment of truth.
export function sections(record) {
  const parts = record.abstract?.split("\n") || [];
  const find = pattern => parts.filter(s => pattern.test(s)).join("\n");
  return {
    methods: find(/^(?:methods?|design|materials and methods|study design|participants|setting|interventions?|patients and methods)\s*:/i),
    findings: find(/^(?:results?|main results|findings|outcomes?)\s*:/i),
    conclusion: find(/^(?:conclusions?|interpretation|authors['’] conclusions|conclusions and relevance)\s*:/i),
  };
}

const plain = text => String(text||"").replace(/\s+/g, " ").trim();
export function ris(records) {
  return records.map(r => [
    "TY  - JOUR", "TI  - "+plain(r.title),
    ...(r.authorNames || r.authors).filter(a => a !== "et al.").map(a => "AU  - "+plain(a)),
    r.journal && "JO  - "+plain(r.journal), r.year && "PY  - "+plain(r.year),
    r.doi && "DO  - "+plain(r.doi), "AN  - "+r.pmid,
    "UR  - https://pubmed.ncbi.nlm.nih.gov/"+r.pmid+"/",
    r.retracted && "N1  - RETRACTED", "ER  - "
  ].filter(Boolean).join("\r\n")).join("\r\n\r\n")+"\r\n";
}

export function reviewNotes(records) {
  return records.map(r => [
    r.title, [r.journal,r.year,"PMID "+r.pmid].join(" · "),
    "https://pubmed.ncbi.nlm.nih.gov/"+r.pmid+"/",
    r.retracted ? "WARNING — RETRACTED" : "",
    "Search query — "+r.query, "Retrieved — "+r.date,
    "Study types — "+r.publication_types.join(", "),
    "Abstract\n"+(r.abstract || "Unavailable"),
    "My notes\n"+(r.notes || "—")
  ].filter(Boolean).join("\n")).join("\n\n--------------------\n\n");
}

// One row per paragraph and reference. A quote hit is literal after whitespace normalization.
export function inspect(text, records) {
  const rows=[];
  for (const line of text.split(/\n+/)) {
    if (!line.trim() || /^#/.test(line)) continue;
    const references=[...line.matchAll(/\bPMID:?\s*(\d{1,9})\b|\b([VR]CV\d{9})(?:\.\d+)?\b|\[FDA label:\s*([^\]]+)\]/gi)];
    if (!references.length) {
      if (line.trim().length>35) rows.push({line,status:"No recognized inline citation"});
      continue;
    }
    const seen=new Set();
    for (const [,pmid,accession,label] of references) {
      const key=pmid ? 'PMID '+pmid : accession?.toUpperCase() || 'FDA label '+label.trim();
      if (seen.has(key)) continue;
      seen.add(key);
      const matches=records.filter(r => pmid ? r.pmid===pmid : accession ?
        r.clinvar_accession?.toUpperCase()===accession.toUpperCase() :
        [...(r.generic_name||[]),...(r.brand_name||[])].some(n=>n.toLowerCase()===label.trim().toLowerCase()));
      const r=matches.find(m=>m.retracted) || matches[0];
      const source=r?.pmid ? r.abstract : r?.clinvar_accession ?
        [r.title,r.classification,r.review_status,...(r.conditions||[])].filter(Boolean).join(" · ") :
        Object.entries(r?.sections || {}).map(([k,v])=>k+" — "+v).join("\n");
      const quotes=[...line.matchAll(/["“]([^"”]{8,})["”]/g)].map(m=>m[1]);
      let status;
      if (!r) status="Source missing";
      else if (r.retracted) status="Retracted paper";
      else if (label && new Set(matches.map(m=>m.label_set_id)).size>1) status="Multiple labels match this name";
      else if (!source) status="No source passage available";
      else if (!quotes.length) status="Read source to assess claim";
      else status=quotes.every(q=>plain(source).includes(plain(q))) ?
        "Quotation found in source" : "Quotation not found in this source";
      rows.push({line,key,r,source,status});
    }
  }
  return rows;
}

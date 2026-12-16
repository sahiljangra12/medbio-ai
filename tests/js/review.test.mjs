import test from "node:test";
import assert from "node:assert/strict";
import {inspect,sections,ris,reviewNotes} from "../../docs/review.js";
import {verify,Ledger,parsePubmedXml,searchPubmed} from "../../docs/medbio.js";

const r={pmid:"12345",title:"A survey",authors:["Chen A"],journal:"Test Journal",year:"2026",
  abstract:"METHODS: An anonymous survey.\nRESULTS: Several records were incomplete.",publication_types:["Review"]};

test("uncited text cannot pass identifier check",()=>{
  assert.equal(verify("No citations",new Ledger()).ok,false);
  assert.match(inspect("A substantive paragraph without a reference.",[])[0].status,/No recognized/);
});
test("quoted passage and altered passage are distinguished",()=>{
  assert.equal(inspect('“An anonymous survey.” [PMID:12345]',[r])[0].status,"Quotation found in source");
  assert.match(inspect('"A different survey." PMID:12345',[r])[0].status,/not found/);
});
test("multiple IDs and repeated references",()=>{
  const rows=inspect("PMID:12345 and PMID 45678 (PMID:12345)",[r]);
  assert.deepEqual(rows.map(o=>o.status),["Read source to assess claim","Source missing"]);
});
test("retraction overrides quotation",()=>{
  assert.equal(inspect('“An anonymous survey.” PMID 12345',[{...r,retracted:true}])[0].status,"Retracted paper");
});
test("FDA names are checked against records and ambiguity is visible",()=>{
  const a={generic_name:["example"],label_set_id:"a",sections:{warnings:"example text"}};
  assert.match(inspect("[FDA label: EXAMPLE]",[a,{...a,label_set_id:"b"}])[0].status,/Multiple/);
  assert.equal(inspect("[FDA label: unknown]",[a])[0].status,"Source missing");
});
test("ClinVar shows review status from fetched record",()=>{
  assert.match(inspect("[VCV000012345.1]",[{clinvar_accession:"VCV000012345",review_status:"example status"}])[0].source,/example status/);
});
test("do not infer missing structured sections",()=>{
  assert.equal(sections(r).findings,"RESULTS: Several records were incomplete.");
  assert.equal(sections(r).conclusion,"");
});
test("export records preserve retraction warnings and notes",()=>{
  assert.match(ris([{...r,retracted:true}]),/N1  - RETRACTED/);
  assert.match(reviewNotes([{...r,notes:"Read again"}]),/Read again/);
  assert.doesNotMatch(ris([{...r,title:"title\nER  - injected"}]),/\nER  - injected/);
});
test("never use a reference list DOI as the article DOI",()=>{
  const xml='<PubmedArticle><MedlineCitation><PMID>12345</PMID><Article></Article><CommentsCorrections RefType="RetractionIn"/></MedlineCitation><PubmedData><ReferenceList><ArticleIdList><ArticleId IdType="doi">10.1/mistake</ArticleId></ArticleIdList></ReferenceList></PubmedData></PubmedArticle>';
  const [paper]=parsePubmedXml(xml);
  assert.equal(paper.doi,"");
  assert.ok(paper.retracted);
});
test("search requests the next page",async()=>{
  const out=await searchPubmed({query:"test",offset:12},async url=>{
    assert.equal(new URL(url).searchParams.get("retstart"),"12");
    return {ok:true,json:async()=>({esearchresult:{count:"12",idlist:[]}})};
  });
  assert.equal(out.returned,0);
});

import {askCollection} from "../../docs/medbio.js";
test("collection makes one bounded call without notes, history or external tools",async()=>{
  let calls=0;
  const answer=await askCollection("Compare study designs",[{...r,notes:"never transmit",query:"old search"}],{
    apiKey:"dummy",model:"dummy",fetchFn:async (url,opts)=>{
      calls++;
      assert.equal(url,"https://api.anthropic.com/v1/messages");
      assert.doesNotMatch(opts.body,/never transmit|old search/);
      assert.equal(JSON.parse(opts.body).tools,undefined);
      return {ok:true,json:async()=>({stop_reason:"end_turn",content:[{type:"text",text:"PMID 12345 and PMID 88888"}]})};
    }});
  assert.equal(calls,1);
  assert.equal(answer.verification.unverified[0].id,"88888");
  assert.equal(answer.verification.cited[0].id,"12345");
});
test("collection rejects ineligible sources before calling the model",async()=>{
  for(const papers of [[],[{...r,retracted:true}],[{...r,abstract:""}],[{...r,demo:true}],Array(11).fill(r)]){
    await assert.rejects(askCollection("compare",papers,{fetchFn:()=>assert.fail()}),/Remove samples|Choose 1/);
  }
});

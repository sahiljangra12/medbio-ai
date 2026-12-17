import test from "node:test";
import assert from "node:assert/strict";
import {askHosted,literatureQuery} from "../../docs/gateway.js";
const paper={pmid:"12345678",title:"Methods survey",abstract:"Methods evaluation.",journal:"Example",year:"2020",publication_types:["Review"],notes:"private",query:"private"};
const reply=(text)=>({ok:true,json:async()=>({text,model:"example"})});
test("hosted selection sends no secret, personal notes or search history",async()=>{
  let calls=0;
  const result=await askHosted("Study design?",[paper],{apiKey:"secret",fetchFn:async (url,opts)=>{
    calls++;
    assert.equal(url,"https://medbio-sahil-lab.netlify.app/api/review");
    assert.equal(opts.credentials,"omit");
    assert.doesNotMatch(JSON.stringify(opts),/private|secret|Authorization/i);
    return reply("Study design [PMID:12345678]. Also [PMID:23456789]");
  }});
  assert.equal(calls,1);
  assert.equal(result.verification.cited.length,1);
  assert.equal(result.verification.unverified[0].id,"23456789");
});
test("block unsuitable, oversized or empty records before using shared credits",async()=>{
  let n=0;
  for(const batch of [[],[{...paper,demo:true}],[{...paper,retracted:true}],[{...paper,abstract:""}],
    [{...paper,abstract:"a".repeat(40500)}],Array(11).fill(paper)]){
    await assert.rejects(askHosted("survey",batch,{fetchFn:()=>n++}));
  }
  assert.equal(n,0);
});
test("quota exhausted fails without paid personal key fallback",async()=>{
  let n=0;
  await assert.rejects(askHosted("review",[paper],{fetchFn:async()=>{n++;return {ok:false,status:429}}}),/limit reached/);
  assert.equal(n,1);
});
test("preserve PubMed operators and phrases",()=>{
  for(const query of ['"sleep quality" AND review[pt]','sleep OR insomnia','sleep[tiab]'])assert.equal(literatureQuery(query),query);
  assert.equal(literatureQuery("What does the research say about sleep duration?"),"sleep duration");
});
test("screen emergency before network",async()=>{
 const r=await askHosted("I have chest pain right now",null,{fetchFn:()=>assert.fail()});
 assert.equal(r.screened,true);
});

import test from "node:test";
import assert from "node:assert/strict";
import {ask,askCollection,callOpenAI,callClaude} from "../../docs/medbio.js";
const paper={pmid:"12345",title:"Test",abstract:"Example text",notes:"private memo",query:"private history"};
const response=(message,finish_reason="stop")=>({ok:true,json:async()=>({choices:[{message,finish_reason}]})});
test("OpenAI tool calls round-trip without leaking the key to PubMed",async()=>{
 let n=0;
 const answer=await ask("Example question",{provider:"openai",apiKey:"dummy-secret",tools:{search_pubmed:async args=>{
   assert.deepEqual(args,{query:"test"});return {records:[paper]};
 }},fetchFn:async(url,req)=>{
   assert.equal(url,"https://api.openai.com/v1/chat/completions");
   assert.equal(req.headers.Authorization,"Bearer dummy-secret");
   assert.ok(!req.body.includes("dummy-secret"));
   const body=JSON.parse(req.body);
   assert.equal(body.store,false);
   assert.equal(body.tools.length,3);
   if(!n++)return response({tool_calls:[{type:"function",id:"abc",function:{name:"search_pubmed",arguments:'{"query":"test"}'}}]},"tool_calls");
   assert.equal(body.messages.at(-1).tool_call_id,"abc");
   assert.equal(body.messages.at(-2).tool_calls[0].id,"abc");
   return response({content:"PMID:12345 and PMID:54321"});
 }});
 assert.equal(answer.verification.cited[0].id,"12345");
 assert.equal(answer.verification.unverified[0].id,"54321");
});
test("OpenAI collection excludes notes and tools",async()=>{
 const result=await askCollection("example",[paper],{provider:"openai",apiKey:"test",fetchFn:async(_,req)=>{
   assert.equal(JSON.parse(req.body).tools,undefined);
   assert.doesNotMatch(req.body,/private memo|private history/);
   return response({content:"PMID:12345"});
 }});
 assert.equal(result.verification.ok,true);
});
test("provider mismatches fail locally",async()=>{
 const fail=()=>assert.fail("network call");
 await assert.rejects(callClaude({apiKey:"sk-proj-test"},fail),/OpenAI/);
 await assert.rejects(callOpenAI({apiKey:"sk-ant-test"},fail),/OpenAI/);
});
test("provider errors never echo a raw key",async()=>{
 await assert.rejects(callOpenAI({apiKey:"dummy-secret",messages:[]},async()=>({ok:false,status:401,json:async()=>({error:{message:"dummy-secret"}})})),e=>e.message.includes("401")&&!e.message.includes("dummy-secret"));
});

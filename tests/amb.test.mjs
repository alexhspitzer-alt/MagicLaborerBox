import test from "node:test";
import assert from "node:assert/strict";
import {runAMB} from "../src/amb/run.mjs";

const options = {model:"worker-model",jobId:"comparison",temperature:0,budget:800,
  question:"What was Germany's population in 2023?", report(){},
  generate:async()=>({text:"German population estimates by year",finish:"length"})};
const specialist = async data => data.action === "score" ? data.texts.map((_,i)=>-i)
  : {ranking:[{source_id:"worldbank"}],run_id:crypto.randomUUID(),trace_id:crypto.randomUUID()};

test("a capped plan still produces a bounded lookup and an unverified excerpt",async()=>{
  const queries=[];
  const out=await runAMB(options,specialist,async(tool,q)=>{
    queries.push(q);
    return [{title:"Test",url:"https://example.org/"+tool.id,excerpt:"Unrelated text"}];
  });
  const x=JSON.parse(out.json);
  assert.equal(queries[0],"DEU|SP.POP.TOTL|2023");
  assert.equal(x.meta.model,options.model);
  assert.equal(x.meta.generations[0].finish,"length");
  assert.equal(x.result.status,"review");
  assert.equal(x.answer,null);
  assert.equal(x.top_excerpt,"Unrelated text");
  assert.equal(out.finish,"evidence_unconfirmed");
});
test("empty retrieval and runtime errors retain separate JSON outcomes",async()=>{
  const empty=await runAMB(options,specialist,async()=>[]);
  assert.equal(empty.finish,"no_evidence");
  assert.equal(JSON.parse(empty.json).attempts.length,2);
  const failed=await runAMB(options,async()=>{throw new Error("No model")});
  assert.equal(failed.finish,"amb_error");
  assert.match(JSON.parse(failed.json).error,/No model/);
});

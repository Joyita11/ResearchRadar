// Exercise response parsing and citation filtering without downloading model weights.
const assert=require("node:assert/strict");
const fs=require("node:fs");
const vm=require("node:vm");
const context=vm.createContext({Set,JSON,Date});
vm.runInContext(fs.readFileSync("app/product/ai-synthesis.js","utf8"),context);
const outputs=[
  "P1 | Both studies use YOLO for traffic video.",
  "SUMMARY | D1 | The supplied research evaluates traffic clearance prediction.\n"+
  "NOVELTY | D1,P999 | The source set is too limited to establish originality.\n"+
  "GAPS | D1 | Weather robustness is not evaluated in the supplied passage.\n"+
  "FUTURE_SCOPE | D1 | Evaluate the method under varied weather conditions."
];
let calls=0;
context.engine={chat:{completions:{create:async()=>({choices:[{message:{content:outputs[calls++]}}]})}}};
context.report={profile:{title:"Traffic study",question:"Predict clearance",methods:["YOLO"],
  objectives:[{text:"The objective is to predict clearance time."}],scope:[],contributions:[],limitations:[],method_evidence:[]},
  papers:[{id:"P1",title:"Related paper",abstract:"Uses YOLO for traffic video.",evidence_basis:"Abstract"}],
  comparisons:[{paper_id:"P1",shared_methods:["YOLO"],method_comparison:[],has_evidence:true}],source_documents:["main.pdf"]};
(async()=>{
  const result=await vm.runInContext("synthesizeResearch(report,engine)",context);
  assert.equal(calls,2);
  assert.equal(result.compared_count,1);
  assert.equal(result.sections.summary.length,1);
  assert.deepEqual([...result.sections.novelty[0].citations],["D1"]);
  assert.deepEqual([...result.sections.gaps[0].citations],["D1"]);
  assert.equal(vm.runInContext('referencesOnly("P2 is different",new Set(["D1","P1"]))',context),false);
  console.log("AI synthesis parsing and citation smoke test passed.");
})().catch(error=>{console.error(error);process.exitCode=1;});

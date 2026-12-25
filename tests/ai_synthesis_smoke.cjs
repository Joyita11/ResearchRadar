// Exercise model response parsing and citation filtering without downloading model weights.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const context = vm.createContext({Set,JSON,Date});
vm.runInContext(fs.readFileSync("app/product/ai-synthesis.js","utf8"),context,{filename:"ai-synthesis.js"});

const outputs = [
  {comparisons:[{text:"Both studies use YOLO, while the other paper does not assess clearance time.",citations:["D1","P1"]}]},
  {summary:[{text:"The supplied research evaluates traffic clearance prediction.",citations:["D1"]}],
   novelty:[{text:"The source set is too limited to establish originality.",citations:["D1","P999"]}],
   gaps:[{text:"Weather robustness is not evaluated in the supplied passage.",citations:["D1"]}],
   future_scope:[{text:"Evaluate the method under varied weather conditions.",citations:["D1"]}]}
];
let calls=0;
const engine={chat:{completions:{create:async()=>({choices:[{message:{content:JSON.stringify(outputs[calls++])}}]})}}};
const report={profile:{title:"Traffic study",question:"Predict clearance",methods:["YOLO"],
  objectives:[{text:"The objective is to predict clearance time."}],scope:[],contributions:[],limitations:[],method_evidence:[]},
  papers:[{id:"P1",title:"Related paper",abstract:"Uses YOLO for traffic video.",evidence_basis:"Abstract"}],
  comparisons:[{paper_id:"P1",shared_methods:["YOLO"],method_comparison:[]}],source_documents:["main.pdf"]};

(async()=>{
  context.report=report;
  context.engine=engine;
  const result=await vm.runInContext("synthesizeResearch(report,engine)",context);
  assert.equal(calls,2);
  assert.equal(result.compared_count,1);
  assert.equal(result.sections.summary.length,1);
  assert.equal(result.sections.novelty.length,1);
  assert.deepEqual([...result.sections.novelty[0].citations],["D1"],"Unknown paper citations are discarded");
  assert.deepEqual([...result.sections.gaps[0].citations],["D1"]);
  console.log("AI synthesis parsing and citation smoke test passed.");
})().catch(error=>{console.error(error);process.exitCode=1;});

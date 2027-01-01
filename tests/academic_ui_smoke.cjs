// Exercise the shared rendering code without a browser dependency.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const elements = new Map();
function element(selector) {
  if (!elements.has(selector)) elements.set(selector, {
    innerHTML:"", textContent:"", dataset:{}, value:selector==="#project-type" ? "academic" : "", hidden:false,
    elements:{market:{},region:{},time_range:{},companies:{},analysis_mode:{}},
    classList:{add(){}, remove(){}, toggle(){}},
    addEventListener(){}, setAttribute(){}, removeAttribute(){}
  });
  return elements.get(selector);
}
const context = vm.createContext({
  document:{querySelector:element, querySelectorAll:()=>[], addEventListener(){},
    documentElement:{dataset:{theme:"light"}}},
  window:{addEventListener(){}, scrollTo(){}},
  location:{hash:"#academic"},
  indexedDB:{open(){return {};}},
  setTimeout(){}, clearTimeout(){}, queueMicrotask, URL, Intl, TextEncoder
});
for (const file of ["app/product/academic.js", "app/product/academic-report.js", "app/product/app.js"])
  vm.runInContext(fs.readFileSync(file,"utf8"), context, {filename:file});
vm.runInContext('accountReady=true; currentUser={email:"test@example.com"}; render();',context);
assert.match(element("#main").innerHTML, /Research document/);
vm.runInContext(`
  academicDraft.profile={objectives:[],methods:[],method_evidence:[],scope:[],contributions:[],queries:["traffic"]};
  academicDraft.queries=["traffic"];
  render();
`, context);
assert.match(element("#main").innerHTML, /Review search terms/);
vm.runInContext(`
  state.academic.push({id:"review1",createdAt:"2026-01-01",report:{
    profile:{title:"Traffic <study>",question:"",objectives:[],methods:[],method_evidence:[],scope:[],contributions:[]},
    papers:[{id:"P1",title:"A related paper",url:"https://doi.org/10.1234/example",authors:[],provider:"Crossref",
      similarity:0.5,abstract:"A study",dimension_evidence:{}}],
    comparisons:[{paper_id:"P1",shared_tasks:[],shared_methods:[],methods_in_abstract:[],
      project_methods_unmentioned:[],has_abstract:true}],
    contribution_checks:[],gaps:[],future_scope:[],queries:["traffic"],warnings:[],method_notes:[],
    ai_analysis:{model:"Browser model fixture",generated_at:"2026-01-01T00:00:00Z",compared_count:1,
      sections:{summary:[{text:"Cited AI report summary.",citations:["D1","P1"]}],novelty:[],gaps:[],future_scope:[]},
      comparisons:[{paper_id:"P1",text:"Cited paper comparison.",citations:["D1","P1"]}]}
  }});
  location.hash="#academic-report/review1";
  render();
`, context);
assert.match(element("#main").innerHTML, /Traffic &lt;study&gt;/);
assert.match(element("#main").innerHTML, /Method comparison/);
assert.match(element("#main").innerHTML, /Text similarity/);
assert.match(element("#main").innerHTML, /Evidence based synthesis/);
assert.match(element("#main").innerHTML, /Cited AI report summary/);
vm.runInContext('reviewTabState.set("review1","literature"); render();',context);
assert.match(element("#main").innerHTML, /https:\/\/doi\.org\/10\.1234\/example/);
vm.runInContext('reviewTabState.set("review1","methods"); render();',context);
assert.match(element("#main").innerHTML, /Choose a paper/);
vm.runInContext('reviewTabState.set("review1","gaps"); render();',context);
assert.match(element("#main").innerHTML, /Future scope/);
vm.runInContext(`
  state.projects.push({id:"project1",name:"Traffic",question:"Predict clearance",market:"Traffic",
    region:"India",time_range:"2026",companies:[],series:[],sources:[{
      name:"Traffic thesis.pdf",text:"Abstract We propose YOLO object detection for traffic video. Methodology An LSTM predicts clearance time."
    }]});
  location.hash="#project/project1";
  render();
`, context);
assert.match(element("#main").innerHTML, /Research project/);
assert.match(element("#main").innerHTML, /Upload multiple documents/);
assert.match(element("#main").innerHTML, /Open research desk/);
assert.match(element("#main").innerHTML, /Search and compare evidence/);
assert.match(element("#main").innerHTML, /Research papers/);
vm.runInContext(`
  state.reports.push({id:"old1",projectId:"project1"});
  location.hash="#report/old1";
  legacyAcademicNotice(state.reports[0]);
`, context);
assert.match(vm.runInContext("legacyAcademicNotice(state.reports[0])",context), /Create academic review/);
vm.runInContext('state.reports = []; location.hash = "#academic";',context);
console.log("Academic UI rendering smoke test passed.");

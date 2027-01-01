const assert=require("node:assert/strict");
const fs=require("node:fs");
const vm=require("node:vm");
const ctx=vm.createContext({
  document:{addEventListener(){}},window:{addEventListener(){}},
  state:{projects:[],academic:[]},location:{hash:""},console,
  setTimeout,clearTimeout,URL
});
vm.runInContext(fs.readFileSync("app/product/research-desk.js","utf8"),ctx);
const run=code=>vm.runInContext(code,ctx);
run(`var desk={papers:[],claims:[],draft:{},searchLog:[]};
  deskAddPaper(desk,{title:"Retail AI adoption",doi:"10.1234/retail",authors:["A Author"],year:2024,
    abstract:"Retailers adopted generative AI for inventory planning. The survey used interviews."});
  deskAddPaper(desk,{title:"Retail AI adoption",url:"https://doi.org/10.1234/retail"});`);
assert.equal(run("desk.papers.length"),1);
assert.equal(run("desk.papers[0].key"),"R1");
run(`var claim={key:"C1",text:"Generative AI inventory planning for retailers",evidence:[]};
  desk.claims.push(claim);`);
assert.equal(run("deskCandidates(claim,desk.papers)[0].paper.key"),"R1");
run(`desk.draft={title:"My study",related:"Prior work examines adoption [@R1].",results:"See [@R9]."};`);
assert.match(run("deskMarkdown(desk)"),/\[R1\] A Author/);
assert.match(run("deskMarkdown(desk)"),/Unresolved reference/);
assert.match(run("deskBib(desk)"),/@misc\{R1,/);
assert.match(run("deskDraftChecks(desk).join(' ')"),/R9/);
assert.match(run("deskMatrix(desk)"),/Generative AI inventory planning/);
run(`desk.papers=[]; deskAddPaper(desk,{title:"Second study"});`);
assert.equal(run("desk.papers[0].key"),"R2");
console.log("Research desk smoke test passed.");

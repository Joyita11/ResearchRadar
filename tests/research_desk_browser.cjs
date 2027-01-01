// Local browser smoke test. Uses a temporary Chrome profile and a local app server.
const assert=require("node:assert/strict");
const {spawn}=require("node:child_process");
const fs=require("node:fs");
const path=require("node:path");
const root=path.resolve("tmp");
fs.mkdirSync(root,{recursive:true});
const profile=fs.mkdtempSync(path.join(root,"desk-chrome-"));
const python=process.env.PYTHON_PATH || path.resolve(".venv/Scripts/python.exe");
const chrome=process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const server=spawn(python,["-m","uvicorn","app.web:app","--host","127.0.0.1","--port","8765"],{stdio:"ignore"});
const browser=spawn(chrome,["--headless=new","--disable-gpu","--no-first-run","--no-default-browser-check",
  "--disable-background-networking","--remote-debugging-port=0","--user-data-dir="+profile,"about:blank"],
  {stdio:["ignore","ignore","pipe"]});
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
let socket;
async function main() {
  const endpoint=await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error("Chrome startup timed out")),15000);
    let output="";
    browser.stderr.on("data",chunk=>{output+=chunk; const match=output.match(/DevTools listening on (ws:\/\/\S+)/);
      if (match) {clearTimeout(timer); resolve(match[1]);}});
    browser.once("error",reject);
  });
  for (let i=0;i<120;i++) {
    try { if ((await fetch("http://127.0.0.1:8765/api/health")).ok) break; } catch {}
    await sleep(250);
  }
  socket=new WebSocket(endpoint);
  await new Promise((resolve,reject)=>{socket.onopen=resolve; socket.onerror=reject;});
  let seq=0; const pending=new Map();
  socket.onmessage=event=>{const m=JSON.parse(event.data), p=pending.get(m.id); if (!p) return;
    pending.delete(m.id); m.error ? p.reject(Error(m.error.message)) : p.resolve(m.result);};
  const send=(method,params={},sessionId)=>new Promise((resolve,reject)=>{
    const id=++seq; pending.set(id,{resolve,reject}); socket.send(JSON.stringify({id,method,params,sessionId}));});
  const target=await send("Target.createTarget",{url:"about:blank"});
  const {sessionId}=await send("Target.attachToTarget",{targetId:target.targetId,flatten:true});
  const page=(method,params)=>send(method,params,sessionId);
  const evaluate=async expression=>{
    const result=await page("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true});
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };
  const wait=async expression=>{
    for (let i=0;i<100;i++) { if (await evaluate(expression)) return; await sleep(150); }
    throw Error("Timed out waiting for "+expression);
  };
  await page("Page.enable");
  await page("Page.navigate",{url:"http://127.0.0.1:8765/#home"});
  await wait("typeof accountReady !== 'undefined' && accountReady");
  await evaluate(`(() => {
    currentUser={email:"browser-test@example.com"}; activeWorkspace=null;
    state.projects.push({id:"desk-test",name:"Retail study",question:"How does inventory planning work?",
      analysisMode:"academic",sources:[],researchDocs:[{id:"doc",name:"Study",text:"The objective is to study generative AI inventory planning in retail businesses."}],papers:[]});
    location.hash="#research-desk/desk-test"; render(); return true;
  })()`);
  await wait("!!document.querySelector('[data-desk-form=paper]')");
  const submit=async (type,values)=>evaluate(`(() => {
    const f=document.querySelector('[data-desk-form="${type}"]');
    for (const [k,v] of Object.entries(${JSON.stringify(values)})) f.elements[k].value=v;
    f.requestSubmit(); return true;
  })()`);
  await submit("paper",{title:"Generative AI inventory planning in retail",authors:"A Author",year:"2024",
    url:"10.1234/retail",abstract:"Generative AI supports inventory planning in retail businesses.",full_text:""});
  await wait("state.projects.find(p=>p.id==='desk-test').researchDesk.papers.length===1 && !!document.querySelector('[data-desk-action=remove-paper]')");
  await submit("claim",{text:"Generative AI supports inventory planning in retail businesses."});
  await wait("!!document.querySelector('[data-desk-action=link-suggestion]')");
  await evaluate("document.querySelector('[data-desk-action=link-suggestion]').click(); true");
  await wait("!!document.querySelector('[data-desk-form=edit-evidence]')");
  await submit("protocol",{design:"A held-out experiment",data:"Retail transactions",split:"Time split",
    baselines:"Historical average",metrics:"MAE",reproduction:"Fixed seed",ethics:"No personal data"});
  await wait("state.projects.find(p=>p.id==='desk-test').researchDesk.protocol.design==='A held-out experiment'");
  await submit("experiment",{setting:"Test set",metric:"MAE",baselineName:"Average",methodName:"Proposed",
    baseline:"5",value:"4",source:"Run 1"});
  await wait("!!document.querySelector('[data-desk-action=insert-results]')");
  await evaluate("document.querySelector('[data-desk-action=starter]').click(); true");
  await wait("document.querySelector('[data-desk-section=results]').value.includes('Run 1')");
  const saved=await evaluate(`(async()=>{await deskPersist(); const s=await readStore("state");
    return s.projects.find(p=>p.id==="desk-test").researchDesk;})()`);
  assert.equal(saved.papers[0].key,"R1");
  assert.equal(saved.claims[0].evidence[0].stance,"Unclear");
  assert.ok(saved.draft.related.includes("[@R1]"));
  for (const width of [375,768,1280]) {
    await page("Emulation.setDeviceMetricsOverride",{width,height:900,deviceScaleFactor:1,mobile:false});
    const size=await evaluate("({width:innerWidth,scroll:document.documentElement.scrollWidth})");
    assert.ok(size.scroll<=size.width+1,"Desk overflow at "+width);
  }
  await evaluate("document.querySelector('[data-desk-action=compare]').click(); true");
  await wait("location.hash.startsWith('#academic-report/') && !!document.querySelector('#review-content')");
  console.log("Research desk browser workflow passed.");
  await send("Browser.close");
}
main().catch(error=>{console.error(error);process.exitCode=1;}).finally(async()=>{
  socket?.close(); if (browser.exitCode===null) browser.kill(); if (server.exitCode===null) server.kill();
  await sleep(700);
  if (path.dirname(path.resolve(profile))===root && path.basename(profile).startsWith("desk-chrome-")) {
    try { fs.rmSync(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200}); } catch {}
  }
});

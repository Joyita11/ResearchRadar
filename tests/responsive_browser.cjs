// Real Chrome viewport checks. Start the app first, then run this with Node 22+.
const {spawn} = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");

const root = path.resolve("tmp");
fs.mkdirSync(root,{recursive:true});
const profile = fs.mkdtempSync(path.join(root,"responsive-chrome-"));
const chrome = process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const base = process.env.APP_URL || "http://127.0.0.1:8000";
const child = spawn(chrome,["--headless=new","--disable-gpu","--no-first-run",
  "--no-default-browser-check","--disable-background-networking","--remote-debugging-port=0",
  "--user-data-dir="+profile,"about:blank"],{stdio:["ignore","ignore","pipe"]});
let socket;
const sleep = ms => new Promise(resolve=>setTimeout(resolve,ms));

async function run() {
  const endpoint=await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error("Chrome did not start")),15000);
    let output="";
    child.stderr.on("data",chunk=>{
      output+=chunk.toString();
      const match=output.match(/DevTools listening on (ws:\/\/\S+)/);
      if (match) { clearTimeout(timer); resolve(match[1]); }
    });
    child.once("error",error=>{clearTimeout(timer);reject(error);});
    child.once("exit",code=>{clearTimeout(timer);reject(Error("Chrome exited: "+code));});
  });
  socket=new WebSocket(endpoint);
  await new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=reject;});
  let sequence=0;
  const pending=new Map();
  socket.onmessage=event=>{
    const message=JSON.parse(event.data);
    const entry=pending.get(message.id);
    if (!entry) return;
    pending.delete(message.id);
    message.error ? entry.reject(Error(message.error.message)) : entry.resolve(message.result);
  };
  function send(method,params={},sessionId) {
    return new Promise((resolve,reject)=>{
      const id=++sequence;
      pending.set(id,{resolve,reject});
      socket.send(JSON.stringify({id,method,params,sessionId}));
    });
  }
  const target=await send("Target.createTarget",{url:"about:blank"});
  const {sessionId}=await send("Target.attachToTarget",{targetId:target.targetId,flatten:true});
  const page=(method,params)=>send(method,params,sessionId);
  const evaluate=async expression=>{
    const result=await page("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true});
    if (result.exceptionDetails) throw Error(result.exceptionDetails.text);
    return result.result.value;
  };
  await page("Page.enable");
  for (const width of [320,375,600,700,701,768,899,900,935,1120,1121,1280,1920]) {
    await page("Emulation.setDeviceMetricsOverride",{width,height:900,deviceScaleFactor:1,mobile:false});
    for (const route of ["overview","academic","workspace","reports","models"]) {
      await page("Page.navigate",{url:base+"/#"+route});
      let ready=false;
      for(let i=0;i<160;i++) {
        await sleep(150);
        ready=await evaluate("!!document.querySelector('#main h1') && !document.querySelector('#main .loading')");
        if (ready) break;
      }
      assert.ok(ready,"Page did not render: "+route);
      const layout=await evaluate(`(() => {
        const rect = s => { const r=document.querySelector(s).getBoundingClientRect();
          return {left:r.left,right:r.right,width:r.width}; };
        return {viewport:innerWidth,scroll:document.documentElement.scrollWidth,
          brand:rect('.brand'),actions:rect('.nav-actions'),toggle:rect('#menu-toggle'),
          links:[...document.querySelectorAll('#main-nav a')].map(a=>{const r=a.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top};}),
          nav: getComputedStyle(document.querySelector('#main-nav')).display};
      })()`);
      assert.ok(layout.scroll<=layout.viewport+1,route+" overflow at "+width+": "+JSON.stringify(layout));
      assert.ok(layout.actions.right<=layout.viewport+1 && layout.brand.left>=0,"Header clipped at "+width);
      if (width<=700) {
        assert.notEqual(layout.toggle.width,0,"Menu missing at "+width);
        assert.equal(layout.nav,"none");
        await evaluate("document.querySelector('#menu-toggle').click()");
        const menu=await evaluate("({expanded:document.querySelector('#menu-toggle').getAttribute('aria-expanded'),scroll:document.documentElement.scrollWidth})");
        assert.equal(menu.expanded,"true");
        assert.ok(menu.scroll<=layout.viewport+1,"Open menu overflow at "+width);
        await evaluate("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
        assert.equal(await evaluate("document.querySelector('#menu-toggle').getAttribute('aria-expanded')"),"false");
        await evaluate("document.activeElement?.blur()");
      } else {
        assert.equal(layout.nav,"flex","Navigation should be visible at "+width);
        assert.ok(layout.links.every(r=>r.left>=0 && r.right<=layout.viewport+1),"Navigation clipped at "+width);
      }
      if (process.env.SCREENSHOT_DIR && [375,935,1280].includes(width) && route==="models") {
        fs.mkdirSync(process.env.SCREENSHOT_DIR,{recursive:true});
        const shot=await page("Page.captureScreenshot",{format:"png"});
        fs.writeFileSync(path.join(process.env.SCREENSHOT_DIR,"models-"+width+".png"),Buffer.from(shot.data,"base64"));
      }
    }
    await evaluate(`(async () => {
      const sample=await (await fetch('/api/example')).json();
      const documentData={title:'Traffic research with a long title for responsive layout checks',
        text:'Abstract\\\\nThe objective of this study is to predict traffic clearance time.\\\\nMethodology\\\\nWe train an LSTM on a traffic dataset.'};
      const academic=await (await fetch('/api/academic/compare',{method:'POST',
        headers:{'Content-Type':'application/json'},body:JSON.stringify({...documentData,
          papers:[{title:'A related traffic study',url:'https://doi.org/10.1234/example',
            abstract:'We use an LSTM for traffic prediction.'}]})})).json();
      state.projects=state.projects.filter(p=>p.id!=='responsive-project');
      state.reports=state.reports.filter(r=>r.id!=='responsive-market');
      state.academic=state.academic.filter(r=>r.id!=='responsive-academic');
      state.projects.push({...sample.input.project,id:'responsive-project',companies:sample.input.companies,
        sources:sample.input.sources,series:sample.input.series,analysisMode:'academic',
        researchDocs:[{id:'persisted-finding',name:'Persistence finding',
          text:'This supporting research finding must remain available after a page refresh.',reference:'finding:persisted-finding'}],
        papers:[{id:'persisted-paper',title:'Persistence paper',abstract:'A paper abstract for storage verification.',
          url:'https://doi.org/10.1234/persisted',authors:[],provider:'User supplied'}]});
      state.reports.push({id:'responsive-market',projectId:'responsive-project',report:sample.report});
      state.academic.push({id:'responsive-academic',projectId:'responsive-project',document:documentData,report:academic});
      await persist();
      return true;
    })()`);
    await page("Page.navigate",{url:base+"/#project/responsive-project"});
    let restored=false;
    for(let i=0;i<160;i++) {
      await sleep(150);
      restored=await evaluate(`(() => {
        const project=state.projects.find(p=>p.id==='responsive-project');
        return !!project?.researchDocs?.some(d=>d.name==='Persistence finding') &&
          !!project?.papers?.some(p=>p.title==='Persistence paper');
      })()`);
      if (restored) break;
    }
    assert.ok(restored,"Project documents and papers were not restored from IndexedDB after refresh");
    const restoredText=await evaluate("state.projects.find(p=>p.id==='responsive-project').researchDocs[0].text");
    assert.equal(restoredText,"This supporting research finding must remain available after a page refresh.");
    for (const theme of ["light","dark"]) {
      await evaluate("document.documentElement.dataset.theme="+JSON.stringify(theme));
      for (const route of ["project/responsive-project","report/responsive-market","academic-report/responsive-academic"]) {
        await evaluate(`(async()=>{location.hash=${JSON.stringify("#"+route)}; render();
          await new Promise(r=>setTimeout(r,100)); return true;})()`);
        for (const tab of route.startsWith("academic-report") ? ["overview","ai","literature","methods","gaps"] : [""]) {
          if (tab) await evaluate("reviewTabState.set('responsive-academic',"+JSON.stringify(tab)+"); render(); true");
          const size=await evaluate("({viewport:innerWidth,scroll:document.documentElement.scrollWidth})");
          assert.ok(size.scroll<=size.viewport+1,route+" "+tab+" "+theme+" overflow at "+width);
        }
      }
    }
    console.log("Passed viewport",width);
  }
  await page("Page.navigate",{url:base+"/#workspace"});
  await sleep(300);
  const workspaceControls=await evaluate(`({newProject:[...document.querySelectorAll('[data-action="new-project"]')].length,
    deleteProject:[...document.querySelectorAll('[data-action="delete-project"]')].length})`);
  assert.equal(workspaceControls.newProject,1,"Workspace should show one New project button");
  assert.equal(workspaceControls.deleteProject,1,"Workspace should offer one delete action for the project");
  await page("Page.navigate",{url:base+"/#project/responsive-project"});
  await sleep(250);
  assert.equal(await evaluate(`document.querySelectorAll('[data-action="new-project"]').length`),0,
    "Project view should not repeat the New project button");
  await evaluate("document.querySelector('[data-action=delete-project]').click(); true");
  assert.equal(await evaluate("document.querySelector('#delete-project-dialog').open"),true,
    "Delete should open a confirmation dialog");
  await evaluate(`(async()=>{document.querySelector('#delete-project-form').requestSubmit();
    await new Promise(r=>setTimeout(r,250)); return true;})()`);
  const deleted=await evaluate(`!state.projects.some(p=>p.id==='responsive-project') &&
    !state.reports.some(r=>r.projectId==='responsive-project') &&
    !state.academic.some(r=>r.projectId==='responsive-project')`);
  assert.ok(deleted,"Confirming delete should remove the project and its reports");
  await send("Browser.close");
}
run().catch(error=>{console.error(error);process.exitCode=1;}).finally(async()=>{
  socket?.close();
  if (child.exitCode===null) child.kill();
  await sleep(700);
  if (path.dirname(path.resolve(profile))===root && path.basename(profile).startsWith("responsive-chrome-")) {
    try { fs.rmSync(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200}); } catch {}
  }
});

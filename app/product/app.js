const $ = (selector) => document.querySelector(selector);
const esc = (value) => String(value ?? "").replace(/[&<>"']/g, c => ({
  "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"
})[c]);
const icons = {
  plus:"<path d='M12 5v14M5 12h14'/>",
  sun:"<circle cx='12' cy='12' r='4'/><path d='M12 2v2m0 16v2M2 12h2m16 0h2M5 5l2 2m10 10 2 2M19 5l-2 2M7 17l-2 2'/>",
  moon:"<path d='M20 15A8.5 8.5 0 0 1 9 4a8.5 8.5 0 1 0 11 11z'/>",
  folder:"<path d='M3 7a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z'/>",
  file:"<path d='M6 3h8l5 5v13H6zM14 3v6h5M9 13h7m-7 4h7'/>",
  layers:"<path d='m3 8 9-5 9 5-9 5zM3 12l9 5 9-5M3 16l9 5 9-5'/>",
  chart:"<path d='M3 20h18M5 16l5-5 4 3 7-9M17 5h4v4'/>",
  arrow:"<path d='M4 12h15m-6-6 6 6-6 6'/>",
  search:"<circle cx='10' cy='10' r='6'/><path d='m15 15 5 5'/>",
  check:"<path d='m5 12 4 4L19 6'/>",
  download:"<path d='M12 3v12m-5-5 5 5 5-5M4 17v4h16v-4'/>",
  spark:"<path d='m12 2 2.5 7.5L22 12l-7.5 2.5L12 22l-2.5-7.5L2 12l7.5-2.5z'/>"
};
const icon = (name) => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${icons[name] || ""}</svg>`;
const uid = () => crypto.randomUUID();
const date = (value) => new Date(value).toLocaleDateString(undefined, {month:"short",day:"numeric",year:"numeric"});
function sourceLink(value) {
  try {
    const url = new URL(value);
    return ["https:","http:"].includes(url.protocol) ? url.href : "";
  } catch { return ""; }
}
const state = {projects:[], reports:[], academic:[]};
let database, openingDatabase, toastTimer, busy = false;
let accountReady=false, accountConfigured=false, currentUser=null;
let workspaces=[], activeWorkspace=null, remoteRevision=0, syncBusy=false, syncConflict=false;
let localDirty=false, accountSwitching=false, syncPollBusy=false, cloudPollTimer;

function toast(message) {
  const el = $("#toast");
  el.textContent = message;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 3500);
}
function openStore() {
  if (database) return Promise.resolve(database);
  if (openingDatabase) return openingDatabase;
  openingDatabase=new Promise((resolve, reject) => {
    const request = indexedDB.open("marketlab-workspace", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("workspace");
    request.onsuccess = () => {
      const connection=request.result;
      const forget=()=>{ if (database===connection) database=null; };
      connection.onclose=forget;
      connection.onversionchange=()=>{ connection.close(); forget(); };
      database=connection; resolve(connection);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("Close other ResearchRadar tabs and try again."));
  });
  return openingDatabase.finally(()=>{ openingDatabase=null; });
}
async function storeOperation(mode,operation) {
  for (let attempt=0;attempt<2;attempt++) {
    const connection=await openStore();
    try { return await operation(connection.transaction("workspace",mode)); }
    catch(error) {
      if (attempt || error?.name!=="InvalidStateError") throw error;
      if (database===connection) database=null;
      connection.close();
    }
  }
}
function readStore(key="state") {
  return storeOperation("readonly",transaction=>new Promise((resolve, reject) => {
    const request = transaction.objectStore("workspace").get(key);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }));
}
function writeStore(key, value) {
  return storeOperation("readwrite",transaction=>new Promise((resolve, reject) => {
    transaction.objectStore("workspace").put(value, key);
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error || new Error("Could not save workspace."));
  }));
}
function deleteStore(key) {
  return storeOperation("readwrite",transaction=>new Promise((resolve, reject) => {
    transaction.objectStore("workspace").delete(key);
    transaction.oncomplete=resolve;
    transaction.onerror=()=>reject(transaction.error);
  }));
}
function stateSnapshot() {
  return {projects:state.projects,reports:state.reports,academic:state.academic};
}
function applyState(value) {
  state.projects = Array.isArray(value?.projects) ? value.projects : [];
  state.reports = Array.isArray(value?.reports) ? value.reports : [];
  state.academic = Array.isArray(value?.academic) ? value.academic : [];
}
async function save() {
  const snapshot=stateSnapshot();
  const key=activeWorkspace ? `workspace:${activeWorkspace.id}` : "state";
  localDirty=true;
  let localSaved=false;
  try { await writeStore(key,snapshot); localSaved=true; }
  catch(error) { if (!currentUser || !activeWorkspace) throw error; }
  if (currentUser && activeWorkspace) {
    const pendingKey=`pending:${activeWorkspace.id}`;
    if (localSaved) { try { await writeStore(pendingKey,snapshot); } catch { localSaved=false; } }
    if (syncConflict) throw new Error("Resolve the shared workspace conflict before saving.");
    syncBusy=true;
    try {
      remoteRevision=Number(await ResearchRadarAccount.saveWorkspace(activeWorkspace.id,snapshot,remoteRevision));
      if (localSaved) { try { await deleteStore(pendingKey); } catch {} }
      localDirty=false;
    } catch (error) {
      syncConflict=localSaved;
      throw error;
    } finally { syncBusy=false; }
  } else localDirty=false;
}
async function persist() {
  try { await save(); }
  catch (error) {
    toast(error.message || "Could not save this workspace. Export a backup to keep a copy.");
  }
}
async function api(path, body) {
  const encoded = body === undefined ? undefined : JSON.stringify(body);
  if (encoded && new TextEncoder().encode(encoded).byteLength > 4_100_000)
    throw new Error("This request is too large. Remove a source or reduce the document text.");
  const response = await fetch(path, body === undefined ? {} : {
    method:"POST", headers:{"Content-Type":"application/json"}, body:encoded
  });
  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    try {
      const data = await response.json();
      if (typeof data.detail === "string") message = data.detail;
      else if (Array.isArray(data.detail)) message = data.detail.map(x => x.msg).join(". ");
    } catch {}
    throw new Error(message);
  }
  return response;
}
function theme() {
  const dark = document.documentElement.dataset.theme === "dark";
  $("#theme-toggle").innerHTML = icon(dark ? "sun" : "moon");
  $("#theme-toggle").setAttribute("aria-label", dark ? "Switch to light mode" : "Switch to dark mode");
  $("#theme-toggle").title = dark ? "Switch to light mode" : "Switch to dark mode";
}
$("#theme-toggle").addEventListener("click", () => {
  const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem("marketlab-theme", next); } catch {}
  theme();
});
theme();
function updateProjectTypeFields() {
  const form=$("#project-form"), market=$("#market-fields"), type=$("#project-type");
  if (!form || !market || !type) return;
  const show=type.value==="market";
  market.hidden=!show;
  for (const key of ["market","region","time_range"]) form.elements[key].required=show;
}
$("#project-type").addEventListener("change",updateProjectTypeFields);
updateProjectTypeFields();
const compactNavigation=window.matchMedia?.("(max-width: 700px)");
function setMenuOpen(open, returnFocus=false) {
  const toggle=$("#menu-toggle"), nav=$("#main-nav");
  if (!toggle || !nav) return;
  toggle.setAttribute("aria-expanded",String(open));
  toggle.setAttribute("aria-label",open ? "Close navigation menu" : "Open navigation menu");
  nav.classList.toggle("is-open",open);
  if (returnFocus) toggle.focus();
}
$("#menu-toggle").addEventListener("click",()=>{
  setMenuOpen($("#menu-toggle").getAttribute("aria-expanded")!=="true");
});
document.addEventListener("click",event=>{
  if (event.target.closest("[data-nav]") || !event.target.closest(".topbar")) setMenuOpen(false);
});
document.addEventListener("keydown",event=>{
  if (event.key==="Escape" && $("#menu-toggle").getAttribute("aria-expanded")==="true") setMenuOpen(false,true);
});
compactNavigation?.addEventListener("change",()=>setMenuOpen(false));
$(".skip-link").addEventListener("click",event=>{
  event.preventDefault();
  $("#main").focus();
  $("#main").scrollIntoView({block:"start"});
});

function heroArt() {
  return `<div class="hero-visual" aria-label="Illustrative market trend chart">
    <svg viewBox="0 0 530 340" preserveAspectRatio="xMidYMid meet" role="img">
      <defs>
        <pattern id="grid" width="36" height="34" patternUnits="userSpaceOnUse"><path d="M36 0H0V34" fill="none" stroke="#b8d8d5" stroke-opacity=".18"/></pattern>
        <linearGradient id="area" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#e08b68" stop-opacity=".5"/><stop offset="1" stop-color="#e08b68" stop-opacity="0"/></linearGradient>
        <linearGradient id="line"><stop stop-color="#66d0c1"/><stop offset=".52" stop-color="#f1c36a"/><stop offset="1" stop-color="#9bc6ed"/></linearGradient>
      </defs>
      <rect x="18" y="28" width="494" height="280" rx="16" fill="url(#grid)"/>
      <path d="M30 251 C61 244 74 217 101 220 S145 242 174 202 S208 170 235 185 S271 204 299 161 S337 147 361 128 S394 138 417 103 S452 82 494 58 L494 294 L30 294Z" fill="url(#area)"/>
      <path d="M30 251 C61 244 74 217 101 220 S145 242 174 202 S208 170 235 185 S271 204 299 161 S337 147 361 128 S394 138 417 103 S452 82 494 58" fill="none" stroke="url(#line)" stroke-width="4" stroke-linecap="round" class="hero-line"/>
      <circle cx="494" cy="58" r="10" fill="#f1c36a" opacity=".28" class="hero-dot"/>
      <circle cx="494" cy="58" r="4.5" fill="#ffe2a1"/>
      <g fill="#d5e6e3" font-size="11" font-family="Segoe UI,Arial"><text x="31" y="319">Period 1</text><text x="239" y="319">Period 2</text><text x="451" y="319">Period 3</text></g>
    </svg>
  </div>`;
}
function metric(value, label, symbol) {
  return `<div class="metric"><div class="metric-icon">${icon(symbol)}</div>
    <div><strong>${esc(value)}</strong><span>${esc(label)}</span></div></div>`;
}
function pageHeading(kicker, title, description, actions="") {
  return `<div class="page-heading"><div><div class="eyebrow">${esc(kicker)}</div><h1>${esc(title)}</h1>
    <p class="subtle">${esc(description)}</p></div><div class="actions">${actions}</div></div>`;
}
function action(label, name, symbol="", cls="secondary", id="") {
  return `<button class="button ${cls}" data-action="${name}" ${id ? `data-id="${esc(id)}"` : ""}>${symbol ? icon(symbol) : ""}${esc(label)}</button>`;
}
function homePage() {
  const sources = state.projects.reduce((n,p) => n + (p.sources?.length || 0) + (p.researchDocs?.length || 0), 0);
  const recent = [
    ...state.reports.map(r=>({id:r.id,date:r.createdAt,title:r.report.project.name,type:"Market report",route:"report"})),
    ...state.academic.map(r=>({id:r.id,date:r.createdAt,title:r.report.profile.title,type:"Academic review",route:"academic-report"}))
  ].sort((a,b)=>new Date(b.date)-new Date(a.date)).slice(0,3);
  return `<div class="hero">
    <div class="hero-copy"><div class="eyebrow">ResearchRadar workspace</div>
    <h1>Find the signal in your research.</h1>
    <p>Bring your documents together, discover related papers, compare evidence and build a clear report.</p>
    <div class="actions">${action("Start a project","new-project","plus","primary")}
    <a class="button secondary" href="#academic">${icon("search")} Explore academic research</a></div></div>${heroArt()}</div>
    <section class="section"><div class="section-head"><h2>Your research at a glance</h2></div>
    <div class="metric-grid">${metric(state.projects.length,"Projects","folder")}${metric(state.reports.length+state.academic.length,"Reports","file")}${metric(sources,"Source documents","layers")}</div></section>
    <section class="section panel academic-entry"><div><div class="eyebrow">Start with a question</div>
      <h2>Build your research workspace</h2><p class="subtle">Add multiple reports and findings, search for related papers, then compare methods and research gaps.</p></div>
      ${action("Create a project","new-project","plus","primary")}</section>
    <section class="section feature-grid">
      <div class="panel feature"><div class="feature-art" aria-hidden="true">
        <svg viewBox="0 0 120 120"><rect x="19" y="19" width="82" height="82" rx="12" fill="#fff" opacity=".75"/>
        <path d="M32 82h56M36 74l16-19 14 9 19-29" stroke="#386c9e" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
        <circle cx="85" cy="35" r="5" fill="#b94f3c"/></svg></div>
        <div><div class="eyebrow">Example study</div><h3>Electric vehicle market</h3>
        <p class="subtle">Explore a fictional dealer panel with conflicting claims and a forecast.</p>
        <div class="actions">${action("Open example","example","arrow","ghost")}</div></div>
      </div>
      <div class="panel"><div class="eyebrow">A simple workflow</div><div class="steps">
        ${[["Define a question","Set your market and research scope."],["Add sources","Upload documents or search public abstracts."],["Review the report","Inspect citations, comparisons and forecasts."]].map(([a,b],i)=>
          `<div class="step-row"><span class="step-num">${i+1}</span><div><b>${a}</b><p>${b}</p></div></div>`).join("")}
      </div></div>
    </section>
    <section class="section"><div class="section-head"><h2>Recent reports</h2><a href="#reports">View all →</a></div>
      ${recent.length ? `<div class="panel">${recent.map(r=>`<div class="list-row"><div><b>${esc(r.title)}</b>
        <p class="subtle">${esc(r.type)} · ${date(r.date)}</p></div><a href="#${r.route}/${esc(r.id)}">View →</a></div>`).join("")}</div>` :
        empty("No reports yet","Your completed research reports will appear here.","file")}
    </section>`;
}
function empty(title, description, symbol) {
  return `<div class="empty"><div class="card-icon">${icon(symbol)}</div><h3>${esc(title)}</h3><p class="subtle">${esc(description)}</p></div>`;
}
function projectList() {
  const cards = state.projects.map(p => `<article class="card project-card"><div class="card-icon">${icon("folder")}</div>
    <h3>${esc(p.name)}</h3><p class="subtle">${esc(p.question)}</p>
    <div class="actions"><span class="tag ${projectAnalysisMode(p)==="academic" ? "tag-academic" : "tag-market"}">${projectAnalysisMode(p)==="academic" ? "Research project" : "Market analysis"}</span></div>
    <div class="project-card-meta"><span>${(p.researchDocs?.length || 0)+(p.sources?.length || 0)} documents · ${p.papers?.length || 0} papers</span>
      <a class="button primary" href="#project/${esc(p.id)}">Open project</a>
      ${action("Delete","delete-project","","ghost",p.id)}</div></article>`).join("");
  return pageHeading("Research workspace","Your projects","Manage research questions and the sources behind each report.",
    action("New project","new-project","plus","primary")) +
    (cards ? `<div class="card-grid">${cards}</div>` : empty("Create your first project","Add a research question and sources to begin.","folder")) +
    `<section class="section panel"><h3>Workspace backup</h3><p class="subtle">${currentUser ? "Export a copy of this workspace as a portable backup." : "Projects and reports are saved in this browser. Export a backup to move them to another browser."}</p>
    <div class="actions">${action("Export workspace","backup","download")}<label class="button secondary">Import workspace<input id="import-file" type="file" accept=".json" hidden></label></div></section>`;
}
function projectView(id) {
  const p = state.projects.find(x => x.id === id);
  if (!p) return empty("Project unavailable","Return to the workspace to choose a project.","folder");
  p.sources ||= []; p.series ||= []; p.companies ||= []; p.researchDocs ||= []; p.papers ||= [];
  const marketMode=projectAnalysisMode(p)==="market";
  const sourceRows = p.sources.map((s,i) => `<div class="list-row"><div><b>${esc(s.name)}</b><p class="subtle">${esc(s.text.slice(0,90))}…</p></div>
    ${action("Remove","remove-source","","ghost",String(i))}</div>`).join("");
  const seriesRows = p.series.map((s,i) => `<div class="list-row"><div><b>${esc(s.name)}</b><p class="subtle">${esc(s.unit)}</p></div>
    ${action("Remove","remove-series","","ghost",String(i))}</div>`).join("");
  const runs = state.reports.filter(r => r.projectId === id);
  const academicRuns = state.academic.filter(r => r.projectId === id);
  return `<p><a href="#workspace">← All projects</a></p>` +
    pageHeading("Project",p.name,p.question,action("Edit project","edit-project","","secondary",id) +
      (marketMode ? action("Run analysis","analyze","chart","primary",id) : "")+
      action("Delete project","delete-project","","ghost",id)) +
    `${projectAcademicPanel(p)}${marketMode ? `<div class="split section"><div class="stack">
      <section class="panel"><h2>Source documents</h2><p class="subtle">Add text, Markdown or a text-based PDF up to 2.8 MB.</p>
      ${sourceRows || '<p class="subtle">No sources added.</p>'}
      <label class="button secondary">Upload document<input id="document-file" type="file" accept=".txt,.md,.pdf" hidden></label>
      <form id="source-form" class="stack"><label>Source title<input name="name" maxlength="200" required placeholder="e.g. Industry report"></label>
      <label>Source text<textarea name="text" required maxlength="100000" rows="4" placeholder="Paste a passage or document"></textarea></label>
      <button class="button secondary" type="submit">Add source</button></form></section>
      <section class="panel"><h2>Public research</h2><p class="subtle">Search OpenAlex and Crossref for public abstracts. Your search terms are sent to these providers.</p>
      <p class="subtle">For a comparison with your uploaded research, choose Academic research in the analysis workflow above.</p>
      <form id="search-form" class="stack"><label>Search terms<input name="query" minlength="5" maxlength="200" required value="${esc(p.market + " " + p.region)}"></label>
      <button class="button secondary" type="submit">${icon("search")} Search sources</button></form></section>
      <section class="panel"><h2>Monthly series</h2><p class="subtle">Add a CSV with month,value columns and 12–120 consecutive months.</p>
      ${seriesRows || '<p class="subtle">No series added.</p>'}
      <form id="series-form" class="stack"><div class="form-grid"><label>Series name<input name="name" maxlength="120" required></label>
      <label>Unit<input name="unit" maxlength="40" required placeholder="e.g. orders"></label></div>
      <label>CSV file<input name="file" type="file" accept=".csv" required></label><button class="button secondary" type="submit">Add series</button></form></section>
    </div><div class="stack"><section class="panel"><h2>Research scope</h2>
      ${[["Market",p.market],["Region",p.region],["Time range",p.time_range],["Companies",p.companies.join(", ") || "None specified"]].map(([a,b])=>
      `<div class="list-row"><span class="subtle">${esc(a)}</span><b>${esc(b)}</b></div>`).join("")}</section>
      <section class="panel"><h2>Project reports</h2>${runs.length ? reportList(runs) : ""}
        ${academicRuns.map(r=>`<div class="list-row"><div><b>${esc(r.report.profile.title)}</b>
          <p class="subtle">Academic review · ${date(r.createdAt)}</p></div>
          <a href="#academic-report/${esc(r.id)}">View →</a></div>`).join("")}
        ${!runs.length && !academicRuns.length ? '<p class="subtle">Run an analysis to create a report.</p>' : ""}
      </section>
    </div></div>` : ""}`;
}
function reportList(reports) {
  return `<div class="panel">${reports.map(r => `<div class="list-row"><div><b>${esc(r.report.project.name)}</b>
    <p class="subtle">${date(r.createdAt)} · ${r.report.evidence.length} passages</p></div><a href="#report/${esc(r.id)}">View →</a></div>`).join("")}</div>`;
}
function reportsView() {
  return pageHeading("Research archive","Reports","Review and export your completed analyses.") +
    (state.reports.length ? reportList(state.reports) : empty("No market reports yet","Run an analysis from a project to create your first market report.","file")) +
    (state.academic.length ? `<section class="section panel"><h2>Academic reviews</h2>${state.academic.map(r=>
      `<div class="list-row"><div><b>${esc(r.report.profile.title)}</b><p class="subtle">${date(r.createdAt)}</p></div>
      <a href="#academic-report/${esc(r.id)}">View →</a></div>`).join("")}</section>` : "");
}
function citation(id) { return `<button class="citation" data-action="cite" data-id="${esc(id)}">[${esc(id)}]</button>`; }
function comparisonChart(comparison) {
  const max=Math.max(...comparison.companies.map(row=>Math.abs(row.value)),1);
  return `<h3>${esc(comparison.metric)} · ${esc(comparison.year)}</h3>
    ${comparison.companies.map(row=>`<div class="comparison-item">
      <div class="list-row"><b>${esc(row.company)}</b><span>${esc(row.value)} ${esc(comparison.unit)} ${row.evidence_ids.map(citation).join(" ")}</span></div>
      <div class="bar-track"><div class="bar-fill" style="width:${Math.abs(row.value)/max*100}%"></div></div></div>`).join("")}`;
}
function forecastChart(series) {
  const observed = series.observations, future = series.forecast;
  const values = [...observed.map(x=>x.value), ...future.flatMap(x=>[x.lower,x.upper])];
  let min = Math.min(...values), max = Math.max(...values);
  const pad = Math.max((max-min)*.12, Math.abs(max)*.01, 1);
  min -= pad; max += pad;
  const total = observed.length + future.length;
  const x = i => 65 + i / (total-1) * 650;
  const y = v => 202 - (v-min)/(max-min)*170;
  const point = (i,v) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`;
  const actual = observed.map((v,i)=>point(i,v.value)).join(" ");
  const predicted = [point(observed.length-1,observed.at(-1).value),...future.map((v,i)=>point(observed.length+i,v.prediction))].join(" ");
  const band = [...future.map((v,i)=>point(observed.length+i,v.upper)),...future.map((v,i)=>point(observed.length+i,v.lower)).reverse()].join(" ");
  const grid = Array.from({length:5},(_,i)=>{
    const v=min+(max-min)*i/4, pos=y(v);
    return `<line class="chart-grid" x1="65" x2="715" y1="${pos}" y2="${pos}"/>
      <text class="chart-label" x="59" y="${pos+4}" text-anchor="end">${esc(new Intl.NumberFormat(undefined,{notation:"compact",maximumFractionDigits:1}).format(v))}</text>`;
  }).join("");
  return `<p class="scroll-hint">Scroll the chart horizontally to see all labels.</p>
    <div class="scroll-region" tabindex="0" role="region" aria-label="Forecast chart">
    <svg class="chart" viewBox="0 0 740 240" role="img" aria-label="Observed values and forecast for ${esc(series.name)}">
    ${grid}<polygon points="${band}" fill="#6bddb9" opacity=".2"/>
    <line class="chart-grid" stroke-dasharray="4 4" x1="${x(observed.length-1)}" x2="${x(observed.length-1)}" y1="25" y2="202"/>
    <polyline class="chart-line" points="${actual}"/><polyline class="chart-line chart-forecast" points="${predicted}"/>
    <text class="chart-label" x="65" y="228">${esc(observed[0].month)}</text>
    <text class="chart-label" x="715" y="228" text-anchor="end">${esc(future.at(-1).month)}</text></svg></div>
    <div class="legend"><span><i></i>Observed</span><span><i class="green"></i>Forecast</span></div>`;
}
function reportView(id) {
  const saved = state.reports.find(r => r.id === id);
  if (!saved) return empty("Report unavailable","Return to Reports to choose a saved report.","file");
  const r = saved.report, intel = r.intelligence, evidence = Object.fromEntries(r.evidence.map(x=>[x.id,x]));
  const max = Math.max(...r.signals.map(s=>s.count),1);
  const claims = intel.claims.map(c => {
    const review = saved.reviews?.[c.id];
    return `<div class="claim"><div class="list-row"><b>${esc(c.company)} · ${esc(c.metric)}</b><span class="tag ${c.status === "potential conflict" ? "warn" : ""}">${esc(c.status)}</span></div>
      <p>${esc(c.year)} · ${esc(c.value)} ${esc(c.unit)} ${c.related_evidence_ids.map(citation).join(" ")}</p>
      <form class="claim-form form-grid" data-claim="${esc(c.id)}" data-report="${esc(id)}">
      <label>Review<select name="verdict">${[["needs_review","Needs review"],["accepted","Accepted"],["rejected","Rejected"]].map(([v,l])=>
        `<option value="${v}" ${(review?.verdict || "needs_review")===v ? "selected" : ""}>${l}</option>`).join("")}</select></label>
      <label>Note<input name="note" maxlength="1000" value="${esc(review?.note || "")}" placeholder="Optional note"></label>
      <button class="button secondary" type="submit">Save review</button></form></div>`;
  }).join("");
  return `<p><a href="#reports">← All reports</a></p>` +
    pageHeading("Research report",r.project.name,r.project.question,
      action("PDF","export-pdf","download","primary",id)+action("Markdown","export-md","download","secondary",id)) +
    legacyAcademicNotice(saved) +
    (r.is_synthetic_demo ? '<p class="tag warn">Fictional example data</p>' : "") +
    `<div class="metric-grid">${metric(r.evidence.length,"Evidence passages","layers")}${metric(intel.claims.length,"Numeric claims","file")}${metric(intel.counts["potential conflict"],"Potential conflicts","chart")}</div>
    <section class="section split"><div class="stack">
      <div class="panel"><div class="eyebrow">Executive summary</div><h2>Key findings</h2>
      ${r.summary_ids.map(ref=>`<div class="list-row"><p>${esc(evidence[ref].text)} ${citation(ref)}</p></div>`).join("") || '<p class="subtle">No text findings in this report.</p>'}</div>
      <div class="panel"><h2>Competitor comparisons</h2>
      ${intel.comparisons.map(comparisonChart).join("") || '<p class="subtle">No comparable figures found.</p>'}
      ${intel.indicators.map(x=>`<div class="list-row"><span>${esc(x.label)}</span><b>${esc(x.value)} ${esc(x.unit)} ${x.evidence_ids.map(citation).join(" ")}</b></div>`).join("")}</div>
      ${r.forecasts.map(s=>`<div class="panel"><div class="eyebrow">Forecast</div><h2>${esc(s.name)}</h2>
        <p class="subtle">${esc(s.method)} · ${esc(s.unit)}</p>${forecastChart(s)}
        <div class="list-row"><span>Model backtest MAE</span><b>${esc(s.model_score.mae)}</b></div>
        <div class="list-row"><span>Naive baseline MAE</span><b>${esc(s.baseline_score.mae)}</b></div>
        <p class="subtle">${esc(s.note)}</p></div>`).join("")}
      <div class="panel"><h2>Claim review</h2>${claims || '<p class="subtle">No numeric claims met the extraction rules.</p>'}
      <p class="subtle">Matching references may share an underlying source. Confirm definitions and scope before drawing conclusions.</p></div>
      <div class="panel"><h2>Evidence register</h2>${r.evidence.map(x=>`<details id="evidence-${esc(x.id)}"><summary>[${esc(x.id)}] ${esc(x.source_title)}</summary>
        <p>${esc(x.text)}</p><p class="subtle">${esc(x.signal)} · ${sourceLink(x.reference)
          ? `<a href="${esc(sourceLink(x.reference))}" target="_blank" rel="noopener noreferrer">Open source ↗</a>` : esc(x.reference)}</p></details>`).join("")}</div>
    </div><div class="stack"><div class="panel"><h2>Market signals</h2><p class="subtle">Predicted categories across retrieved passages.</p>
      ${r.signals.map(s=>`<div class="bar-row"><span>${esc(s.label)}</span><div class="bar-track"><div class="bar-fill" style="width:${s.count/max*100}%"></div></div><b>${s.count}</b></div>`).join("")}</div>
      <div class="panel"><h2>Discovered topics</h2>${r.topics.map(t=>`<div class="list-row"><span>${esc(t.terms.slice(0,3).join(", "))}</span><b>${t.count}</b></div>`).join("")}</div>
      <div class="panel"><h2>Method and limits</h2><ul>${r.method_notes.map(n=>`<li>${esc(n)}</li>`).join("")}</ul>
      ${intel.limitations.map(n=>`<p class="subtle">${esc(n)}</p>`).join("")}</div></div></section>`;
}
async function modelView() {
  const main = $("#main");
  main.innerHTML = '<div class="loading">Loading model evaluation…</div>';
  try {
    const card = await (await api("/api/model")).json();
    if (location.hash !== "#models") return;
    const pct = n => Math.round(n*1000)/10 + "%";
    main.innerHTML = pageHeading("Model insights","Market signal classifier","This helper labels market signals in source text. These metrics evaluate the classifier, not the browser AI that writes research reports.") +
      `<div class="metric-grid">${metric(pct(card.accuracy),"Holdout accuracy","chart")}${metric(pct(card.macro_f1),"Macro F1","layers")}${metric(card.test_examples,"Holdout examples","file")}</div>
      <section class="section split"><div class="panel"><h2>Per-class performance</h2>
      <p class="subtle">F1 balances precision and recall for each label.</p>
      ${card.per_class.map(row=>`<div class="bar-row"><span>${esc(row.label)}</span><div class="bar-track"><div class="bar-fill" style="width:${pct(row.f1)}"></div></div><b>${pct(row.f1)}</b></div>
        <p class="chart-caption">${esc(row.label)} · precision ${pct(row.precision)} · recall ${pct(row.recall)} · ${row.support} holdout examples</p>`).join("")}
      </div><div class="panel"><h2>Model and evaluation</h2><p>${esc(card.model)}</p>
      <div class="list-row"><span class="subtle">Curated examples</span><b>${card.examples}</b></div>
      <div class="list-row"><span class="subtle">Training / holdout</span><b>${card.train_examples} / ${card.test_examples}</b></div>
      <div class="list-row"><span class="subtle">Most-common-class baseline</span><b>${pct(card.baseline_accuracy)}</b></div>
      <div class="list-row"><span class="subtle">5-fold CV macro F1 · train split</span><b>${pct(card.cv_f1_mean)} ± ${pct(card.cv_f1_std)}</b></div>
      <p class="chart-caption">${esc(card.dataset_description)}</p>
      <p class="subtle">${esc(card.evaluation_note)}</p></div></section>
      <section class="section panel"><h2>Confusion matrix</h2><p class="subtle">Rows are actual labels. Columns are predicted labels.</p>
      <p class="scroll-hint">Scroll horizontally to view all classes.</p>
      <div class="scroll-region" tabindex="0" role="region" aria-label="Confusion matrix">
      <table class="matrix"><thead><tr><th scope="col">Actual / predicted</th>${card.labels.map(l=>`<th scope="col">${esc(l)}</th>`).join("")}</tr></thead><tbody>
      ${card.confusion_matrix.map((row,i)=>`<tr><th scope="row">${esc(card.labels[i])}</th>${row.map((n,j)=>`<td${i===j ? ' style="background:var(--matrix-hit,var(--soft))"' : ""}>${n}</td>`).join("")}</tr>`).join("")}</tbody></table></div></section>`;
  } catch (error) { if (location.hash === "#models") main.innerHTML = empty("Evaluation unavailable",error.message,"layers"); }
}
function landingPage() {
  const heroActions=currentUser
    ? `<a class="button primary" href="#dashboard">Open your workspace ${icon("arrow")}</a><a class="button secondary" href="#workspace">Manage projects</a>`
    : `<a class="button primary" href="#auth/signup">Create an account ${icon("arrow")}</a><a class="button secondary" href="#auth/signin">Sign in</a>`;
  return `<div class="landing-hero">
    <div class="landing-copy"><div class="eyebrow">Research, made actionable</div>
      <h1>From scattered sources to clear research.</h1>
      <p>Bring documents and papers together, compare what they say, and turn the evidence into a report. Work privately or collaborate in a shared research group.</p>
      <div class="actions">${heroActions}</div>
    </div>${heroArt()}
  </div>
  <section class="landing-proof"><div><span>01</span><b>Keep your work in one place</b><p>Save documents, papers, comparisons and reports in a personal workspace.</p></div>
    <div><span>02</span><b>Make it a group workspace</b><p>Share an invite code so everyone can add sources and continue the same research.</p></div>
    <div><span>03</span><b>Turn evidence into a report</b><p>Compare methods and findings, then review a cited AI synthesis together.</p></div></section>
  <section class="landing-bottom"><div><div class="eyebrow">From question to evidence</div><h2>A calmer way to do the research work.</h2>
    <p class="subtle">ResearchRadar keeps your workflow simple: make a workspace, add your sources, compare what you find and share the report.</p></div>
    <div class="landing-steps"><div><i>1</i><span><b>Create or join a workspace</b><small>Start personal, or use an invite from your group.</small></span></div>
      <div><i>2</i><span><b>Add documents and papers</b><small>Upload findings and search public research.</small></span></div>
      <div><i>3</i><span><b>Review the comparisons</b><small>Explore evidence, gaps, charts and report exports.</small></span></div></div></section>
  <footer class="landing-footer"><span>ResearchRadar</span><span>Clearer research, shared progress.</span><a href="${currentUser ? "#dashboard" : "#auth/signup"}">${currentUser ? "Open workspace" : "Get started"} →</a></footer>`;
}
function authPage(mode) {
  const signup=mode==="signup";
  return `<div class="auth-shell"><section class="auth-story"><div class="eyebrow">ResearchRadar account</div>
      <h1>${signup ? "Make room for better research." : "Welcome back to your research."}</h1>
      <p>${signup ? "Your personal workspace is ready for your questions, documents and reports. Invite a group whenever you need to collaborate." : "Sign in to pick up where your personal or shared workspace left off."}</p>
      <div class="auth-story-note">${icon("layers")} <span>One account. Your research spaces, all in reach.</span></div>
    </section><section class="panel auth-card"><div class="eyebrow">${signup ? "Get started" : "Your account"}</div>
      <h2>${signup ? "Create an account" : "Sign in"}</h2>
      <p class="subtle">${signup ? "Use your email to save research across devices and collaborate." : "Use the email and password for your ResearchRadar account."}</p>
      ${accountConfigured ? `<form id="auth-form" class="stack" data-mode="${signup ? "signup" : "signin"}">
        <label>Email address<input type="email" name="email" autocomplete="email" required maxlength="254" placeholder="you@example.com"></label>
        <label>Password<input type="password" name="password" autocomplete="${signup ? "new-password" : "current-password"}" required minlength="8" maxlength="128" placeholder="At least 8 characters"></label>
        ${signup ? `<label>Confirm password<input type="password" name="confirm" autocomplete="new-password" required minlength="8" maxlength="128"></label>` : ""}
        <button class="button primary auth-submit" type="submit">${signup ? "Create account" : "Sign in"}</button>
        <p id="auth-message" class="auth-message" role="status" aria-live="polite"></p>
      </form>` : `<div class="setup-notice"><b>Accounts are not connected yet.</b><p>The site owner needs to finish connecting the account database before sign-in and account creation can work. Please try again later.</p></div>`}
      <p class="auth-switch">${signup ? `Already have an account? <a href="#auth/signin">Sign in</a>` : `New to ResearchRadar? <a href="#auth/signup">Create an account</a>`}</p>
      <a class="auth-back" href="#home">← Back to home</a></section></div>`;
}
function updateAccountHeader() {
  const links=$(".account-auth-links"), profile=$("#profile-switcher");
  if (!links || !profile) return;
  links.hidden=!!currentUser;
  profile.hidden=!currentUser;
  $("#main-nav").hidden=!currentUser;
  $("#menu-toggle").hidden=!currentUser;
  if (!currentUser) return;
  const email=currentUser.email || "Researcher", label=currentUser.user_metadata?.full_name || email.split("@")[0];
  $("#profile-label").textContent=label;
  $("#profile-initial").textContent=(label.trim()[0] || "R").toUpperCase();
  const menu=$("#profile-menu");
  menu.innerHTML=`<div class="profile-heading"><span class="eyebrow">Signed in</span><b>${esc(email)}</b></div>
    <div class="profile-workspaces"><div class="profile-menu-label">Your workspaces</div>
      ${workspaces.map(space=>`<button type="button" class="profile-space ${space.id===activeWorkspace?.id ? "is-current" : ""}" data-account-action="switch" data-id="${esc(space.id)}">
        <span class="workspace-dot ${space.kind=== "shared" ? "is-shared" : ""}">${space.kind==="shared" ? "↗" : "◌"}</span><span>${esc(space.name)}<small>${space.kind==="shared" ? "Shared workspace" : "Personal workspace"}</small></span>${space.id===activeWorkspace?.id ? `<b>✓</b>` : ""}</button>`).join("")}
    </div><div class="profile-menu-actions"><button type="button" data-account-action="create-personal">＋ New personal workspace</button>
      <button type="button" data-account-action="create-shared">＋ Create group workspace</button>
      <button type="button" data-account-action="join">↗ Join with invite code</button>
      ${activeWorkspace?.kind==="shared" ? `<button type="button" data-account-action="invite">♧ Share invite code</button>` : ""}
      <button type="button" class="profile-signout" data-account-action="signout">Sign out</button></div>`;
}
function syncBanner() {
  if (!syncConflict || !currentUser || !activeWorkspace) return "";
  return `<section class="sync-banner" role="alert"><div><b>Some changes are saved only on this device.</b>
      <p>Keep the draft, load the latest group copy, or deliberately replace the shared copy for everyone.</p></div>
    <div class="actions"><button type="button" class="button secondary" data-account-action="export-draft">Download draft</button>
      <button type="button" class="button secondary" data-account-action="use-cloud">Use shared version</button>
      <button type="button" class="button danger" data-account-action="replace-cloud">Replace shared version</button></div></section>`;
}
function workspaceContext() {
  if (!currentUser || !activeWorkspace) return "";
  return `<div class="workspace-context"><span class="workspace-context-mark ${activeWorkspace.kind==="shared" ? "is-shared" : ""}">${activeWorkspace.kind==="shared" ? "↗" : "◌"}</span>
    <span><small>${activeWorkspace.kind==="shared" ? "Group workspace" : "Personal workspace"}</small><b>${esc(activeWorkspace.name)}</b></span>
    <button type="button" class="button secondary" data-account-action="open-profile">Switch workspace</button></div>`;
}
function workspaceDialog(mode, inviteCode="") {
  const dialog=$("#workspace-dialog"), content=$("#workspace-dialog-content");
  const heading=mode==="join" ? "Join a group workspace" : mode==="invite" ? "Invite your research group" : mode==="create-shared" ? "Create a group workspace" : "Create a personal workspace";
  if (mode==="invite" && inviteCode) {
    content.innerHTML=`<div class="dialog-head"><div><div class="eyebrow">Shared access</div><h2>${heading}</h2></div><button class="icon-button" type="button" data-account-action="close-dialog" aria-label="Close">×</button></div>
      <p class="subtle">Anyone with this code and a ResearchRadar account can join and contribute to this workspace.</p>
      <div class="invite-code"><code>${esc(inviteCode)}</code><button type="button" class="button secondary" data-account-action="copy-invite" data-code="${esc(inviteCode)}">Copy code</button></div>
      <div class="dialog-actions"><button type="button" class="button primary" data-account-action="close-dialog">Done</button></div>`;
  } else if (mode==="join") {
    content.innerHTML=`<div class="dialog-head"><div><div class="eyebrow">Shared access</div><h2>${heading}</h2></div><button class="icon-button" type="button" data-account-action="close-dialog" aria-label="Close">×</button></div>
      <p class="subtle">Paste the invite code shared by a workspace member.</p><form id="join-workspace-form" class="stack"><label>Invite code<input name="code" required minlength="6" maxlength="20" autocomplete="off" placeholder="e.g. A1B2C3D4E5"></label><div class="dialog-actions"><button class="button secondary" type="button" data-account-action="close-dialog">Cancel</button><button class="button primary" type="submit">Join workspace</button></div></form>`;
  } else {
    const shared=mode==="create-shared";
    content.innerHTML=`<div class="dialog-head"><div><div class="eyebrow">New workspace</div><h2>${heading}</h2></div><button class="icon-button" type="button" data-account-action="close-dialog" aria-label="Close">×</button></div>
      <p class="subtle">${shared ? "Everyone who joins can add papers, documents and reports." : "A separate space for your own research and reports."}</p>
      <form id="create-workspace-form" class="stack" data-kind="${shared ? "shared" : "personal"}"><label>Workspace name<input name="name" required minlength="1" maxlength="80" placeholder="${shared ? "e.g. EV Market Research Group" : "e.g. My research"}"></label>
      <div class="dialog-actions"><button class="button secondary" type="button" data-account-action="close-dialog">Cancel</button><button class="button primary" type="submit">Create workspace</button></div></form>`;
  }
  if (!dialog.open) dialog.showModal();
}
async function activateWorkspace(workspaceId, announce=true) {
  const selected=workspaces.find(item=>item.id===workspaceId);
  if (!selected || accountSwitching) return;
  accountSwitching=true;
  try {
    const main=$("#main"); main.innerHTML='<div class="loading">Opening workspace…</div>';
    const result=await ResearchRadarAccount.loadWorkspace(selected.id);
    activeWorkspace=selected; remoteRevision=Number(result.revision || 0); syncConflict=false; localDirty=false;
    const pending=await readStore(`pending:${selected.id}`);
    if (pending) { applyState(pending); syncConflict=true; localDirty=true; }
    else applyState(result.data || {});
    await writeStore(`workspace:${selected.id}`,stateSnapshot());
    try { localStorage.setItem(`researchradar-active-${currentUser.id}`, selected.id); } catch {}
    updateAccountHeader(); render();
    if (announce) toast(pending ? `Opened ${selected.name}; a local draft needs attention` : `Opened ${selected.name}`);
  } catch(error) { toast(error.message || "Could not open this workspace."); render(); }
  finally { accountSwitching=false; }
}
async function initializeAccount() {
  accountReady=false;
  const result=await ResearchRadarAccount.init();
  accountConfigured=result.configured;
  currentUser=result.user;
  if (!accountConfigured) {
    const saved=await readStore("state"); if (saved) applyState(saved);
    accountReady=true; updateAccountHeader(); render(); return;
  }
  if (!currentUser) {
    accountReady=true; updateAccountHeader(); render(); return;
  }
  workspaces=await ResearchRadarAccount.listWorkspaces();
  let legacy=await readStore("state"), createdPersonal=false;
  if (!workspaces.length) {
    const created=await ResearchRadarAccount.createWorkspace("Personal workspace","personal");
    workspaces=await ResearchRadarAccount.listWorkspaces();
    createdPersonal=true;
    if (legacy && ((legacy.projects||[]).length || (legacy.reports||[]).length || (legacy.academic||[]).length)) {
      activeWorkspace=workspaces.find(item=>item.id===created.workspace_id) || workspaces[0];
      const result=await ResearchRadarAccount.loadWorkspace(activeWorkspace.id);
      remoteRevision=Number(result.revision || 0);
      applyState(legacy);
      remoteRevision=Number(await ResearchRadarAccount.saveWorkspace(activeWorkspace.id,stateSnapshot(),remoteRevision));
      await writeStore(`workspace:${activeWorkspace.id}`,stateSnapshot());
      toast("Your browser research was moved into your personal workspace.");
    }
  }
  if (!workspaces.length) throw new Error("No workspace is available for this account.");
  let preferred=""; try { preferred=localStorage.getItem(`researchradar-active-${currentUser.id}`) || ""; } catch {}
  const target=workspaces.find(item=>item.id===preferred) || workspaces.find(item=>item.id===activeWorkspace?.id) || workspaces[0];
  if (!(createdPersonal && activeWorkspace?.id===target.id && legacy && ((legacy.projects||[]).length || (legacy.reports||[]).length || (legacy.academic||[]).length))) {
    const loaded=await ResearchRadarAccount.loadWorkspace(target.id);
    activeWorkspace=target; remoteRevision=Number(loaded.revision || 0);
    const pending=await readStore(`pending:${target.id}`);
    if (pending) { applyState(pending); syncConflict=true; localDirty=true; }
    else applyState(loaded.data || {});
    await writeStore(`workspace:${target.id}`,stateSnapshot());
  } else activeWorkspace=target;
  accountReady=true;
  if (!syncConflict) localDirty=false;
  updateAccountHeader();
  if (location.hash.startsWith("#auth/")) location.hash="#dashboard";
  else if (!location.hash) location.hash="#home";
  render();
  clearInterval(cloudPollTimer);
  cloudPollTimer=setInterval(syncWorkspace,7000);
}
async function syncWorkspace() {
  const editing=document.activeElement?.matches("input, textarea, select") ||
    $("#workspace-dialog").open || $("#project-dialog").open || $("#delete-project-dialog").open;
  if (!accountReady || !currentUser || !activeWorkspace || document.hidden || syncBusy || syncPollBusy || localDirty || syncConflict || busy || editing) return;
  syncPollBusy=true;
  try {
    const result=await ResearchRadarAccount.loadWorkspace(activeWorkspace.id);
    if (Number(result.revision)>remoteRevision && !localDirty && !syncBusy) {
      remoteRevision=Number(result.revision); applyState(result.data || {});
      await writeStore(`workspace:${activeWorkspace.id}`,stateSnapshot());
      render();
      toast("Shared workspace updated");
    }
  } catch { /* Keep the current workspace usable if a brief network request fails. */ }
  finally { syncPollBusy=false; }
}
async function handleAccountAction(action, id, button) {
  if (action==="close-dialog") { $("#workspace-dialog").close(); return; }
  if (action==="open-profile") {
    const menu=$("#profile-menu"), profileButton=$("#profile-button");
    menu.hidden=false; profileButton.setAttribute("aria-expanded","true"); profileButton.focus(); return;
  }
  if (action==="switch") { $("#profile-menu").hidden=true; $("#profile-button").setAttribute("aria-expanded","false"); await activateWorkspace(id); return; }
  if (action==="create-personal" || action==="create-shared" || action==="join") {
    $("#profile-menu").hidden=true; $("#profile-button").setAttribute("aria-expanded","false"); workspaceDialog(action); return;
  }
  if (action==="invite") {
    $("#profile-menu").hidden=true; $("#profile-button").setAttribute("aria-expanded","false");
    try { const code=await ResearchRadarAccount.createInvite(activeWorkspace.id); workspaceDialog("invite",code); }
    catch(error) { toast(error.message); }
    return;
  }
  if (action==="copy-invite") {
    try { await navigator.clipboard.writeText(button.dataset.code); toast("Invite code copied"); }
    catch { toast(`Invite code: ${button.dataset.code}`); }
    return;
  }
  if (action==="export-draft") {
    download(new Blob([JSON.stringify({version:1,...stateSnapshot()},null,2)],{type:"application/json"}),"researchradar-local-draft.json");
    return;
  }
  if (action==="use-cloud") {
    if (!activeWorkspace) return;
    try {
      const remote=await ResearchRadarAccount.loadWorkspace(activeWorkspace.id);
      applyState(remote.data || {}); remoteRevision=Number(remote.revision || 0);
      await deleteStore(`pending:${activeWorkspace.id}`);
      await writeStore(`workspace:${activeWorkspace.id}`,stateSnapshot());
      syncConflict=false; localDirty=false; render(); toast("Loaded the latest shared workspace");
    } catch(error) { toast(error.message || "Could not load the shared workspace."); }
    return;
  }
  if (action==="replace-cloud") {
    if (!activeWorkspace || !window.confirm("Replace the latest shared workspace with this local draft? Other members will see the draft, and any newer shared changes may be overwritten.")) return;
    const id=activeWorkspace.id, snapshot=stateSnapshot();
    syncBusy=true;
    try {
      const latest=await ResearchRadarAccount.loadWorkspace(id);
      remoteRevision=Number(await ResearchRadarAccount.saveWorkspace(id,snapshot,Number(latest.revision || 0)));
      await deleteStore(`pending:${id}`); await writeStore(`workspace:${id}`,snapshot);
      syncConflict=false; localDirty=false; render(); toast("Local draft replaced the shared workspace");
    } catch(error) { toast(error.message || "Could not update the shared workspace."); }
    finally { syncBusy=false; }
    return;
  }
  if (action==="signout") {
    try { await ResearchRadarAccount.signOut(); } catch(error) { toast(error.message); }
    currentUser=null; workspaces=[]; activeWorkspace=null; remoteRevision=0; syncConflict=false; localDirty=false;
    const saved=await readStore("state"); applyState(saved || {}); updateAccountHeader(); location.hash="#home"; render(); return;
  }
}
function render() {
  const hash = location.hash.slice(1) || "home";
  const [requestedView,id] = hash.split("/");
  const view = requestedView === "overview" ? "dashboard" : requestedView;
  if (!accountReady) { $("#main").innerHTML='<div class="loading">Preparing your research workspace…</div>'; return; }
  if (currentUser && view==="auth") { location.hash="#dashboard"; return; }
  if (!currentUser && view!=="home" && view!=="auth") {
    location.hash="#auth/signin"; return;
  }
  const nav = ["project","research-desk"].includes(view) ? "workspace" : view === "report" ? "reports" : view === "academic-report" ? "academic" : view;
  document.querySelectorAll("[data-nav]").forEach(a => {
    a.classList.toggle("active",a.dataset.nav===nav);
    if (a.dataset.nav===nav) a.setAttribute("aria-current","page"); else a.removeAttribute("aria-current");
  });
  const main = $("#main");
  updateAccountHeader();
  if (view==="auth") { main.innerHTML=`<div class="enter">${authPage(id==="signup" ? "signup" : "signin")}</div>`; return; }
  if (view==="home") { main.innerHTML=`<div class="enter">${landingPage()}</div>`; return; }
  if (view === "models") { modelView(); return; }
  main.innerHTML = `<div class="enter">${syncBanner()}${workspaceContext()}${view==="dashboard" ? homePage() : view==="workspace" ? projectList() : view==="project" ? projectView(id) :
    view==="research-desk" ? researchDeskView(id) : view==="reports" ? reportsView() : view==="report" ? reportView(id) :
    view==="academic" ? academicPreview() : view==="academic-report" ? academicReport(id) : overview()}</div>`;
}
function currentProject() {
  const [view,id] = location.hash.slice(1).split("/");
  return view === "project" ? state.projects.find(p=>p.id===id) : null;
}
function download(blob, name) {
  const url = URL.createObjectURL(blob), a = document.createElement("a");
  a.href=url; a.download=name; a.click(); setTimeout(()=>URL.revokeObjectURL(url),1000);
}
async function openExample() {
  const data = await (await api("/api/example")).json();
  let project = state.projects.find(p=>p.example === true);
  let report = project && state.reports.find(r=>r.projectId===project.id && r.example===true);
  if (!project) {
    project = {...data.input.project,id:uid(),companies:data.input.companies,sources:data.input.sources,
      series:data.input.series,createdAt:new Date().toISOString(),example:true};
    state.projects.unshift(project);
  }
  if (!report) {
    report={id:uid(),projectId:project.id,report:data.report,reviews:{},createdAt:new Date().toISOString(),example:true};
    state.reports.unshift(report);
  }
  await persist();
  location.hash=`report/${report.id}`;
}
async function runAction(button) {
  const name = button.dataset.action, id = button.dataset.id;
  if (name === "academic-pdf" || name === "academic-md") { await academicAction(button); return; }
  if (name === "new-project") { $("#project-dialog").showModal(); return; }
  if (["select-research-document","remove-research-document","add-search-paper","remove-project-paper"].includes(name)) {
    try { await runResearchAction(button); } catch(error) { toast(error.message); }
    return;
  }
  if (name === "edit-project") {
    const p=state.projects.find(x=>x.id===id); if (!p) return;
    const form=$("#project-form");
    form.dataset.edit=id;
    for (const field of ["name","question","market","region","time_range"]) form.elements[field].value=p[field] || "";
    form.elements.companies.value=(p.companies || []).join(", ");
    form.elements.analysis_mode.value=projectAnalysisMode(p);
    updateProjectTypeFields();
    $("#dialog-title").textContent="Edit project";
    $("#project-dialog").showModal(); return;
  }
  if (name === "close-dialog") { $("#project-dialog").close(); return; }
  if (name === "delete-project") {
    const p=state.projects.find(x=>x.id===id); if (!p) return;
    const form=$("#delete-project-form"); form.dataset.projectId=id;
    $("#delete-project-copy").textContent=`“${p.name}” and its saved reports will be removed from this workspace${activeWorkspace?.kind==="shared" ? " for everyone in the group" : ""}.`;
    $("#delete-project-dialog").showModal(); return;
  }
  if (name === "close-delete") { $("#delete-project-dialog").close(); return; }
  if (name === "cite") {
    const detail = document.getElementById("evidence-"+id);
    if (detail) { detail.open=true; detail.scrollIntoView({behavior:"smooth",block:"center"}); }
    return;
  }
  if (name === "remove-source" || name === "remove-series") {
    const p=currentProject(); if (!p) return;
    if (name==="remove-source") {
      if (p.academicSourceIndex===Number(id)) { delete p.academicSourceIndex; delete p.academicTitle; }
      else if (p.academicSourceIndex>Number(id)) p.academicSourceIndex--;
    }
    p[name==="remove-source" ? "sources" : "series"].splice(Number(id),1);
    await persist(); render(); return;
  }
  if (name === "backup") {
    download(new Blob([JSON.stringify({version:1,...state},null,2)],{type:"application/json"}),"researchradar-workspace.json"); return;
  }
  if (busy) return;
  busy=true; button.disabled=true;
  try {
    if (name === "example") await openExample();
    if (name === "refresh-academic") {
      const saved=state.academic.find(r=>r.id===id);
      if (!saved?.document) throw new Error("The original research document is unavailable.");
      if (saved.document.documents && saved.projectId) {
        const project=state.projects.find(x=>x.id===saved.projectId);
        if (!project) throw new Error("The original project was deleted.");
        await runProjectAcademic(project,true);
      } else await academicRun(saved.document,saved.report.queries || [],saved.projectId);
    }
    if (name === "review-existing-research") {
      const saved=state.reports.find(r=>r.id===id);
      const p=saved && state.projects.find(x=>x.id===saved.projectId);
      if (!p || !p.sources.length) throw new Error("Open the original project and add its research document first.");
      await runProjectAcademic(p);
    }
    if (name === "analyze" || name === "analyze-evidence") {
      const p=state.projects.find(x=>x.id===id);
      if (!p) return;
      if (projectAnalysisMode(p)==="academic") { await runProjectAcademic(p,name==="analyze"); return; }
      if (name==="analyze-evidence") throw new Error("The evidence-only option is for research projects.");
      if (p.sources.length>12 || p.series.length>2) throw new Error("Analysis supports up to 12 sources and 2 series. Remove extra items first.");
      if (p.sources.some(s=>s.text.length>150000)) throw new Error("A source exceeds the 150,000 character limit.");
      toast("Analyzing your sources…");
      const payload={project:{name:p.name,question:p.question,market:p.market,region:p.region,time_range:p.time_range},
        companies:p.companies,sources:p.sources,series:p.series,synthetic:!!(p.example || p.synthetic)};
      const report=await (await api("/api/analyze",payload)).json();
      const saved={id:uid(),projectId:p.id,report,reviews:{},createdAt:new Date().toISOString()};
      state.reports.unshift(saved); await persist(); location.hash=`report/${saved.id}`;
    }
    if (name === "export-pdf" || name === "export-md") {
      const r=state.reports.find(x=>x.id===id); if (!r) return;
      const response=await api("/api/export/"+(name==="export-pdf" ? "pdf" : "markdown"),{report:r.report,reviews:r.reviews || {}});
      download(await response.blob(),name==="export-pdf" ? "market-report.pdf" : "market-report.md");
    }
  } catch (error) { toast(error.message); }
  finally { busy=false; button.disabled=false; }
}
document.addEventListener("click", event => {
  const accountButton=event.target.closest("[data-account-action]");
  if (accountButton) {
    event.preventDefault();
    handleAccountAction(accountButton.dataset.accountAction,accountButton.dataset.id,accountButton);
    return;
  }
  if (event.target.closest("#profile-button")) {
    const menu=$("#profile-menu"), button=$("#profile-button"), open=menu.hidden;
    menu.hidden=!open; button.setAttribute("aria-expanded",String(open)); return;
  }
  if (!event.target.closest(".profile-switcher")) {
    $("#profile-menu").hidden=true; $("#profile-button").setAttribute("aria-expanded","false");
  }
  const button=event.target.closest("[data-action]");
  if (button) runAction(button);
});
$("#workspace-dialog").addEventListener("click",event=>{
  if (event.target===$("#workspace-dialog")) $("#workspace-dialog").close();
});
$("#project-form").addEventListener("submit",async event=>{
  event.preventDefault();
  const form=event.currentTarget;
  const data=Object.fromEntries(new FormData(form));
  const companies=[...new Set(data.companies.split(",").map(x=>x.trim()).filter(Boolean))];
  if (companies.length>8 || companies.some(x=>x.length>80)) { toast("Use up to 8 company names of 80 characters each."); return; }
  let project;
  if (form.dataset.edit) {
    project=state.projects.find(x=>x.id===form.dataset.edit);
    if (!project) return;
    Object.assign(project,data,{analysisMode:data.analysis_mode,companies});
  } else {
    project={...data,id:uid(),analysisMode:data.analysis_mode,market:data.market || "General research",region:data.region || "Not specified",
      time_range:data.time_range || "Not specified",companies,sources:[],researchDocs:[],papers:[],series:[],createdAt:new Date().toISOString()};
    state.projects.unshift(project);
  }
  await persist();
  form.reset(); $("#project-dialog").close(); location.hash=`project/${project.id}`;
});
$("#delete-project-form").addEventListener("submit",async event=>{
  event.preventDefault();
  const form=event.currentTarget, id=form.dataset.projectId;
  if (!id) return;
  state.projects=state.projects.filter(p=>p.id!==id);
  state.reports=state.reports.filter(r=>r.projectId!==id);
  state.academic=state.academic.filter(r=>r.projectId!==id);
  await persist();
  $("#delete-project-dialog").close();
  if (location.hash==="#project/"+id) location.hash="#workspace";
  render(); toast("Project and its reports deleted");
});
$("#project-dialog").addEventListener("close",()=>{
  const form=$("#project-form"); form.reset(); delete form.dataset.edit;
  updateProjectTypeFields();
  $("#dialog-title").textContent="New project";
});
document.addEventListener("submit",async event=>{
  const form=event.target;
  if (form.id==="project-form") return;
  if (form.id==="auth-form") {
    event.preventDefault();
    const values=Object.fromEntries(new FormData(form)), message=$("#auth-message"), button=form.querySelector("button[type=submit]");
    if (form.dataset.mode==="signup" && values.password!==values.confirm) { message.textContent="The passwords do not match."; message.classList.add("is-error"); return; }
    button.disabled=true; message.textContent=""; message.classList.remove("is-error");
    try {
      if (form.dataset.mode==="signup") {
        const result=await ResearchRadarAccount.signUp(values.email,values.password);
        if (result.needsEmailConfirmation) {
          message.textContent="Check your email for the confirmation link. Then return here and sign in.";
          return;
        }
      } else await ResearchRadarAccount.signIn(values.email,values.password);
      await initializeAccount(); location.hash="#dashboard";
    } catch(error) {
      accountReady=true; currentUser=null; workspaces=[]; activeWorkspace=null;
      try { await ResearchRadarAccount.signOut(); } catch {}
      updateAccountHeader(); render();
      const currentMessage=$("#auth-message");
      if (currentMessage) { currentMessage.textContent=error.message || "Could not complete sign in."; currentMessage.classList.add("is-error"); }
      else toast(error.message || "Could not open the account workspace.");
    }
    finally { button.disabled=false; }
    return;
  }
  if (form.id==="create-workspace-form" || form.id==="join-workspace-form") {
    event.preventDefault();
    const button=form.querySelector("button[type=submit]"); button.disabled=true;
    try {
      let joinedId="", invite="";
      if (form.id==="create-workspace-form") {
        const result=await ResearchRadarAccount.createWorkspace(new FormData(form).get("name"),form.dataset.kind);
        joinedId=result.workspace_id; invite=result.invite_code || "";
      } else joinedId=await ResearchRadarAccount.joinWorkspace(new FormData(form).get("code"));
      workspaces=await ResearchRadarAccount.listWorkspaces();
      $("#workspace-dialog").close(); await activateWorkspace(joinedId,false);
      if (invite) workspaceDialog("invite",invite); else toast("Workspace ready");
    } catch(error) { toast(error.message || "Could not update workspace."); }
    finally { button.disabled=false; }
    return;
  }
  if (["research-doc-form","project-paper-search","project-paper-form"].includes(form.id)) {
    event.preventDefault();
    const button=form.querySelector("button[type=submit]");
    button.disabled=true;
    try { await handleProjectResearchForm(form,Object.fromEntries(new FormData(form))); }
    catch(error) { toast(error.message); }
    finally { button.disabled=false; }
    return;
  }
  if (!["source-form","series-form","search-form"].includes(form.id) && !form.matches(".claim-form")) return;
  event.preventDefault();
  const data=new FormData(form), p=currentProject(), button=form.querySelector("button[type=submit]");
  button.disabled=true;
  try {
    if (form.matches(".claim-form")) {
      const r=state.reports.find(x=>x.id===form.dataset.report);
      r.reviews ||= {}; r.reviews[form.dataset.claim]=Object.fromEntries(data); await persist(); toast("Review saved"); return;
    }
    if (!p) return;
    if (form.id==="source-form") {
      if (p.sources.length>=12) throw new Error("A project can contain up to 12 sources.");
      p.sources.push({name:String(data.get("name")).trim(),text:String(data.get("text")).trim(),reference:"document:"+uid()});
    } else if (form.id==="series-form") {
      if (p.series.length>=2) throw new Error("A project can contain up to 2 series.");
      const file=data.get("file");
      if (file.size>20000) throw new Error("CSV must be 20 KB or smaller.");
      p.series.push({name:String(data.get("name")).trim(),unit:String(data.get("unit")).trim(),csv_text:await file.text()});
    } else {
      const result=await (await api("/api/research",{query:String(data.get("query"))})).json();
      const seen=new Set(p.sources.map(s=>s.reference));
      const added=result.sources.filter(s=>!seen.has(s.reference)).slice(0,12-p.sources.length);
      p.sources.push(...added);
      toast(added.length ? `Added ${added.length} sources.` : (result.warnings?.length ? result.warnings.join(" ") : "No new abstracts found. Try different terms."));
    }
    await persist(); render();
  } catch (error) { toast(error.message); }
  finally { button.disabled=false; }
});
document.addEventListener("change",async event=>{
  if (event.target.id==="research-file" && event.target.files?.length) {
    try { await handleResearchFileUpload(event.target); }
    catch(error) { toast(error.message); event.target.value=""; }
    return;
  }
  const file=event.target.files?.[0];
  if (!file) return;
  try {
    if (event.target.id==="document-file") {
      const p=currentProject(); if (!p) return;
      if (p.sources.length>=12) throw new Error("A project can contain up to 12 sources.");
      if (file.size>2.8*1024*1024) throw new Error("Document must be 2.8 MB or smaller.");
      let source;
      if (/\.pdf$/i.test(file.name)) {
        const bytes=new Uint8Array(await file.arrayBuffer());
        let binary=""; for(let i=0;i<bytes.length;i+=8192) binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
        source=await (await api("/api/extract",{name:file.name,content_base64:btoa(binary)})).json();
      } else if (/\.(txt|md)$/i.test(file.name)) source={name:file.name,text:await file.text()};
      else throw new Error("Use a TXT, Markdown or PDF file.");
      if (!source.text.trim() || source.text.length>150000) throw new Error("Document must contain up to 150,000 characters.");
      p.sources.push({...source,reference:"document:"+uid()}); await persist(); render(); toast("Document added");
    }
    if (event.target.id==="import-file") {
      const data=JSON.parse(await file.text());
      if (data.version!==1 || !Array.isArray(data.projects) || !Array.isArray(data.reports) ||
          !data.projects.every(p=>p.id && p.name && Array.isArray(p.sources) && Array.isArray(p.series) && Array.isArray(p.companies)) ||
          !data.reports.every(r=>r.id && r.projectId && r.report?.project && Array.isArray(r.report.evidence) && r.report.intelligence))
        throw new Error("This file is not a valid ResearchRadar workspace.");
      const projectIds=new Set(state.projects.map(p=>p.id)), reportIds=new Set(state.reports.map(r=>r.id));
      state.projects.push(...data.projects.filter(p=>!projectIds.has(p.id)));
      state.reports.push(...data.reports.filter(r=>!reportIds.has(r.id)));
      if (Array.isArray(data.academic)) {
        const academicIds=new Set(state.academic.map(r=>r.id));
        state.academic.push(...data.academic.filter(r=>r.id && r.document && r.report?.profile &&
          Array.isArray(r.report.papers) && Array.isArray(r.report.comparisons) && !academicIds.has(r.id)));
      }
      await persist(); render(); toast("Workspace imported");
    }
  } catch (error) { toast(error.message); }
  finally { event.target.value=""; }
});
window.addEventListener("hashchange",()=>{ render(); window.scrollTo(0,0); });
(async()=>{
  try {
    database=await Promise.race([openStore(), new Promise((_, reject) =>
      setTimeout(()=>reject(new Error("Browser storage is unavailable.")), 5000))]);
    const local=await readStore("state");
    if (local) {
      applyState(local);
      let repaired=false;
      for (const project of state.projects) {
        if (typeof project.id!=="string" || !project.id.trim()) { project.id=uid(); repaired=true; }
      }
      if (repaired) await writeStore("state",stateSnapshot());
    }
    await initializeAccount();
  } catch(error) {
    accountReady=true; currentUser=null; workspaces=[]; activeWorkspace=null;
    updateAccountHeader(); render();
    toast(error.message || "Browser storage is unavailable. Changes may not be saved.");
  }
})();

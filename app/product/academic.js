// Academic review uses the shared workspace, theme and API helpers in app.js.
let academicDraft = {title:"", question:"", text:"", queries:[], profile:null};
const academicFields = ["title","question","text"];

function academicSourceScore(source) {
  const text=String(source?.text || "").slice(0,150000);
  const signals=[/\babstract\b/i,/\bmethodology\b/i,/\bliterature review\b/i,
    /\b(?:research objectives?|proposed (?:system|method|approach))\b/i,/\bconclusions?\b/i,
    /\b(?:YOLOv?\d*|DeepSORT|LSTM|CNN|XGBoost)\b/i];
  return signals.filter(pattern=>pattern.test(text)).length +
    (/\b(?:thesis|dissertation|project.report)\b/i.test(source?.name || "") ? 1 : 0);
}
function academicSourceIndex(project) {
  if (Number.isInteger(project.academicSourceIndex) && project.sources[project.academicSourceIndex])
    return project.academicSourceIndex;
  return project.sources.reduce((best,source,i)=>academicSourceScore(source)>academicSourceScore(project.sources[best]) ? i : best,0);
}
function projectAnalysisMode(project) {
  if (project.analysisMode && project.analysisMode!=="auto") return project.analysisMode;
  return project.sources.some(s=>academicSourceScore(s)>=2) ? "academic" : "market";
}
function academicSourceTitle(source, fallback="Research document") {
  const name=String(source?.name || "").replace(/\.(pdf|txt|md)$/i,"")
    .replace(/[_-]+/g," ").replace(/^(?:[A-Z0-9]+\s+)?(?:project\s+)?report\s+/i,"").trim();
  const titleMatch=String(source?.text || "").slice(0,12000)
    .match(/\b[A-Z][A-Za-z0-9]+(?:[ \t]+(?:[A-Z][A-Za-z0-9]+|and|of|for|in)){3,16}/g);
  const candidate=(titleMatch || []).find(t=>/\b(?:prediction|analysis|intelligence|classification|detection)\b/i.test(t) && t.length<=150);
  return (candidate || name || fallback).slice(0,200);
}
function projectResearchDocuments(project) {
  return [
    ...(project.sources || []).map((source,index)=>({...source,key:"s:"+index,legacy:true})),
    ...(project.researchDocs || []).map(source=>({...source,key:"r:"+source.id,legacy:false}))
  ];
}
function projectAcademicPanel(project) {
  const resolved=projectAnalysisMode(project);
  const selector=`<label>Analysis type<select id="project-analysis-mode">
      <option value="academic" ${resolved==="academic" ? "selected" : ""}>Research and literature review</option>
      <option value="market" ${resolved==="market" ? "selected" : ""}>Market analysis</option>
    </select></label>`;
  if (resolved==="market") return `<section class="panel project-setup"><div class="eyebrow">Project settings</div>
    <div class="project-config-grid">${selector}<p class="subtle">Add market sources and run an evidence based market analysis below.</p></div></section>`;
  const documents=projectResearchDocuments(project);
  const papers=project.papers || [];
  const results=project.paperSearchResults || [];
  return `<section class="project-hub">
    <section class="panel project-setup"><div class="eyebrow">Research project</div><h2>Project settings</h2>
      <div class="project-config-grid">
        ${selector}
        <label>Research title<input id="project-academic-title" maxlength="200"
          value="${esc(project.academicTitle || (documents.length ? academicSourceTitle(documents[0],project.name) : project.name))}"></label>
        <label class="project-question-field">Research question<input id="project-academic-question" maxlength="500"
          value="${esc(project.academicQuestion ?? project.question.slice(0,500))}"></label>
      </div>
      <p class="subtle">Add several research documents, findings and papers. Every document marked Included is reviewed together.</p>
      <div class="actions">
        <a class="button primary" href="#research-desk/${esc(project.id)}">Open research desk</a>
        <button class="button secondary" data-action="analyze-evidence" data-id="${esc(project.id)}">Search and compare evidence</button>
      </div>
      <details class="ai-options"><summary>Optional browser AI synthesis</summary>
        <button class="button secondary research-generate" data-action="analyze" data-id="${esc(project.id)}">${icon("spark")} Generate AI report</button>
        <p class="ai-model-note">First use downloads about 880 MB and needs WebGPU in Chrome or Edge. Generation can take several minutes. Evidence reports work immediately without the model.</p>
      </details>
    </section>
    <div class="project-hub-grid">
      <section class="panel resource-panel"><div class="resource-heading"><div><div class="eyebrow">01 · Your evidence</div><h2>Research documents</h2>
        <p class="subtle">Upload several reports or add findings one at a time.</p></div><span class="resource-count">${documents.length}</span></div>
        <label class="upload-area research-upload">Upload multiple documents
          <input id="research-file" type="file" accept=".pdf,.txt,.md" multiple></label>
        <form id="research-doc-form" class="research-entry-form">
          <label>Finding title<input name="title" required maxlength="200" placeholder="e.g. Dataset limitation or result"></label>
          <label>Finding or passage<textarea name="text" required maxlength="30000" rows="4"
            placeholder="Add a research finding, limitation, method detail or additional evidence."></textarea></label>
          <button class="button secondary" type="submit">Add finding</button>
        </form>
        <div class="resource-list">${documents.map(d=>`<article class="resource-item">
          <div class="resource-item-main"><span class="resource-type-chip">${d.legacy ? "Project source" : "Added finding"}</span>
            <b>${esc(d.name)}</b><span class="subtle">${d.text.length.toLocaleString()} characters</span></div>
          <div class="resource-item-actions"><span class="tag tag-academic">Included</span>
            <button class="button ghost" data-action="remove-research-document" data-id="${esc(d.key)}" type="button">Remove</button></div>
        </article>`).join("") || '<p class="empty-inline">Add the main report and supporting findings here.</p>'}</div>
      </section>
      <section class="panel resource-panel"><div class="resource-heading"><div><div class="eyebrow">02 · Related literature</div><h2>Research papers</h2>
        <p class="subtle">Search scholarly indexes or add the papers you found.</p></div><span class="resource-count">${papers.length}</span></div>
        <form id="project-paper-search" class="paper-search-form">
          <label>Search topic<input name="query" required minlength="4" maxlength="200" value="${esc(project.paperQuery || project.name)}"
            placeholder="Keywords, topic or research method"></label>
          <button class="button secondary" type="submit">${icon("search")} Find papers</button>
        </form>
        ${project.paperSearchWarnings?.length ? `<p class="tag warn">${esc(project.paperSearchWarnings.join(" "))}</p>` : ""}
        ${results.length ? `<div class="paper-search-results"><h3>Search results</h3>
          ${results.map((paper,index)=>`<article class="search-result"><b>${esc(paper.title)}</b>
            <span class="subtle">${esc(paper.year || "Year not supplied")} · ${esc(paper.provider)}</span>
            ${paper.abstract ? `<details><summary>Abstract</summary><p>${esc(paper.abstract)}</p></details>` : ""}
            <button class="button secondary" type="button" data-action="add-search-paper" data-index="${index}">Add to project</button>
          </article>`).join("")}</div>` : ""}
        <form id="project-paper-form" class="research-entry-form">
          <label>Paper title<input name="title" required maxlength="500"></label>
          <div class="form-grid"><label>Year<input name="year" type="number" min="1800" max="2200" placeholder="2025"></label>
            <label>DOI or source URL<input name="url" maxlength="1000" placeholder="https://doi.org/..."></label></div>
          <label>Abstract<textarea name="abstract" maxlength="5000" rows="3"></textarea></label>
          <label>Full paper text or notes <span class="optional">Optional</span><textarea name="full_text" maxlength="150000" rows="5"
            placeholder="Paste available paper text for a deeper methods and scope comparison."></textarea></label>
          <button class="button secondary" type="submit">Add paper</button>
        </form>
        <div class="resource-list">${papers.map((paper,index)=>`<article class="resource-item paper-resource">
          <div class="resource-item-main"><span class="resource-type-chip">Paper ${paper.year || ""}</span><b>${esc(paper.title)}</b>
            <span class="subtle">${esc(paper.provider || "User supplied")}</span>
            ${paper.abstract ? `<details><summary>Abstract or notes</summary><p>${esc(paper.abstract)}</p></details>` : ""}
            ${paper.full_text ? `<details><summary>Full text supplied</summary><p class="abstract-text">${esc(paper.full_text)}</p></details>` : ""}</div>
          <button class="button ghost" type="button" data-action="remove-project-paper" data-index="${index}">Remove</button>
        </article>`).join("") || '<p class="empty-inline">No papers added. Search a topic above to find related papers.</p>'}</div>
      </section>
    </div>
    ${projectRecentReports(project)}</section>`;
}
function projectRecentReports(project) {
  const reports=state.academic.filter(r=>r.projectId===project.id);
  return `<section class="panel project-reports-panel"><div class="resource-heading"><div><div class="eyebrow">03 · Results</div><h2>Project reports</h2>
    <p class="subtle">Completed comparisons from this project.</p></div></div>
    ${reports.length ? reports.map(r=>`<a class="project-report-row" href="#academic-report/${esc(r.id)}">
      <span class="report-color-dot" aria-hidden="true"></span><span><b>${esc(r.report.profile.title)}</b>
      <span class="subtle">${date(r.createdAt)} · ${r.report.papers.length} papers · ${r.report.ai_analysis ? "AI synthesis" : "Evidence report"}</span></span>
      <span class="report-row-arrow">Open →</span></a>`).join("") : '<p class="empty-inline">Your first generated report will appear here.</p>'}</section>`;
}
function legacyAcademicNotice(saved) {
  const project=state.projects.find(p=>p.id===saved.projectId);
  if (!project || !project.sources.length) return "";
  return `<section class="panel section analysis-settings"><div class="eyebrow">Academic research</div>
    <h2>Compare this research with published papers</h2>
    <p>This report contains market checks. Create an academic review from the document already saved in this project.</p>
    <div class="actions">${action("Create academic review","review-existing-research","search","primary",saved.id)}
    <a class="button secondary" href="#project/${esc(project.id)}">Open project</a></div></section>`;
}
async function runProjectAcademic(project, withAI=true, search=true, selectedPapers=null) {
  const documents=projectResearchDocuments(project);
  if (!documents.length) throw new Error("Add a research document or finding before generating a report.");
  const total=documents.reduce((n,d)=>n+d.text.trim().length,0);
  if (total<40) throw new Error("Your included research text must contain at least 40 characters.");
  if (total>150000) throw new Error("Combined research text must be at most 150,000 characters.");
  const papers=selectedPapers || project.papers || [];
  if (papers.length>12) throw new Error("A project can compare up to 12 papers at a time.");
  if (!search && !papers.length) throw new Error("Select at least one saved paper to compare.");
  const payload={title:(project.academicTitle || academicSourceTitle(documents[0],project.name)).slice(0,200),
    question:(project.academicQuestion ?? project.question.slice(0,500)),
    documents:documents.map(d=>({title:String(d.name || "Research finding").slice(0,200),text:d.text.trim()})),
    papers:papers.map(p=>({...p,full_text:String(p.full_text || "").slice(0,150000)})),search};
  if (new TextEncoder().encode(JSON.stringify(payload)).byteLength>3_800_000)
    throw new Error("Combined research and paper text is too large for one report. Remove some full text and try again.");
  academicWorkStatus("Profiling your documents and searching scholarly indexes…");
  try {
    const report=await (await api("/api/academic/project-review",payload)).json();
    if (withAI) {
      const engine=await loadResearchEngine(message=>academicWorkStatus(message || "Loading browser AI…"));
      report.ai_analysis=await synthesizeResearch(report,engine,message=>academicWorkStatus(message));
    }
    const saved={id:uid(),createdAt:new Date().toISOString(),document:payload,report,projectId:project.id};
    state.academic.unshift(saved);
    await persist();
    location.hash="academic-report/"+saved.id;
  } finally { academicWorkStatus(""); }
}

async function handleProjectResearchForm(form, fields) {
  const project=currentProject();
  if (!project) throw new Error("Open a research project first.");
  if (form.id==="research-doc-form") {
    project.researchDocs ||= [];
    if (projectResearchDocuments(project).length>=12) throw new Error("Add up to 12 research documents or findings per project.");
    const title=String(fields.title || "").trim(), text=String(fields.text || "").trim();
    if (text.length<40) throw new Error("A finding must contain at least 40 characters.");
    const key=uid();
    project.researchDocs.push({id:key,name:title,text,reference:"finding:"+key,createdAt:new Date().toISOString()});
    project.primaryResearchKey ||= "r:"+key;
    form.reset();
    toast("Finding added to this project");
  } else if (form.id==="project-paper-search") {
    project.paperQuery=String(fields.query || "").trim();
    academicWorkStatus("Searching Crossref and OpenAlex…");
    try {
      const result=await (await api("/api/academic/search",{query:project.paperQuery})).json();
      project.paperSearchResults=result.papers || [];
      project.paperSearchWarnings=result.warnings || [];
      toast(project.paperSearchResults.length ? `${project.paperSearchResults.length} papers found.` : "No papers found. Try different keywords.");
    } finally { academicWorkStatus(""); }
  } else if (form.id==="project-paper-form") {
    project.papers ||= [];
    if (project.papers.length>=12) throw new Error("A project can compare up to 12 papers at a time.");
    const source=String(fields.url || "").trim(), isDoi=!!source && !/^https?:\/\//i.test(source);
    const doi=isDoi ? source.replace(/^doi:\s*/i,"") : "";
    project.papers.push({id:uid(),title:String(fields.title || "").trim(),url:isDoi ? "https://doi.org/"+doi : source,doi,
      year:Number(fields.year) || null,abstract:String(fields.abstract || "").trim(),full_text:String(fields.full_text || "").trim(),
      authors:[],provider:"User supplied"});
    form.reset();
    toast("Paper added to this project");
  }
  await persist(); render();
}
async function handleResearchFileUpload(input) {
  const project=currentProject();
  if (!project) return;
  project.researchDocs ||= [];
  const files=[...input.files || []];
  const initialLength=project.researchDocs.length, initialPrimary=project.primaryResearchKey;
  try {
    if (projectResearchDocuments(project).length+files.length>12) throw new Error("A project can contain up to 12 research documents or findings.");
    for (const file of files) {
      if (file.size>2.8*1024*1024) throw new Error(`${file.name} is larger than 2.8 MB.`);
      let text;
      if (/\.pdf$/i.test(file.name)) {
        const bytes=new Uint8Array(await file.arrayBuffer());
        let binary=""; for(let i=0;i<bytes.length;i+=8192) binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
        text=(await (await api("/api/extract",{name:file.name,content_base64:btoa(binary)})).json()).text;
      } else if (/\.(txt|md)$/i.test(file.name)) text=await file.text();
      else throw new Error("Use PDF, TXT or Markdown research documents.");
      if (!text.trim()) throw new Error(`${file.name} has no selectable text.`);
      if (text.length>150000) throw new Error(`${file.name} exceeds 150,000 characters.`);
      const key=uid();
      project.researchDocs.push({id:key,name:file.name,text,reference:"document:"+key,createdAt:new Date().toISOString()});
      project.primaryResearchKey ||= "r:"+key;
    }
    await persist(); render();
    toast(`${files.length} document${files.length===1 ? "" : "s"} added`);
  } catch(error) {
    project.researchDocs.splice(initialLength);
    project.primaryResearchKey=initialPrimary;
    throw error;
  } finally { input.value=""; }
}
async function runResearchAction(button) {
  const project=currentProject();
  if (!project) return;
  const key=button.dataset.id;
  if (button.dataset.action==="select-research-document") project.primaryResearchKey=key;
  if (button.dataset.action==="remove-research-document") {
    if (key.startsWith("r:")) project.researchDocs=(project.researchDocs || []).filter(d=>"r:"+d.id!==key);
    else if (key.startsWith("s:")) project.sources.splice(Number(key.slice(2)),1);
    if (project.primaryResearchKey===key) delete project.primaryResearchKey;
  }
  if (button.dataset.action==="add-search-paper") {
    const paper=project.paperSearchResults?.[Number(button.dataset.index)];
    if (!paper) return;
    project.papers ||= [];
    if (project.papers.length>=12) throw new Error("A project can compare up to 12 papers at a time.");
    if (project.papers.some(p=>p.doi && p.doi===paper.doi || p.url && p.url===paper.url)) return toast("That paper is already in the project.");
    project.papers.push({...paper,id:uid(),full_text:""});
    toast("Paper added to this project");
  }
  if (button.dataset.action==="remove-project-paper") project.papers?.splice(Number(button.dataset.index),1);
  await persist(); render();
}

function academicInput() {
  return {title:academicDraft.title.trim(), question:academicDraft.question.trim(), text:academicDraft.text.trim()};
}
function academicValid() {
  const d=academicInput();
  if (!d.title || d.text.length<40) throw new Error("Enter a title and at least 40 characters of research text.");
  if (d.text.length>150000) throw new Error("Research text must be at most 150,000 characters.");
  return d;
}
function academicHome() {
  const d=academicDraft;
  return `${pageHeading("Literature research","Academic review","Compare your research with related scholarly papers and investigate possible gaps.")}` +
    `<div class="academic-banner"><div><div class="eyebrow">Research workflow</div><h2>From your report to related literature</h2>
      <p>Upload or paste your research, review the search terms, and inspect the evidence behind each comparison.</p></div>
      <div class="academic-orbit" aria-hidden="true"><span>◎</span><span>⌕</span><span>▤</span></div></div>` +
    `<section class="section split"><div class="panel"><div class="eyebrow">01 · Your research</div><h2>Research document</h2>
      <form id="academic-form" class="academic-form">
        <label>Research title<input name="title" required maxlength="200" value="${esc(d.title)}" placeholder="e.g. Traffic Scene Intelligence and Congestion Clearance Prediction"></label>
        <label>Research question <span class="optional">Optional</span><input name="question" maxlength="500" value="${esc(d.question)}" placeholder="What does your research investigate?"></label>
        <label class="upload-area">Upload a PDF, TXT or Markdown file<input id="academic-file" type="file" accept=".pdf,.txt,.md"></label>
        <label>Research text<textarea name="text" required minlength="40" maxlength="150000" rows="10" placeholder="Paste your abstract, objectives, methodology and conclusion here.">${esc(d.text)}</textarea></label>
        <p class="subtle">PDFs need selectable text and must be under 2.8 MB. Document text is sent to this app for analysis. The title, question and generated keywords may be sent as scholarly search terms. Preview the terms to edit them first.</p>
        <div class="actions"><button class="button primary" type="submit" value="search">${icon("search")} Review and search</button>
          <button class="button secondary" type="submit" value="preview">Preview search terms</button></div>
      </form></div>
      <div class="stack"><div class="panel"><div class="eyebrow">How it works</div><div class="steps">
        ${[["Extract the research profile","Identify objectives, methods and scope from your text."],
           ["Search scholarly indexes","Find related records from Crossref and OpenAlex when available."],
           ["Inspect the comparison","Review shared methods, possible gaps and future work."],
           ["Export the review","Download a PDF or Markdown report with source links."]].map(([a,b],i)=>
           `<div class="step-row"><span class="step-num">${i+1}</span><div><b>${a}</b><p>${b}</p></div></div>`).join("")}
      </div></div>
      <div class="panel"><h2>Saved reviews</h2>
        ${state.academic.length ? state.academic.map(r=>`<div class="list-row"><div><a href="#academic-report/${esc(r.id)}">${esc(r.report.profile.title)}</a><p class="subtle">${date(r.createdAt)} · ${r.report.papers.length} papers</p></div></div>`).join("") :
          '<p class="subtle">Completed reviews are saved in this browser.</p>'}
      </div></div></section>`;
}
function academicProfilePanel(p) {
  const evidence=(label,rows)=>`<div class="profile-section"><h3>${label}</h3>
    ${rows.length ? rows.map(r=>`<p class="evidence-quote"><span class="tag">${esc(r.section)}</span> ${esc(r.text)}</p>`).join("") :
      '<p class="subtle">No matching passage extracted. Add more detail to your document.</p>'}</div>`;
  return `<div class="panel"><div class="eyebrow">Research profile</div><h2>What your document says</h2>
    ${evidence("Objectives",p.objectives)}
    <div class="profile-section"><h3>Detected methods</h3><div class="tags">${p.methods.map(m=>`<span class="tag">${esc(m)}</span>`).join("") || '<span class="subtle">No named methods detected.</span>'}</div></div>
    ${evidence("Method evidence",p.method_evidence)}
    ${evidence("Scope",p.scope)}
    ${evidence("Proposed contributions",p.contributions)}
    ${p.future_work?.length ? evidence("Future work in your document",p.future_work) : ""}
  </div>`;
}
function academicPreview() {
  const p=academicDraft.profile;
  return academicHome() + (p ? `<section id="academic-preview" class="section split">${academicProfilePanel(p)}
    <div class="panel"><div class="eyebrow">02 · Search</div><h2>Review search terms</h2>
    <p class="subtle">Edit each query before searching public scholarly indexes. One query per line, up to three.</p>
    <form id="academic-search-form" class="academic-form">
      <label>Search queries<textarea name="queries" required rows="5" maxlength="603">${esc(academicDraft.queries.join("\n"))}</textarea></label>
      <button class="button primary" type="submit">${icon("search")} Search and compare</button>
    </form></div></section>` : "");
}

function academicWorkStatus(message) {
  const status=$("#work-status");
  if (!status) return;
  $("#work-message").textContent=message || "";
  status.hidden=!message;
}
async function academicRun(data, queries, projectId) {
  academicWorkStatus("Searching scholarly indexes and comparing evidence…");
  try {
    const report=await (await api("/api/academic/review",{...data,queries})).json();
    const saved={id:uid(),createdAt:new Date().toISOString(),document:data,report,projectId};
    state.academic.unshift(saved);
    await persist();
    location.hash="academic-report/"+saved.id;
  } finally { academicWorkStatus(""); }
}
async function academicAction(button) {
  const saved=state.academic.find(r=>r.id===button.dataset.id);
  if (!saved) return;
  button.disabled=true;
  try {
    const format=button.dataset.action==="academic-pdf" ? "pdf" : "markdown";
    const response=await api("/api/academic/export/"+format,{report:saved.report});
    download(await response.blob(),"academic-review."+(format==="pdf" ? "pdf" : "md"));
  } catch(error) { toast(error.message); }
  finally { button.disabled=false; }
}
document.addEventListener("input",event=>{
  const form=event.target.closest("#academic-form");
  if (form && academicFields.includes(event.target.name)) {
    academicDraft[event.target.name]=event.target.value;
    academicDraft.profile=null;
    $("#academic-preview")?.remove();
  }
  if (event.target.closest("#academic-search-form") && event.target.name==="queries")
    academicDraft.queries=event.target.value.split("\n");
});
document.addEventListener("change",async event=>{
  const field=event.target;
  if (!["project-analysis-mode","project-academic-source","project-academic-title","project-academic-question"].includes(field.id)) return;
  const project=currentProject();
  if (!project) return;
  if (field.id==="project-analysis-mode") project.analysisMode=field.value;
  if (field.id==="project-academic-source") {
    project.academicSourceIndex=Number(field.value);
    delete project.academicTitle;
  }
  if (field.id==="project-academic-title") project.academicTitle=field.value.trim().slice(0,200);
  if (field.id==="project-academic-question") project.academicQuestion=field.value.trim().slice(0,500);
  await persist();
  if (field.id==="project-analysis-mode" || field.id==="project-academic-source") render();
});
document.addEventListener("change",async event=>{
  if (event.target.id!=="academic-file" || !event.target.files?.[0]) return;
  const file=event.target.files[0];
  try {
    if (file.size>2.8*1024*1024) throw new Error("File must be 2.8 MB or smaller.");
    let text;
    if (/\.pdf$/i.test(file.name)) {
      const bytes=new Uint8Array(await file.arrayBuffer());
      let binary="";
      for(let i=0;i<bytes.length;i+=8192) binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
      toast("Extracting PDF text…");
      text=(await (await api("/api/extract",{name:file.name,content_base64:btoa(binary)})).json()).text;
    } else if (/\.(txt|md)$/i.test(file.name)) text=await file.text();
    else throw new Error("Use a PDF, TXT or Markdown file.");
    if (!text.trim() || text.length>150000) throw new Error("The document must contain up to 150,000 characters.");
    academicDraft.text=text;
    if (!academicDraft.title) academicDraft.title=file.name.replace(/\.[^.]+$/,"").replace(/[_-]+/g," ");
    academicDraft.profile=null;
    $("#academic-preview")?.remove();
    const form=$("#academic-form");
    if (form) { form.elements.text.value=text; form.elements.title.value=academicDraft.title; }
    toast("Research document loaded");
  } catch(error) { toast(error.message); }
  finally { event.target.value=""; }
});
document.addEventListener("submit",async event=>{
  const form=event.target;
  if (!["academic-form","academic-search-form","academic-manual-form"].includes(form.id)) return;
  event.preventDefault();
  const button=event.submitter || form.querySelector("button[type=submit]");
  button.disabled=true;
  try {
    const fields=Object.fromEntries(new FormData(form));
    if (form.id==="academic-form") {
      for (const field of academicFields) academicDraft[field]=String(fields[field] || "");
      const data=academicValid();
      if (event.submitter?.value==="preview") {
        academicDraft.profile=await (await api("/api/academic/profile",data)).json();
        academicDraft.queries=academicDraft.profile.queries;
        render(); document.querySelector("#academic-search-form")?.scrollIntoView({behavior:"smooth"});
      } else await academicRun(data,[]);
    } else if (form.id==="academic-search-form") {
      const queries=String(fields.queries).split("\n").map(x=>x.trim()).filter(Boolean);
      if (!queries.length || queries.length>3 || queries.some(q=>q.length>200)) throw new Error("Use one to three queries, each up to 200 characters.");
      await academicRun(academicValid(),queries);
    } else {
      const saved=state.academic.find(r=>r.id===form.dataset.id);
      if (!saved) return;
      const papers=[...saved.report.papers.map(p=>({title:p.title,url:p.url,doi:p.doi,year:p.year,authors:p.authors,abstract:p.abstract,provider:p.provider})),
        {title:fields.title,url:fields.url,abstract:fields.abstract,provider:"User supplied"}];
      if (papers.length>20) throw new Error("Too many papers.");
      const report=await (await api("/api/academic/compare",{...saved.document,papers})).json();
      report.queries=saved.report.queries;
      report.warnings=[...new Set([...saved.report.warnings,...report.warnings])];
      saved.report=report; await persist(); render(); toast("Paper compared");
    }
  } catch(error) { toast(error.message); }
  finally { button.disabled=false; }
});

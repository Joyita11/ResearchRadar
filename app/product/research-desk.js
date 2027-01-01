// Project-owned research notes and manuscript. All edits are saved with the workspace.
const deskSections = [
  ["abstract","Abstract"],["intro","Introduction"],["related","Related work"],
  ["methods","Methodology"],["results","Results"],["discussion","Discussion"],
  ["limitations","Limitations and threats to validity"],["conclusion","Conclusion"]
];
const deskStances = ["Similar","Different","Partly overlapping","Unclear"];
const deskSearchResults = new Map();
let deskCitationTarget = "related";

function deskProject(id) { return state.projects.find(p=>p.id===id); }
function deskPaperIdentity(p) {
  const doi=String(p.doi || p.url || "").match(/10\.\d{4,9}\/[^\s?#]+/i)?.[0];
  return doi ? "doi:"+doi.toLowerCase().replace(/[.,;]+$/,"") :
    "title:"+String(p.title || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu," ").trim();
}
function deskAddPaper(desk,paper) {
  if (!paper?.title) return null;
  const identity=deskPaperIdentity(paper);
  const existing=desk.papers.find(p=>deskPaperIdentity(p)===identity ||
    String(p.title).trim().toLowerCase()===String(paper.title).trim().toLowerCase());
  if (existing) {
    if (!existing.abstract && paper.abstract) existing.abstract=String(paper.abstract).slice(0,5000);
    return existing;
  }
  const number=Math.max(desk.nextReference || 1,Math.max(0,...desk.papers.map(p=>Number(p.key.slice(1)) || 0))+1);
  const key="R"+number;
  desk.nextReference=number+1;
  const saved={key,title:String(paper.title).slice(0,500),authors:(paper.authors || []).slice(0,12),
    year:paper.year || null,doi:String(paper.doi || "").slice(0,300),url:String(paper.url || "").slice(0,1000),
    abstract:String(paper.abstract || "").slice(0,5000),full_text:String(paper.full_text || "").slice(0,150000),
    provider:paper.provider || "User supplied"};
  desk.papers.push(saved);
  if (desk.compareKeys && desk.compareKeys.length<12) desk.compareKeys.push(key);
  return saved;
}
function deskLatestReport(project) {
  return state.academic.find(r=>r.projectId===project.id)?.report || null;
}
function deskFor(project) {
  if (!project.researchDesk) {
    project.researchDesk={papers:[],claims:[],searchLog:[],draft:{title:project.academicTitle || project.name}};
    for (const paper of [...(project.papers || []),...(deskLatestReport(project)?.papers || [])]) deskAddPaper(project.researchDesk,paper);
    // Save once when the desk is first opened, including the reference keys.
    void deskPersist().catch(e=>toast(e.message || "Could not save the research desk."));
  }
  const d=project.researchDesk;
  d.papers ||= []; d.claims ||= []; d.searchLog ||= []; d.draft ||= {};
  d.protocol ||= {}; d.experiments ||= [];
  d.compareKeys ||= d.papers.slice(0,12).map(p=>p.key);
  return d;
}
function deskPaperLabel(p) { return p.key+" · "+p.title; }
function deskPaperOptions(d) {
  return d.papers.map(p=>`<option value="${esc(p.key)}">${esc(deskPaperLabel(p))}</option>`).join("");
}
// Rank passages for inspection using shared terms. This does not establish novelty.
function deskTerms(text) {
  const stop=new Set("the and for with from this that these those into using used use are was were has have will can our their its project research study paper system approach method methods based proposed analysis model models data results report introduction abstract objectives objective aim through between also more than each".split(" "));
  return new Set((String(text || "").toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []).filter(t=>!stop.has(t)));
}
function deskCandidates(claim,papers) {
  const query=deskTerms(claim.text), linked=new Set((claim.evidence || []).map(e=>e.paperKey));
  if (query.size<2) return [];
  return papers.filter(p=>!linked.has(p.key) && (p.full_text || p.abstract)).map(p=>{
    const passages=String(p.full_text || p.abstract).slice(0,30000).split(/(?<=[.!?])\s+|[\r\n]+/).filter(Boolean);
    const ranked=passages.map(text=>({text,overlap:[...deskTerms(text)].filter(t=>query.has(t)).length}))
      .sort((a,b)=>b.overlap-a.overlap);
    return {paper:p,quote:ranked[0]?.text.slice(0,3000) || "",overlap:ranked[0]?.overlap || 0};
  }).filter(c=>c.overlap>=2).sort((a,b)=>b.overlap-a.overlap).slice(0,3);
}
function researchDeskView(id) {
  const project=deskProject(id);
  if (!project) return empty("Project unavailable","Return to the workspace to choose a project.","folder");
  const d=deskFor(project), latest=deskLatestReport(project), found=deskSearchResults.get(id) || [];
  const claims=d.claims.map(c=>`<article class="desk-claim">
    <div class="desk-row"><span class="tag">Claim ${esc(c.key)}</span>
      <button class="button ghost" type="button" data-desk-action="remove-claim" data-key="${esc(c.key)}">Remove claim</button></div>
    <h3>${esc(c.text)}</h3><p class="subtle">Assessment · ${esc(c.status || "Needs review")}</p>
    <details><summary>Edit contribution</summary><form class="desk-form" data-desk-form="edit-claim" data-key="${esc(c.key)}">
      <label>Contribution<textarea name="text" required rows="3" maxlength="3000">${esc(c.text)}</textarea></label>
      <button class="button secondary" type="submit">Update contribution</button></form></details>
    ${deskCandidates(c,d.papers).length ? `<details class="desk-suggestions"><summary>Suggested passages to inspect</summary>
      <p class="subtle">Ranked by shared words in available source text. Verify the passage and relationship yourself.</p>
      ${deskCandidates(c,d.papers).map(s=>`<div class="desk-evidence"><b>${esc(deskPaperLabel(s.paper))}</b>
        <p>${esc(s.quote)}</p><button class="button secondary" type="button" data-desk-action="link-suggestion"
          data-key="${esc(c.key)}" data-paper="${esc(s.paper.key)}">Link for review</button></div>`).join("")}</details>` : ""}
    ${(c.evidence || []).map((e,i)=>`<div class="desk-evidence">
      <div class="desk-row"><b>${esc(e.paperKey)} · ${esc(e.stance)}</b>
        <button class="button ghost" type="button" data-desk-action="remove-evidence" data-key="${esc(c.key)}" data-index="${i}">Remove</button></div>
      <p>${esc(e.quote)}</p><p class="subtle">Location · ${esc(e.location || "Not recorded")}</p>
      <details><summary>Edit evidence</summary><form class="desk-form" data-desk-form="edit-evidence" data-key="${esc(c.key)}" data-index="${i}">
        <label>Relationship<select name="stance">${deskStances.map(s=>`<option ${s===e.stance ? "selected" : ""}>${esc(s)}</option>`).join("")}</select></label>
        <label>Passage or evidence note<textarea name="quote" required rows="3" maxlength="3000">${esc(e.quote)}</textarea></label>
        <label>Location<input name="location" maxlength="200" value="${esc(e.location)}"></label>
        <button class="button secondary" type="submit">Update evidence</button></form></details>
    </div>`).join("") || '<p class="subtle">No prior-art evidence linked yet.</p>'}
    ${d.papers.length ? `<form class="desk-form" data-desk-form="evidence" data-key="${esc(c.key)}">
      <label>Prior work<select name="paperKey" required>${deskPaperOptions(d)}</select></label>
      <label>Relationship<select name="stance">${deskStances.map(s=>`<option>${esc(s)}</option>`).join("")}</select></label>
      <label>Supporting passage or your evidence note<textarea name="quote" required rows="3" maxlength="3000"></textarea></label>
      <label>Page, section or figure<input name="location" maxlength="200" placeholder="e.g. Section 3, p. 5"></label>
      <button class="button secondary" type="submit">Link evidence</button></form>` : ""}
    <form class="desk-form" data-desk-form="assessment" data-key="${esc(c.key)}">
      <label>Review status<select name="status">${["Needs review","Possible distinction","Overlaps prior work","Insufficient evidence"].map(s=>`<option ${c.status===s ? "selected" : ""}>${s}</option>`).join("")}</select></label>
      <label>Assessment and reasoning<textarea name="reason" rows="2" maxlength="3000">${esc(c.reason || "")}</textarea></label>
      <button class="button secondary" type="submit">Save assessment</button></form>
  </article>`).join("");
  return `<p><a href="#project/${esc(id)}">← Back to project</a></p>
    ${pageHeading("Research workspace","Research desk",project.name)}
    <div class="desk-intro"><p>Develop your claims, record prior art and write the paper in one place. Your notes and draft are saved with this project.</p>
      <nav class="desk-nav" aria-label="Research desk sections">
        <button type="button" data-desk-scroll="desk-library">1 · Literature</button>
        <button type="button" data-desk-scroll="desk-claims">2 · Novelty review</button>
        <button type="button" data-desk-scroll="desk-study">3 · Evaluation</button>
        <button type="button" data-desk-scroll="desk-draft">4 · Manuscript</button>
      </nav></div>
    <section class="panel desk-section" id="desk-library"><div class="eyebrow">01 · Prior art</div><h2>Literature library</h2>
      <p class="subtle">Search public scholarly indexes, then save relevant sources. Search results may omit full text and are not an exhaustive prior-art search.</p>
      <button class="button secondary" type="button" data-desk-action="import-papers">Import project and reviewed papers</button>
      <form class="desk-form" data-desk-form="search"><label>Search query<input name="query" required minlength="4" maxlength="200" value="${esc(project.paperQuery || project.name)}"></label>
        <button class="button secondary" type="submit">${icon("search")} Search literature</button></form>
      ${found.length ? `<div class="desk-results"><h3>Search results</h3>${found.map((p,i)=>`<article class="desk-evidence">
        <b>${esc(p.title)}</b><p class="subtle">${esc(p.year || "Year unknown")} · ${esc(p.provider)}</p>
        ${p.abstract ? `<details><summary>Abstract</summary><p>${esc(p.abstract)}</p></details>` : '<p class="subtle">Abstract unavailable</p>'}
        <button class="button secondary" type="button" data-desk-action="save-paper" data-index="${i}">Save to library</button></article>`).join("")}</div>` : ""}
      ${d.searchLog.length ? `<details><summary>Search history (${d.searchLog.length})</summary><ul>${d.searchLog.map(s=>`<li>${esc(s.query)} · ${esc(s.date)} · ${s.count} results${s.warnings?.length ? " · "+esc(s.warnings.join(" ")) : ""}</li>`).join("")}</ul></details>` : ""}
      <div class="desk-library">${d.papers.map(p=>{const url=sourceLink(p.url || (p.doi ? "https://doi.org/"+p.doi : ""));
        return `<article class="desk-evidence"><div class="desk-row"><span class="tag">${esc(p.key)}</span><span class="subtle">${esc(p.year || "Year unknown")}</span></div>
          <label class="desk-select"><input type="checkbox" data-desk-compare="${esc(p.key)}" ${d.compareKeys.includes(p.key) ? "checked" : ""}> Include in comparison</label>
          <h3>${url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(p.title)} ↗</a>` : esc(p.title)}</h3>
          <p class="subtle">${esc(p.authors.join(", ") || "Authors not supplied")} · ${esc(p.provider)}</p>
          <details><summary>Available abstract</summary><p>${esc(p.abstract || "No abstract saved. Check the source directly.")}</p></details>
          ${p.full_text ? `<details><summary>Supplied full text</summary><p class="abstract-text">${esc(p.full_text)}</p></details>` : ""}
          <details><summary>Edit source details</summary><form class="desk-form" data-desk-form="edit-paper" data-key="${esc(p.key)}">
            <label>Title<input name="title" required maxlength="500" value="${esc(p.title)}"></label>
            <label>Authors, separated by commas<input name="authors" maxlength="600" value="${esc(p.authors.join(", "))}"></label>
            <label>Year<input name="year" type="number" min="1500" max="2200" value="${esc(p.year || "")}"></label>
            <label>DOI or URL<input name="url" maxlength="1000" value="${esc(p.doi || p.url)}"></label>
            <label>Abstract or notes<textarea name="abstract" rows="3" maxlength="5000">${esc(p.abstract)}</textarea></label>
            <label>Full text<textarea name="full_text" rows="3" maxlength="150000">${esc(p.full_text)}</textarea></label>
            <button class="button secondary" type="submit">Update source</button></form></details>
          <button class="button ghost" type="button" data-desk-action="remove-paper" data-key="${esc(p.key)}">Remove from library</button></article>`;}).join("") || '<p class="empty-inline">Save a paper to start the library.</p>'}</div>
      ${d.papers.length ? '<div class="actions"><button class="button primary" type="button" data-desk-action="compare">Compare selected papers</button></div><p class="subtle">Select up to 12 papers. This uses saved evidence and skips a new web search and model download.</p>' : ""}
      <form class="desk-form" data-desk-form="paper"><h3>Add a known paper</h3>
        <label>Title<input name="title" required maxlength="500"></label>
        <label>Authors, separated by commas<input name="authors" maxlength="600"></label>
        <div class="form-grid"><label>Year<input name="year" type="number" min="1500" max="2200"></label>
          <label>DOI or URL<input name="url" maxlength="1000"></label></div>
        <label>Abstract or reading notes<textarea name="abstract" rows="3" maxlength="5000"></textarea></label>
        <label>Full paper text <span class="optional">Optional</span><textarea name="full_text" rows="3" maxlength="150000"></textarea></label>
        <button class="button secondary" type="submit">Add paper</button></form>
      <button class="button secondary" type="button" data-desk-action="bib">Export BibTeX library</button>
    </section>
    <section class="panel desk-section" id="desk-claims"><div class="eyebrow">02 · Novelty review</div><h2>Contribution and prior-art matrix</h2>
      <p class="subtle">Record each proposed contribution, link specific passages from prior work and write your assessment. A distinction is a hypothesis until the literature has been checked.</p>
      ${latest?.profile?.contributions?.length ? '<button class="button secondary" type="button" data-desk-action="import-claims">Import extracted contributions from latest review</button>' : ""}
      <form class="desk-form" data-desk-form="claim"><label>Proposed contribution<textarea name="text" required rows="3" maxlength="3000" placeholder="State the specific method, finding or system contribution."></textarea></label>
        <button class="button secondary" type="submit">Add claim</button></form>
      ${claims || '<p class="empty-inline">Add a contribution to begin comparing it with prior art.</p>'}
      <button class="button secondary" type="button" data-desk-action="matrix">Export review matrix</button>
    </section>
    <section class="panel desk-section" id="desk-study"><div class="eyebrow">03 · Evaluation</div><h2>Study protocol and results</h2>
      <p class="subtle">Record the evaluation design and actual measurements. Include enough detail for another researcher to reproduce the study.</p>
      <form class="desk-form" data-desk-form="protocol">
        ${[["design","Study design"],["data","Dataset and sampling"],["split","Data split and validation"],["baselines","Baselines and comparisons"],
          ["metrics","Metrics and statistical analysis"],["reproduction","Implementation and reproducibility"],["ethics","Ethics and limitations"]]
          .map(([key,label])=>`<label>${label}<textarea name="${key}" rows="2" maxlength="5000">${esc(d.protocol[key] || "")}</textarea></label>`).join("")}
        <button class="button secondary" type="submit">Save study protocol</button></form>
      <form class="desk-form" data-desk-form="experiment"><h3>Record a measured comparison</h3>
        <div class="form-grid"><label>Dataset or setting<input name="setting" required maxlength="200"></label>
          <label>Metric and unit<input name="metric" required maxlength="100" placeholder="e.g. MAE (seconds)"></label>
          <label>Baseline name<input name="baselineName" required maxlength="120"></label>
          <label>Proposed method name<input name="methodName" required maxlength="120"></label>
          <label>Baseline value<input name="baseline" type="number" step="any" required></label>
          <label>Proposed value<input name="value" type="number" step="any" required></label></div>
        <label>Run, split or result source<input name="source" required maxlength="300" placeholder="e.g. held-out test, run 4"></label>
        <button class="button secondary" type="submit">Add measurement</button></form>
      ${d.experiments.map((e,i)=>`<article class="desk-evidence"><b>${esc(e.setting)} · ${esc(e.metric)}</b>
        <p>${esc(e.baselineName)} · ${esc(e.baseline)} &nbsp; | &nbsp; ${esc(e.methodName)} · ${esc(e.value)}</p>
        <p class="subtle">Source · ${esc(e.source)}</p>
        <button class="button ghost" type="button" data-desk-action="remove-experiment" data-index="${i}">Remove measurement</button></article>`).join("")}
    </section>
    <section class="panel desk-section" id="desk-draft"><div class="eyebrow">04 · Writing</div><h2>Manuscript editor</h2>
      <p class="subtle">Write and save your draft. Cite library sources using their reference keys, such as [@R1]. Check all claims and replace any bracketed prompts before submission.</p>
      <div class="actions"><button class="button secondary" type="button" data-desk-action="starter">Draft empty sections from saved evidence</button>
        ${d.experiments.length ? '<button class="button secondary" type="button" data-desk-action="insert-results">Append measured results table</button>' : ""}
        <button class="button secondary" type="button" data-desk-action="markdown">Export Markdown</button>
        <button class="button secondary" type="button" data-desk-action="pdf">Export PDF</button></div>
      ${d.papers.length ? `<div class="desk-cite-tools"><label>Reference<select id="desk-cite-ref">${deskPaperOptions(d)}</select></label>
        <button class="button secondary" type="button" data-desk-action="cite">Insert citation in last edited section</button></div>` : ""}
      <form class="desk-form" data-desk-form="draft"><label>Paper title<input name="title" maxlength="200" value="${esc(d.draft.title || "")}"></label>
        ${deskSections.map(([key,label])=>`<label>${label}<textarea data-desk-section="${key}" name="${key}" rows="5" maxlength="30000">${esc(d.draft[key] || "")}</textarea></label>`).join("")}
        <button class="button primary" type="submit">Save manuscript</button><span class="subtle" id="desk-draft-status">Save changes before leaving this page.</span></form>
      ${deskDraftChecks(d).length ? `<div class="desk-evidence"><h3>Draft checks</h3><ul>${deskDraftChecks(d).map(s=>`<li>${esc(s)}</li>`).join("")}</ul></div>` : ""}
      ${latest ? '<p class="subtle">The outline can use the latest review’s extracted objectives and methods. It does not invent results.</p>' : ""}
    </section>`;
}

function deskCitationKeys(text) {
  return [...new Set([...String(text || "").matchAll(/@([A-Za-z][A-Za-z0-9_]*)/g)].map(m=>m[1]))];
}
function deskDraftChecks(d) {
  const keys=new Set(d.papers.map(p=>p.key));
  const missing=deskSections.filter(([key])=>!String(d.draft[key] || "").trim()).map(([,label])=>label);
  const text=deskSections.map(([key])=>d.draft[key] || "").join("\n");
  const unknown=deskCitationKeys(text).filter(k=>!keys.has(k));
  return [
    ...(missing.length ? ["Empty sections · "+missing.join(", ")] : []),
    ...(unknown.length ? ["Unresolved reference keys · "+unknown.join(", ")] : []),
    ...(text.includes("[") && /\[(?!@)[^\]]+\]/.test(text) ? ["Replace bracketed outline prompts before submission."] : []),
    ...(!deskCitationKeys(text).length ? ["No citations found in the manuscript yet."] : [])
  ];
}
function deskReference(p) {
  return [p.authors.join(", ") || "Author not supplied",p.year || "Year unknown",p.title,
    p.doi ? "DOI: "+p.doi.replace(/^https?:\/\/doi\.org\//i,"") : p.url].filter(Boolean).join(". ");
}
function deskDisplayCitations(text) {
  return String(text || "").replace(/\[@([A-Za-z0-9_]+)(?:;\s*@([A-Za-z0-9_]+))*\]/g,
    match=>match.replace(/@/g,""));
}
function deskManuscriptPayload(d) {
  const keys=deskCitationKeys(deskSections.map(([key])=>d.draft[key] || "").join("\n"));
  return {title:d.draft.title || "Untitled manuscript",
    sections:deskSections.map(([key,title])=>({title,text:deskDisplayCitations(d.draft[key] || "[Draft pending]")})),
    references:keys.map(key=>{const p=d.papers.find(x=>x.key===key); return `[${key}] ${p ? deskReference(p) : "Unresolved reference"}`;})};
}
function deskMarkdown(d) {
  const body=deskSections.map(([key,label])=>`## ${label}\n\n${deskDisplayCitations(d.draft[key] || "[Draft pending]")}`).join("\n\n");
  const keys=deskCitationKeys(deskSections.map(([key])=>d.draft[key] || "").join("\n"));
  const refs=keys.map(key=>{const p=d.papers.find(x=>x.key===key); return p ? `- [${key}] ${deskReference(p)}` : `- [${key}] Unresolved reference`;});
  return `# ${d.draft.title || "Untitled manuscript"}\n\n${body}\n\n## References\n\n${refs.join("\n") || "No references cited yet."}\n`;
}
function deskResultsTable(experiments) {
  const cell=v=>String(v ?? "").replace(/\|/g,"\\|").replace(/[\r\n]+/g," ");
  return ["| Setting | Metric | Baseline | Proposed | Source |","| --- | --- | --- | --- | --- |",
    ...experiments.map(e=>"| "+[e.setting,e.metric,e.baselineName+" "+e.baseline,e.methodName+" "+e.value,e.source].map(cell).join(" | ")+" |")].join("\n");
}
function deskDraftFromEvidence(d,project,profile) {
  const protocol=d.protocol || {}, claims=d.claims || [], experiments=d.experiments || [];
  const paragraph=(label,value)=>String(value || "").trim() ? label+": "+String(value).trim() : "";
  const join=rows=>rows.filter(Boolean).join("\n\n");
  const related=claims.flatMap(c=>(c.evidence || []).map(e=>{
    const p=d.papers.find(x=>x.key===e.paperKey);
    return p ? `For the contribution “${c.text}”, the recorded relationship to ${p.title} is ${e.stance.toLowerCase()} [@${p.key}]. Evidence note: ${e.quote}` : "";
  }));
  const assessments=claims.filter(c=>c.reason).map(c=>`Contribution: ${c.text} Review status: ${c.status}. Assessment: ${c.reason}`);
  const question=project.academicQuestion || project.question;
  const intro=join([question ? "This study investigates the following research question: "+question : "",
    ...claims.map(c=>"The proposed contribution is described as follows: "+c.text)]);
  const methods=join([paragraph("Study design",protocol.design),paragraph("Data and sampling",protocol.data),
    paragraph("Validation",protocol.split),paragraph("Baselines",protocol.baselines),paragraph("Metrics and analysis",protocol.metrics),
    paragraph("Reproducibility",protocol.reproduction)]);
  const measured=experiments.length ? deskResultsTable(experiments) : "";
  return {
    abstract:join([question ? "Research question: "+question : "[State the research question.]",
      paragraph("Approach",protocol.design),experiments.length ? `Measured comparisons were recorded for ${experiments.length} setting and metric entries. [Summarize the key findings and uncertainty.]` : "[Add measured results and a supported conclusion.]"]),
    intro:intro || profile?.objectives?.[0]?.text || "[Describe the problem and research objective.]",
    related:join(related) || "[Compare relevant studies using citations such as [@R1].]",
    methods:methods || profile?.method_evidence?.map(r=>r.text).join("\n\n") || "[Describe the design, data, procedure and evaluation metrics.]",
    results:measured || "[Report measured outcomes, uncertainty and baseline comparisons from your experiments.]",
    discussion:join(assessments) || "[Interpret the results and compare them with prior work.]",
    limitations:paragraph("Ethics and limitations",protocol.ethics) || profile?.limitations?.map(r=>r.text).join("\n\n") || "[Describe threats to validity and limitations.]",
    conclusion:join([claims.length ? "The study proposes the following contributions. "+claims.map(c=>c.text).join(" ") : "",
      "[Summarize only the conclusions supported by the results and identify future work.]"])
  };
}
function deskBibText(s) {
  return String(s || "").replace(/[\\{}%&#_$]/g,c=>({"\\":"\\textbackslash{}","{":"\\{","}":"\\}","%":"\\%","&":"\\&","#":"\\#","_":"\\_","$":"\\$"}[c]));
}
function deskBib(d) {
  return d.papers.map(p=>{
    const fields=[["title",p.title],["author",p.authors.join(" and ")],["year",p.year],["doi",p.doi],["url",p.url]]
      .filter(([,v])=>v).map(([k,v])=>`  ${k} = {${deskBibText(v)}}`);
    return `@misc{${p.key},\n${fields.join(",\n")}\n}`;
  }).join("\n\n")+"\n";
}
function deskMatrix(d) {
  const rows=d.claims.map(c=>`## ${c.key} · ${c.text}\n\nStatus · ${c.status || "Needs review"}\n\nReasoning · ${c.reason || "Not recorded"}\n\n`+
    ((c.evidence || []).map(e=>{const p=d.papers.find(x=>x.key===e.paperKey);
      return `- [${e.paperKey}] ${p?.title || "Source unavailable"} · ${e.stance}\n  - Evidence · ${e.quote}\n  - Location · ${e.location || "Not recorded"}`;}).join("\n") || "No linked evidence."));
  return "# Contribution and prior-art review\n\n"+rows.join("\n\n")+"\n";
}
let deskSaveQueue=Promise.resolve(), deskDirty=false, deskVersion=0, deskSaveTimer;
function deskPersist() {
  const version=deskVersion;
  const task=deskSaveQueue.catch(()=>{}).then(()=>save());
  deskSaveQueue=task;
  return task.then(()=>{
    if (version===deskVersion) {
      deskDirty=false;
      const status=$("#desk-draft-status"); if (status) status.textContent="Saved with this project.";
    }
  });
}
function deskChanged() {
  deskDirty=true; deskVersion++;
  const status=$("#desk-draft-status"); if (status) status.textContent="Saving changes…";
  clearTimeout(deskSaveTimer);
  deskSaveTimer=setTimeout(()=>deskPersist().catch(e=>toast(e.message || "Could not save changes.")),1200);
}
function deskRefresh() {
  const y=window.scrollY;
  render(); window.scrollTo(0,y);
}
function deskCurrent() {
  const [view,id]=location.hash.slice(1).split("/");
  return view==="research-desk" ? deskProject(id) : null;
}
document.addEventListener("input",event=>{
  const form=event.target.closest('[data-desk-form="draft"]'), project=deskCurrent();
  if (!form || !project || !event.target.name) return;
  const d=deskFor(project);
  d.draft[event.target.name]=event.target.value;
  if (event.target.dataset.deskSection) deskCitationTarget=event.target.dataset.deskSection;
  deskChanged();
});
document.addEventListener("change",event=>{
  const key=event.target.dataset?.deskCompare, project=deskCurrent();
  if (!key || !project) return;
  const d=deskFor(project);
  if (event.target.checked && d.compareKeys.length>=12) {
    event.target.checked=false; toast("Select up to 12 papers."); return;
  }
  d.compareKeys=d.compareKeys.filter(k=>k!==key);
  if (event.target.checked) d.compareKeys.push(key);
  deskChanged();
});
window.addEventListener("beforeunload",event=>{
  if (deskDirty) { event.preventDefault(); event.returnValue=""; }
});
document.addEventListener("submit",async event=>{
  const form=event.target.closest("[data-desk-form]"), project=deskCurrent();
  if (!form || !project) return;
  event.preventDefault();
  const d=deskFor(project), values=Object.fromEntries(new FormData(form)), type=form.dataset.deskForm;
  const button=form.querySelector("button[type=submit]"); button.disabled=true;
  try {
    if (type==="search") {
      academicWorkStatus("Searching scholarly indexes…");
      const result=await (await api("/api/academic/search",{query:values.query.trim()})).json();
      deskSearchResults.set(project.id,result.papers || []);
      project.paperQuery=values.query.trim();
      d.searchLog.unshift({query:project.paperQuery,date:new Date().toISOString().slice(0,10),
        count:(result.papers || []).length,warnings:result.warnings || []});
      d.searchLog=d.searchLog.slice(0,30);
    } else if (type==="paper") {
      const url=String(values.url || "").trim(), doi=url.match(/10\.\d{4,9}\/[^\s?#]+/i)?.[0] || "";
      deskAddPaper(d,{...values,authors:String(values.authors || "").split(",").map(s=>s.trim()).filter(Boolean),
        year:Number(values.year) || null,doi,url:sourceLink(url) || (doi ? "https://doi.org/"+doi : ""),provider:"User supplied"});
    } else if (type==="edit-paper") {
      const paper=d.papers.find(p=>p.key===form.dataset.key);
      if (!paper) throw new Error("Source is unavailable.");
      const url=values.url.trim(), doi=url.match(/10\.\d{4,9}\/[^\s?#]+/i)?.[0] || "";
      Object.assign(paper,{title:values.title.trim(),authors:values.authors.split(",").map(s=>s.trim()).filter(Boolean).slice(0,12),
        year:Number(values.year) || null,doi,url:sourceLink(url) || (doi ? "https://doi.org/"+doi : ""),
        abstract:values.abstract.trim(),full_text:values.full_text.trim()});
    } else if (type==="claim") {
      const key="C"+uid();
      d.claims.push({key,text:values.text.trim(),status:"Needs review",reason:"",evidence:[]});
    } else if (type==="edit-claim" || type==="evidence" || type==="edit-evidence" || type==="assessment") {
      const claim=d.claims.find(c=>c.key===form.dataset.key);
      if (!claim) throw new Error("Claim is unavailable.");
      if (type==="edit-claim") {
        claim.text=values.text.trim(); claim.status="Needs review"; claim.reason="";
      } else if (type==="edit-evidence") {
        const evidence=claim.evidence[Number(form.dataset.index)];
        if (!evidence) throw new Error("Evidence is unavailable.");
        Object.assign(evidence,{stance:values.stance,quote:values.quote.trim(),location:values.location.trim()});
      } else if (type==="evidence") {
        if (!d.papers.some(p=>p.key===values.paperKey)) throw new Error("Choose a library source.");
        claim.evidence.push({paperKey:values.paperKey,stance:values.stance,quote:values.quote.trim(),location:values.location.trim()});
      } else { claim.status=values.status; claim.reason=values.reason.trim(); }
    } else if (type==="protocol") {
      d.protocol=values;
    } else if (type==="experiment") {
      if (!Number.isFinite(Number(values.baseline)) || !Number.isFinite(Number(values.value))) throw new Error("Enter finite measurement values.");
      d.experiments.push(values);
    } else if (type==="draft") {
      Object.assign(d.draft,values);
    }
    deskVersion++; deskDirty=true;
    await deskPersist();
    deskRefresh(); toast(type==="search" ? "Search complete" : "Saved to this project");
  } catch(error) { toast(error.message || "Could not save changes."); }
  finally { academicWorkStatus(""); button.disabled=false; }
});
document.addEventListener("click",async event=>{
  const scroll=event.target.closest("[data-desk-scroll]");
  if (scroll) { document.getElementById(scroll.dataset.deskScroll)?.scrollIntoView({behavior:"smooth"}); return; }
  const button=event.target.closest("[data-desk-action]"), project=deskCurrent();
  if (!button || !project) return;
  const d=deskFor(project), action=button.dataset.deskAction, key=button.dataset.key;
  try {
    if (action==="compare") {
      const selected=d.papers.filter(p=>d.compareKeys.includes(p.key));
      if (!selected.length) throw new Error("Select at least one paper.");
      button.disabled=true;
      try { await deskPersist(); await runProjectAcademic(project,false,false,selected); }
      finally { button.disabled=false; }
      return;
    }
    if (action==="pdf") {
      button.disabled=true;
      try {
        await deskPersist();
        const response=await api("/api/academic/manuscript/pdf",deskManuscriptPayload(d));
        download(await response.blob(),"manuscript.pdf");
      } finally { button.disabled=false; }
      return;
    }
    if (action==="bib" || action==="matrix" || action==="markdown") {
      if (action==="markdown") await deskPersist();
      const content=action==="bib" ? deskBib(d) : action==="matrix" ? deskMatrix(d) : deskMarkdown(d);
      const suffix=action==="bib" ? "references.bib" : action==="matrix" ? "prior-art-review.md" : "manuscript.md";
      download(new Blob([content],{type:"text/plain;charset=utf-8"}),suffix); return;
    }
    if (action==="cite") {
      const ref=$("#desk-cite-ref")?.value, field=document.querySelector(`[data-desk-section="${deskCitationTarget}"]`);
      if (!ref || !field) return;
      field.focus(); field.setRangeText("[@"+ref+"]",field.selectionStart,field.selectionEnd,"end");
      field.dispatchEvent(new Event("input",{bubbles:true})); return;
    }
    if (action==="save-paper") {
      const paper=(deskSearchResults.get(project.id) || [])[Number(button.dataset.index)];
      if (!paper) return;
      deskAddPaper(d,paper);
    } else if (action==="import-papers") {
      for (const paper of [...(project.papers || []),...(deskLatestReport(project)?.papers || [])]) deskAddPaper(d,paper);
    } else if (action==="link-suggestion") {
      const claim=d.claims.find(c=>c.key===key);
      const suggestion=claim && deskCandidates(claim,d.papers).find(s=>s.paper.key===button.dataset.paper);
      if (!suggestion) return;
      claim.evidence.push({paperKey:suggestion.paper.key,stance:"Unclear",quote:suggestion.quote,
        location:suggestion.paper.full_text ? "Supplied full text" : "Available abstract"});
    } else if (action==="remove-paper") {
      if (d.claims.some(c=>c.evidence.some(e=>e.paperKey===key)) ||
          deskSections.some(([k])=>deskCitationKeys(d.draft[k]).includes(key))) {
        throw new Error("Remove linked evidence and manuscript citations before removing this source.");
      }
      if (!confirm("Remove this source from the research library?")) return;
      d.papers=d.papers.filter(p=>p.key!==key);
      d.compareKeys=d.compareKeys.filter(k=>k!==key);
    } else if (action==="remove-claim") {
      if (!confirm("Remove this claim and its linked evidence?")) return;
      d.claims=d.claims.filter(c=>c.key!==key);
    } else if (action==="remove-evidence") {
      if (!confirm("Remove this evidence link?")) return;
      const c=d.claims.find(x=>x.key===key); c?.evidence.splice(Number(button.dataset.index),1);
    } else if (action==="remove-experiment") {
      if (!confirm("Remove this recorded measurement?")) return;
      d.experiments.splice(Number(button.dataset.index),1);
    } else if (action==="insert-results") {
      const table=deskResultsTable(d.experiments);
      if (String(d.draft.results || "").includes(table)) return toast("This table is already in the results section.");
      d.draft.results=[d.draft.results,table].filter(Boolean).join("\n\n");
    } else if (action==="import-claims") {
      for (const row of deskLatestReport(project)?.profile?.contributions || []) {
        if (!d.claims.some(c=>c.text===row.text))
          d.claims.push({key:"C"+uid(),text:row.text,status:"Needs review",reason:"",evidence:[]});
      }
    } else if (action==="starter") {
      const profile=deskLatestReport(project)?.profile;
      const outline=deskDraftFromEvidence(d,project,profile);
      for (const [k,v] of Object.entries(outline)) if (!String(d.draft[k] || "").trim()) d.draft[k]=v;
    } else return;
    deskVersion++; deskDirty=true;
    await deskPersist(); deskRefresh(); toast("Research desk updated");
  } catch(error) { toast(error.message || "Could not update the research desk."); }
});

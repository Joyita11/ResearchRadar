// Report views share the workspace's escaping, navigation and export helpers.
const reviewTabs = [
  ["overview","Overview"],["ai","AI synthesis"],["literature","Related papers"],["methods","Method comparison"],["gaps","Gaps & scope"]
];
const reviewTabState = new Map();
const reviewPaperState = new Map();
const boundedPercent = n => Math.max(0,Math.min(100,Math.round(Number(n)*100) || 0));

function reviewEvidence(rows, emptyText="No reliable prose passage was extracted.") {
  return rows?.length ? rows.map(r=>`<div class="review-quote"><span class="tag">${esc(r.section)}</span>
    <p>${esc(r.text)}</p></div>`).join("") : `<p class="subtle">${esc(emptyText)}</p>`;
}
function reviewPaperLink(p) {
  const url=sourceLink(p.url);
  return url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(p.title)} ↗</a>` : esc(p.title);
}
function relevanceChart(papers) {
  const list=papers.slice(0,6);
  if (!list.length) return '<p class="subtle">No papers were retrieved.</p>';
  return `<figure class="review-chart"><figcaption>Text similarity of retrieved papers</figcaption>
    <div class="chart-caption">TF-IDF overlap with your research profile, shown as a percentage.</div>
    ${list.map(p=>`<div class="review-bar"><span>${esc(p.id)}</span>
      <div class="review-track"><i style="width:${boundedPercent(p.similarity)}%"></i></div>
      <b>${boundedPercent(p.similarity)}%</b></div>`).join("")}
    <p class="chart-caption">Text overlap helps rank results. It does not measure research quality or originality.</p></figure>`;
}
function coverageChart(r) {
  const checks=r.contribution_checks || [];
  const available=r.comparisons.filter(c=>c.has_abstract).length;
  if (!checks.length || !available) return '<p class="subtle">Method coverage needs detected methods and paper abstracts.</p>';
  return `<figure class="review-chart"><figcaption>Methods mentioned in abstracts</figcaption>
    <p class="chart-caption">Each bar shows the number of available abstracts mentioning a project method, out of ${available}.</p>
    ${checks.map(c=>`<div class="review-bar coverage"><span>${esc(c.method)}</span>
      <div class="review-track"><i style="width:${boundedPercent(c.mentioned_in.length/available)}%"></i></div>
      <b>${c.mentioned_in.length}/${available}</b></div>`).join("")}</figure>`;
}
function reviewOverview(r) {
  const p=r.profile;
  return `<div class="review-grid">
    <section class="panel"><div class="eyebrow">Research profile</div><h2>Study at a glance</h2>
      <h3>Objectives</h3>${reviewEvidence(p.objectives)}
      <h3>Scope</h3>${reviewEvidence(p.scope)}
      <h3>Methods</h3><div class="tags">${p.methods.map(m=>`<span class="tag">${esc(m)} · ${esc(p.method_roles?.[m] || "Mentioned")}</span>`).join("") || '<span class="subtle">No methods confidently extracted.</span>'}</div>
      <h3>Proposed contribution</h3>${reviewEvidence(p.contributions)}</section>
    <div class="stack"><section class="panel">${relevanceChart(r.papers)}</section>
      <section class="panel">${coverageChart(r)}</section></div>
  </div>
  <section class="panel section"><h2>Novelty assessment</h2><p>${esc(r.novelty)}</p>
    <p class="subtle">The assessment uses available abstracts and extracted passages. Verify the full papers before claiming novelty.</p></section>`;
}
function reviewAISynthesis(r) {
  const ai=r.ai_analysis;
  if (!ai) return `<section class="panel"><div class="eyebrow">Generative review</div><h2>No AI synthesis in this report</h2>
    <p class="subtle">This is an evidence comparison generated without browser AI. Open the project and choose “Search, compare and write AI report” to generate a cited synthesis.</p></section>`;
  const labels={summary:"Research summary",novelty:"Novelty signals",gaps:"Potential gaps",future_scope:"Future research scope"};
  const paperIds=new Set(r.papers.map(p=>p.id));
  const citation=id=>id==="D1" ? `<span class="ai-citation">Your research</span>` : paperIds.has(id)
    ? `<a class="ai-citation" href="#review-paper-${esc(id)}" data-review-tab="literature" data-focus-paper="${esc(id)}">${esc(id)}</a>` : "";
  const sections=Object.entries(labels).map(([key,label])=>`<section class="ai-section"><h3>${label}</h3>
    ${(ai.sections?.[key] || []).map(item=>`<article class="ai-statement"><p>${esc(item.text)}</p>
      <div class="tags">${(item.citations || []).map(citation).join("")}</div></article>`).join("") || '<p class="subtle">No cited statements were returned for this section.</p>'}</section>`).join("");
  const comparisons=(ai.comparisons || []).map(row=>{
    const paper=r.papers.find(p=>p.id===row.paper_id);
    return paper ? `<article class="ai-comparison"><div class="eyebrow">${esc(paper.id)} · ${esc(paper.title)}</div>
      ${row.basis ? `<span class="tag">${row.basis==="ai" ? "AI comparison" : "Extracted evidence"}</span>` : ""}
      <p>${esc(row.text)}</p><div class="tags">${(row.citations || []).map(citation).join("")}</div></article>` : "";
  }).join("");
  return `<section class="panel ai-report-panel"><div class="ai-report-head"><div><div class="eyebrow">Generated research report</div>
    <h2>Evidence based synthesis</h2><p class="subtle">Generated ${date(ai.generated_at)} · ${esc(ai.model)} · ${ai.compared_count} AI comparisons</p></div>
    <span class="ai-badge">✦ AI generated</span></div>
    <p class="ai-caveat">The model can make mistakes. Citations point to supplied document passages or listed papers; verify every conclusion against the sources.</p>
    <div class="review-grid ai-chart-grid"><section class="panel">${relevanceChart(r.papers)}</section>
      <section class="panel">${coverageChart(r)}</section></div>
    ${sections}<section class="ai-section"><h3>Paper by paper comparison</h3>
      ${comparisons || '<p class="subtle">No paper comparisons were generated. Add papers with abstracts or full text and generate again.</p>'}</section>
  </section>`;
}
function reviewLiterature(r,id) {
  return `<section class="panel"><div class="eyebrow">Sources</div><h2>Related papers</h2>
    <p class="subtle">Open a source to verify its methods and results. Abstracts may be unavailable.</p>
    ${r.papers.map(p=>`<article class="review-paper"><div class="list-row"><span class="tag">${esc(p.id)} · ${esc(p.year || "Year unknown")}</span>
      <span class="subtle">Text similarity ${boundedPercent(p.similarity)}%</span></div>
      <h3>${reviewPaperLink(p)}</h3><p class="subtle">${esc(p.authors.join(", ") || "Authors not supplied")} · ${esc(p.provider)}</p>
      <details><summary>Read available abstract</summary><p class="abstract-text">${esc(p.abstract || "Abstract unavailable. Open the source to review the paper.")}</p></details>
      <button class="button secondary" data-review-tab="methods" data-focus-paper="${esc(p.id)}">Compare methods</button>
    </article>`).join("") || '<p>No papers were retrieved. Try a new search or add a known paper.</p>'}
  </section>
  <section class="panel section"><h2>Add a known paper</h2>
    <form id="academic-manual-form" data-id="${esc(id)}" class="academic-form">
      <label>Paper title<input name="title" required maxlength="500"></label>
      <label>Source URL<input name="url" type="url" maxlength="1000" placeholder="https://doi.org/..."></label>
      <label>Abstract<textarea name="abstract" rows="4" maxlength="5000"></textarea></label>
      <button class="button secondary" type="submit">Add and compare</button>
    </form></section>
  <section class="panel section"><h2>Search record</h2><ul>${r.queries.map(q=>`<li>${esc(q)}</li>`).join("")}</ul>
    ${r.warnings.map(w=>`<p class="tag warn">${esc(w)}</p>`).join("")}
    <h3>Methods and limits</h3><ul>${r.method_notes.map(n=>`<li>${esc(n)}</li>`).join("")}</ul>
  </section>`;
}
function reviewMethods(r,id) {
  const comparisons=Object.fromEntries(r.comparisons.map(c=>[c.paper_id,c]));
  const selected=r.papers.find(p=>p.id===reviewPaperState.get(id)) || r.papers[0];
  return `<section class="panel"><div class="eyebrow">Evidence comparison</div><h2>Methodology comparison</h2>
    <p class="subtle">The labels describe mentions in available abstracts. An unmentioned method may appear in the full paper.</p>
    ${r.papers.length ? `<label class="paper-picker">Choose a paper
      <select data-review-paper="${esc(id)}">${r.papers.map(p=>`<option value="${esc(p.id)}"
        ${p.id===selected.id ? "selected" : ""}>${esc(p.id)} · ${esc(p.title)}</option>`).join("")}</select></label>` : ""}
    ${(selected ? [selected] : []).map(p=>`<article class="review-paper" id="review-paper-${esc(p.id)}">
      <h3>${esc(p.id)} · ${reviewPaperLink(p)}</h3>
      ${(comparisons[p.id]?.method_comparison || []).map(row=>`<div class="method-row">
        <div class="list-row"><b>${esc(row.method)}</b><span class="tag">${esc(row.status)}</span></div>
        ${row.project_evidence ? `<div class="review-quote"><span class="subtle">Your document · ${esc(row.project_role)}</span><p>${esc(row.project_evidence)}</p></div>` : ""}
        ${row.paper_evidence ? `<div class="review-quote"><span class="subtle">Paper ${esc(p.id)} abstract</span><p>${esc(row.paper_evidence)}</p></div>` : ""}
      </div>`).join("") || '<p class="subtle">No named methods to compare.</p>'}
    </article>`).join("") || '<p>No retrieved papers to compare.</p>'}
  </section>`;
}
function reviewGaps(r) {
  return `<div class="review-grid"><section class="panel"><div class="eyebrow">Research questions</div><h2>Potential gaps</h2>
    ${r.gaps.map(g=>`<article class="review-paper"><h3>${esc(g.dimension)}</h3><p>${esc(g.suggestion)}</p>
      ${g.project_evidence ? `<div class="review-quote"><span class="subtle">Your document</span><p>${esc(g.project_evidence)}</p></div>` : ""}
      <p class="subtle">${esc(g.assessment || "")}</p>
      <p class="subtle">Related abstracts · ${esc(g.related_papers.join(", ") || "None detected")}</p>
      <p class="subtle">${esc(g.note)}</p></article>`).join("")}</section>
    <div class="stack"><section class="panel"><h2>Future scope</h2>
      <ul class="review-list">${r.future_scope.map(x=>`<li>${esc(x)}</li>`).join("")}</ul></section>
      <section class="panel"><h2>Limitations in your document</h2>${reviewEvidence(r.profile.limitations)}</section>
      <section class="panel"><h2>Future work in your document</h2>${reviewEvidence(r.profile.future_work)}</section>
      <section class="panel"><h2>Novelty assessment</h2><p>${esc(r.novelty)}</p></section>
    </div></div>`;
}
function academicReport(id) {
  const saved=state.academic.find(r=>r.id===id);
  if (!saved) return empty("Review unavailable","Return to Academic review to start a new review.","file");
  const r=saved.report, tab=reviewTabState.get(id) || (r.ai_analysis ? "ai" : "overview");
  const content=tab==="ai" ? reviewAISynthesis(r) : tab==="literature" ? reviewLiterature(r,id) : tab==="methods" ? reviewMethods(r,id) :
    tab==="gaps" ? reviewGaps(r) : reviewOverview(r);
  return `<div class="review-breadcrumb"><a href="#academic">Academic review</a><span> / </span><span>Report</span></div>` +
    pageHeading("Academic research report",r.profile.title,r.profile.question || "Evidence and literature comparison",
      action("PDF","academic-pdf","download","primary",id)+action("Markdown","academic-md","download","secondary",id)+
      (saved.document ? action("Run updated review","refresh-academic","search","secondary",id) : "")) +
    (saved.projectId ? `<p class="subtle"><a href="#project/${esc(saved.projectId)}">Open original project →</a></p>` : "") +
    `<div class="review-stats">${metric(r.papers.length,"Related papers","layers")}
      ${metric(r.comparisons.filter(c=>c.has_abstract).length,"Available abstracts","file")}
      ${metric(r.profile.methods.length,"Detected methods","search")}</div>
    <div class="review-tabs" role="tablist" aria-label="Report sections">
      ${reviewTabs.map(([key,label])=>`<button role="tab" id="review-tab-${key}" aria-selected="${tab===key}"
        aria-controls="review-content" tabindex="${tab===key ? 0 : -1}" data-review-tab="${key}">${label}</button>`).join("")}
    </div>
    <div id="review-content" class="review-content" role="tabpanel" aria-labelledby="review-tab-${tab}">${content}</div>`;
}
function switchReviewTab(tab, paperId="") {
  const [view,id]=location.hash.slice(1).split("/");
  if (view!=="academic-report" || !reviewTabs.some(([key])=>key===tab)) return;
  if (paperId) reviewPaperState.set(id,paperId);
  reviewTabState.set(id,tab);
  render();
  if (paperId) document.getElementById("review-paper-"+paperId)?.scrollIntoView({behavior:"smooth",block:"start"});
  else document.getElementById("review-tab-"+tab)?.focus();
}
document.addEventListener("click",event=>{
  const button=event.target.closest("[data-review-tab]");
  if (button) { event.preventDefault(); switchReviewTab(button.dataset.reviewTab,button.dataset.focusPaper || ""); }
});
document.addEventListener("change",event=>{
  const picker=event.target.closest("[data-review-paper]");
  if (!picker) return;
  reviewPaperState.set(picker.dataset.reviewPaper,picker.value);
  render();
  document.querySelector("[data-review-paper]")?.focus();
});
document.addEventListener("keydown",event=>{
  const button=event.target.closest('[role="tab"][data-review-tab]');
  if (!button || !["ArrowLeft","ArrowRight","Home","End"].includes(event.key)) return;
  event.preventDefault();
  const i=reviewTabs.findIndex(([key])=>key===button.dataset.reviewTab), n=reviewTabs.length;
  const next=event.key==="Home" ? 0 : event.key==="End" ? n-1 : (i+(event.key==="ArrowRight" ? 1 : n-1))%n;
  switchReviewTab(reviewTabs[next][0]);
});

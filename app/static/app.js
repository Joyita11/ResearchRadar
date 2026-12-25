const $ = (selector) => document.querySelector(selector);
const state = { view: "overview", projects: [], runs: [], detail: null, query: "", config: { ai_available: false } };
const labels = { overview: "Overview", projects: "Projects", runs: "Research runs", lab: "Model lab", analysis: "Intelligence report" };
const runKind = (r) => r.local_analysis ? "Local AI" : r.research ? "Research" : "Sample";
const icon = (name) => `<svg class="icon" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[c]));
const active = (run) => ["queued", "running"].includes(run.status);
const projectFor = (id) => state.projects.find((p) => p.id === id);
const date = (value) => {
  if (!value) return "—";
  const normalized = /(?:Z|[+-]\d\d:\d\d)$/.test(value) ? value : value + "Z";
  const parsed = new Date(normalized);
  return Number.isNaN(parsed.getTime()) ? "—" : parsed.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
};
const badge = (status) => {
  const safe = ["queued", "running", "completed", "failed", "pending"].includes(status) ? status : "pending";
  return `<span class="badge ${safe}">${safe[0].toUpperCase() + safe.slice(1)}</span>`;
};

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { "Content-Type": "application/json", ...options.headers }
  });
  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    try {
      const body = await response.json();
      if (typeof body.detail === "string") message = body.detail;
      else if (Array.isArray(body.detail)) message = body.detail.map((e) => e.msg).join(". ");
    } catch {}
    throw new Error(message);
  }
  return response.status === 204 ? null : response.json();
}

let toastTimer;
function toast(message) {
  const el = $("#toast");
  el.textContent = message;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 3500);
}
function showError(message) {
  const el = $("#error-banner");
  el.textContent = message;
  el.hidden = false;
}
async function refresh() {
  try {
    const [projects, runs, config] = await Promise.all([api("/api/projects"), api("/api/runs"), api("/api/research/config")]);
    state.projects = projects;
    state.runs = runs;
    state.config = config;
    $("#error-banner").hidden = true;
    render();
  } catch (error) {
    showError(error.message || "Unable to connect to the workspace.");
  }
}
function setView() {
  const requested = location.hash.slice(1);
  const reportMatch = /^analysis\/(\d+)$/.exec(requested);
  state.view = reportMatch ? "analysis" : Object.hasOwn(labels, requested) ? requested : "overview";
  state.query = "";
  $("#search").value = "";
  $("#search").placeholder = state.view === "runs" ? "Search runs" : "Search projects";
  $("#page-title").textContent = { overview: "Workspace overview", projects: "Research projects", runs: "Research runs", lab: "Model lab", analysis: "Market intelligence report" }[state.view];
  $("#crumb").textContent = labels[state.view];
  $("#overview-panel").hidden = state.view !== "overview";
  $("#records").hidden = ["lab", "analysis"].includes(state.view);
  $("#lab-panel").hidden = state.view !== "lab";
  $("#analysis-panel").hidden = state.view !== "analysis";
  $("#new-project").hidden = ["lab", "analysis"].includes(state.view);
  $("#records-kicker").textContent = state.view === "runs" ? "Execution history" : "Workspace activity";
  $("#records-title").textContent = state.view === "overview" ? "Recent projects" : state.view === "projects" ? "All projects" : "All research runs";
  document.querySelectorAll("nav a").forEach((a) => {
    a.classList.toggle("active", a.dataset.view === state.view);
    if (a.dataset.view === state.view) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  });
  render();
  if (state.view === "lab") loadModelLab();
  if (reportMatch) loadReport(Number(reportMatch[1]));
}
function render() {
  const stats = [
    ["folder", state.projects.length, "Research projects"],
    ["activity", state.runs.length, "Total runs"],
    ["check", state.runs.filter((r) => r.status === "completed").length, "Completed runs"]
  ];
  $("#stats").innerHTML = stats.map(([i, value, label]) =>
    `<div class="stat"><div class="stat-icon">${icon(i)}</div><div><strong>${value}</strong><span>${label}</span></div></div>`
  ).join("");
  renderTable();
}
function renderTable() {
  const query = state.query.toLowerCase();
  const target = $("#table-content");
  if (state.view === "runs") {
    const runs = state.runs.filter((r) => `Run ${r.id} ${projectFor(r.project_id)?.name ?? ""} ${r.status}`.toLowerCase().includes(query));
    if (!runs.length) { target.innerHTML = '<div class="empty">No matching research runs.</div>'; return; }
    target.innerHTML = `<table><thead><tr><th>Run</th><th>Project</th><th>Status</th><th>Created</th><th></th></tr></thead><tbody>${runs.map((r) =>
      `<tr><td>#${r.id} <span class="sample">${runKind(r)}</span></td><td>${escapeHtml(projectFor(r.project_id)?.name ?? "Unknown project")}</td><td>${badge(r.status)}</td><td>${date(r.created_at)}</td><td><button class="small-button" data-run="${r.id}">View run</button></td></tr>`
    ).join("")}</tbody></table>`;
    return;
  }
  let projects = state.projects.filter((p) => `${p.name} ${p.market} ${p.region}`.toLowerCase().includes(query));
  if (state.view === "overview" && !query) projects = projects.slice(0, 5);
  if (!projects.length) {
    target.innerHTML = `<div class="empty">${query ? "No matching projects." : "No projects yet. Create a project to start a sample run."}</div>`;
    return;
  }
  target.innerHTML = `<table><thead><tr><th>Project</th><th>Market / region</th><th>Latest run</th><th>Created</th><th></th></tr></thead><tbody>${projects.map((p) => {
    const run = state.runs.find((r) => r.project_id === p.id);
    return `<tr><td><button class="project-name" data-project="${p.id}">${escapeHtml(p.name)}</button>${p.is_sample ? '<span class="sample">Sample</span>' : ""}</td>
      <td>${escapeHtml(p.market)}<br><span class="subtle">${escapeHtml(p.region)}</span></td>
      <td>${run ? badge(run.status) : '<span class="badge">No runs</span>'}</td><td>${date(p.created_at)}</td>
      <td><button class="small-button" data-project="${p.id}">Details</button></td></tr>`;
  }).join("")}</tbody></table>`;
}
function openProject(id) {
  const p = projectFor(id);
  if (!p) return;
  state.detail = { type: "project", id };
  $("#detail-kicker").textContent = "Project details";
  $("#detail-title").textContent = p.name;
  const runs = state.runs.filter((r) => r.project_id === id);
  $("#detail-body").innerHTML = `
    <p class="subtle">${p.is_sample ? "Sample project · " : ""}Created ${date(p.created_at)}</p>
    <div class="detail-section"><h3>Research question</h3><p>${escapeHtml(p.question)}</p></div>
    <div class="detail-section"><h3>Scope</h3><p>${escapeHtml(p.market)} · ${escapeHtml(p.region)} · ${escapeHtml(p.time_range)}</p></div>
    <div class="detail-section"><h3>Project documents</h3>
      <p class="subtle">Upload UTF-8 text, Markdown or a text-based PDF, up to 5 MB each.</p>
      <div id="document-list">Loading documents…</div>
      <input class="file-input" type="file" id="document-file" accept=".txt,.md,.pdf" aria-label="Upload project document">
      <p id="document-message" class="source-meta" role="status"></p>
    </div>
    <div class="detail-section"><h3>Monthly time series</h3>
      <p class="subtle">Upload a CSV with month,value columns and 12–120 consecutive months. <a href="/api/series/example.csv" download>Download example CSV</a></p>
      <div id="series-list">Loading series…</div>
      <label class="field-label">Value unit<input class="text-input" id="series-unit" value="units" maxlength="40"></label>
      <input class="file-input" type="file" id="series-file" accept=".csv" aria-label="Upload monthly CSV">
      <p id="series-message" class="source-meta" role="status"></p>
    </div>
    <div class="detail-section"><h3>Local AI analysis</h3>
      <p class="subtle">Classify passages, discover topics, backtest monthly series and build a cited report.</p>
      <label class="field-label">Companies to compare
        <input class="text-input" id="company-input" placeholder="Optional, comma separated"></label>
      <label class="option"><input type="checkbox" id="include-saved" checked>Include previously collected public sources</label>
      <button class="primary" data-local="${id}">${icon("play")}Run local AI analysis</button>
      <p id="research-error" class="form-error" role="alert" hidden></p>
    </div>
    <div class="detail-section"><details><summary>Collect public research sources</summary>
      <p class="subtle">Search OpenAlex and Crossref to add public abstracts to this project. Internet access is required.</p>
      <button class="secondary" data-research="${id}">Collect sources</button>
    </details>
    </div>
    <div class="detail-section"><h3>Run history</h3>${runs.length ? runs.map((r) =>
      `<div class="step"><div><b>${runKind(r)} run #${r.id}</b>${badge(r.status)}</div><button class="small-button" data-run="${r.id}">Inspect</button></div>`
    ).join("") : "<p>No runs yet.</p>"}</div>`;
  if (!$("#detail-dialog").open) $("#detail-dialog").showModal();
  loadDocuments(id);
  loadSeries(id);
  loadProfile(id);
}
async function loadSeries(id) {
  try {
    const series = await api(`/api/projects/${id}/series`);
    if (state.detail?.type !== "project" || state.detail.id !== id) return;
    $("#series-list").innerHTML = series.length ? series.map((s) =>
      `<div class="doc-row"><span>${escapeHtml(s.name)} · ${s.points.length} months</span>
        <button class="small-button" data-remove-series="${s.id}" data-owner="${id}">Remove</button></div>`
    ).join("") : '<p class="subtle">No monthly series uploaded.</p>';
  } catch (error) {
    if (state.detail?.type === "project" && state.detail.id === id) $("#series-list").textContent = error.message;
  }
}
async function loadProfile(id) {
  try {
    const profile = await api(`/api/projects/${id}/analysis-profile`);
    if (state.detail?.type === "project" && state.detail.id === id && !$("#company-input").value)
      $("#company-input").value = profile.companies.join(", ");
  } catch {}
}
async function loadDocuments(id) {
  try {
    const docs = await api(`/api/projects/${id}/documents`);
    if (state.detail?.type !== "project" || state.detail.id !== id) return;
    $("#document-list").innerHTML = docs.length ? docs.map((d) =>
      `<div class="doc-row"><span>${escapeHtml(d.name)}</span><button class="small-button" data-remove-document="${d.id}" data-owner="${id}">Remove</button></div>`
    ).join("") : '<p class="subtle">No documents uploaded.</p>';
  } catch (error) {
    if (state.detail?.type === "project" && state.detail.id === id) $("#document-list").textContent = error.message;
  }
}
function safeLink(reference) {
  try {
    const url = new URL(reference);
    return ["http:", "https:"].includes(url.protocol) ? url.href : null;
  } catch { return null; }
}
function evidenceCard(e) {
  const link = safeLink(e.reference);
  return `<details class="evidence-card"><summary>${escapeHtml(e.title)}</summary>
    <div class="source-meta">${escapeHtml(e.source_type)}${e.published ? " · " + escapeHtml(e.published) : ""}</div>
    <p>${escapeHtml(e.excerpt)}</p>
    ${link ? `<a href="${escapeHtml(link)}" target="_blank" rel="noopener noreferrer">Open source ↗</a>` : `<div class="source-meta">${escapeHtml(e.reference)}</div>`}
  </details>`;
}
async function openRun(id) {
  try {
    const r = await api(`/api/runs/${id}`);
    const evidence = r.research ? await api(`/api/runs/${id}/evidence`) : [];
    state.detail = { type: "run", id };
    $("#detail-kicker").textContent = "Run details";
    $("#detail-title").textContent = `${runKind(r)} run #${r.id}`;
    $("#detail-body").innerHTML = `
      <p class="subtle">${escapeHtml(projectFor(r.project_id)?.name ?? "Project")} · ${date(r.created_at)}</p>
      ${badge(r.status)}
      ${r.local_analysis?.ready ? `<div class="detail-section"><button class="primary" data-analysis="${r.id}">View intelligence report</button></div>` : ""}
      ${r.research ? `<div class="detail-section"><h3>Research settings</h3>
        <p>Planner: ${escapeHtml(r.research.planner_mode)} · Public sources: ${r.research.include_web ? "On" : "Off"}</p>
        ${r.research.queries.length ? `<p class="subtle">Searches: ${r.research.queries.map(escapeHtml).join(" · ")}</p>` : ""}
        ${r.research.warnings.map((w) => `<div class="warning">${escapeHtml(w)}</div>`).join("")}
      </div>` : ""}
      <div class="detail-section"><h3>Execution steps</h3>${r.steps.map((s) =>
        `<div class="step"><div><b>${s.position}. ${escapeHtml(s.name)}</b><p>${escapeHtml(s.detail ?? "Awaiting execution")}</p></div>${badge(s.status)}</div>`
      ).join("")}</div>
      ${!r.local_analysis ? `<div class="detail-section"><h3>Research plan</h3>${r.plan ? `<ol>${r.plan.map((p) => `<li>${escapeHtml(p)}</li>`).join("")}</ol>` : "<p>No plan saved yet.</p>"}</div>` : ""}
      ${r.research ? `<div class="detail-section"><h3>Collected sources (${evidence.length})</h3>
        ${evidence.length ? evidence.map(evidenceCard).join("") : "<p>No evidence saved yet.</p>"}</div>` : ""}
      ${r.error ? `<div class="detail-section"><h3>Run error</h3><p>${escapeHtml(r.error)}</p></div>` : ""}
      <div class="detail-section"><button class="secondary" data-project="${r.project_id}">Back to project</button></div>`;
    if (!$("#detail-dialog").open) $("#detail-dialog").showModal();
  } catch (error) { toast(error.message); }
}

$("#new-project").addEventListener("click", () => {
  $("#project-form").reset();
  $("#form-error").hidden = true;
  $("#project-dialog").showModal();
});
$("#hero-action").addEventListener("click", openDemo);
$("#bls-demo").addEventListener("click", openBlsDemo);
$("#verification-demo").addEventListener("click", openVerificationDemo);
$("#search").addEventListener("input", (event) => { state.query = event.target.value.trim(); renderTable(); });
$("#project-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = form.querySelector('[type="submit"]');
  submit.disabled = true;
  $("#form-error").hidden = true;
  try {
    const payload = Object.fromEntries(new FormData(form).entries());
    const p = await api("/api/projects", { method: "POST", body: JSON.stringify(payload) });
    $("#project-dialog").close();
    await refresh();
    location.hash = "projects";
    openProject(p.id);
    toast("Project created");
  } catch (error) {
    $("#form-error").textContent = error.message;
    $("#form-error").hidden = false;
  }
  finally { submit.disabled = false; }
});
document.addEventListener("click", async (event) => {
  const button = event.target.closest("button");
  if (!button) return;
  if (button.dataset.close) {
    document.getElementById(button.dataset.close).close();
    if (button.dataset.close === "detail-dialog") state.detail = null;
  } else if (button.dataset.project) {
    openProject(Number(button.dataset.project));
  } else if (button.dataset.run) {
    await openRun(Number(button.dataset.run));
  } else if (button.dataset.analysis) {
    if ($("#detail-dialog").open) $("#detail-dialog").close();
    location.hash = `analysis/${button.dataset.analysis}`;
  } else if (button.dataset.local) {
    const id = Number(button.dataset.local);
    button.disabled = true;
    $("#research-error").hidden = true;
    try {
      const companies = $("#company-input").value.split(",").map((s) => s.trim()).filter(Boolean);
      const r = await api(`/api/projects/${id}/analysis-runs`, {
        method: "POST", body: JSON.stringify({ companies, include_saved_sources: $("#include-saved").checked })
      });
      await refresh();
      await openRun(r.id);
    } catch (error) {
      if ($("#research-error")) {
        $("#research-error").textContent = error.message;
        $("#research-error").hidden = false;
      }
      button.disabled = false;
    }
  } else if (button.dataset.research) {
    const id = Number(button.dataset.research);
    button.disabled = true;
    $("#research-error").hidden = true;
    try {
      const r = await api(`/api/projects/${id}/research-runs`, {
        method: "POST", body: JSON.stringify({
          include_web: true, use_ai: false
        })
      });
      await refresh();
      await openRun(r.id);
    } catch (error) {
      if ($("#research-error")) {
        $("#research-error").textContent = error.message;
        $("#research-error").hidden = false;
      }
      button.disabled = false;
    }
  } else if (button.dataset.removeDocument) {
    if (!confirm("Remove this document from the project? Saved run excerpts will remain.")) return;
    const id = Number(button.dataset.owner);
    try {
      await api(`/api/projects/${id}/documents/${button.dataset.removeDocument}`, { method: "DELETE" });
      await loadDocuments(id);
    } catch (error) { toast(error.message); }
  } else if (button.dataset.removeSeries) {
    if (!confirm("Remove this series? Saved reports will remain.")) return;
    const id = Number(button.dataset.owner);
    try {
      await api(`/api/projects/${id}/series/${button.dataset.removeSeries}`, { method: "DELETE" });
      await loadSeries(id);
    } catch (error) { toast(error.message); }
  } else if (button.dataset.start) {
    button.disabled = true;
    try {
      const r = await api(`/api/projects/${button.dataset.start}/runs`, { method: "POST" });
      await refresh();
      await openRun(r.id);
      toast("Sample run started");
    } catch (error) { toast(error.message); button.disabled = false; }
  }
});
document.addEventListener("change", async (event) => {
  if (event.target.id === "series-file") {
    const file = event.target.files[0];
    const id = state.detail?.id;
    const message = $("#series-message");
    if (!file || !id || !message) return;
    try {
      if (file.size > 20000) throw new Error("CSV must be 20 KB or smaller.");
      message.textContent = "Reading series…";
      await api(`/api/projects/${id}/series`, { method: "POST", body: JSON.stringify({
        name: file.name.replace(/\.csv$/i, ""), unit: $("#series-unit").value.trim() || "units",
        csv_text: await file.text()
      }) });
      message.textContent = "Monthly series added.";
      await loadSeries(id);
    } catch (error) { message.textContent = error.message; }
    finally { event.target.value = ""; }
    return;
  }
  if (event.target.id !== "document-file") return;
  const file = event.target.files[0];
  const id = state.detail?.id;
  const message = $("#document-message");
  if (!file || !id || !message) return;
  if (file.size > 5 * 1024 * 1024) { message.textContent = "File must be 5 MB or smaller."; return; }
  message.textContent = "Processing document…";
  event.target.disabled = true;
  try {
    const encoded = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(",")[1]);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
    await api(`/api/projects/${id}/documents`, {
      method: "POST", body: JSON.stringify({ name: file.name, content_base64: encoded })
    });
    message.textContent = "Document added.";
    await loadDocuments(id);
  } catch (error) { message.textContent = error.message || "Upload failed."; }
  finally { event.target.disabled = false; event.target.value = ""; }
});
$("#detail-dialog").addEventListener("close", () => { state.detail = null; });
window.addEventListener("hashchange", setView);
setView();
refresh();
setInterval(async () => {
  if (!state.runs.some(active)) return;
  await refresh();
  if (state.detail?.type === "run" && $("#detail-dialog").open) await openRun(state.detail.id);
}, 1500);

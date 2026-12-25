// Presentation for locally generated intelligence reports and model evaluation.
const percent = (value) => Math.round(Number(value) * 100) + "%";
const titleCase = (value) => String(value).replace(/^./, (letter) => letter.toUpperCase());

async function openDemo() {
  const button = $("#hero-action");
  button.disabled = true;
  try {
    const demo = await api("/api/demos/market-intelligence", { method: "POST" });
    await refresh();
    location.hash = `analysis/${demo.run_id}`;
  } catch (error) { toast(error.message); }
  finally { button.disabled = false; }
}
async function openBlsDemo() {
  const button = $("#bls-demo");
  button.disabled = true;
  try {
    const demo = await api("/api/demos/bls-cpi", { method: "POST" });
    await refresh();
    location.hash = `analysis/${demo.run_id}`;
  } catch (error) { toast(error.message); }
  finally { button.disabled = false; }
}
async function openVerificationDemo() {
  const button = $("#verification-demo");
  button.disabled = true;
  try {
    const demo = await api("/api/demos/verification", { method: "POST" });
    await refresh();
    location.hash = `analysis/${demo.run_id}`;
  } catch (error) { toast(error.message); }
  finally { button.disabled = false; }
}

function intelligenceCard(report, id) {
  const intel = report.intelligence;
  if (!intel) return `<div class="intel-card"><h2>Claim verification</h2>
    <p>This older report can be checked using the saved evidence.</p>
    <button class="secondary" data-verify-run="${id}">Run claim checks</button></div>`;
  const audit = intel.citation_audit;
  return `<div class="intel-card"><div class="eyebrow">Evidence verification</div>
    <h2>Claim checks</h2>
    <p class="subtle">Explicit numeric statements about named companies. Matching references require human review.</p>
    <div class="metric-grid">
      ${metric(intel.counts["matching sources"], "Matching sources", "Distinct references")}
      ${metric(intel.counts["potential conflict"], "Potential conflicts", "Different reported values")}
      ${metric(intel.counts["single source"], "Single source", "Needs corroboration")}
      ${metric(audit ? `${audit.supported}/${audit.checked}` : "—", "Citation coverage", "Saved references")}
    </div>
    ${audit?.unsupported.length ? `<p class="warning">Unsupported references: ${escapeHtml(audit.unsupported.join(", "))}</p>` : ""}
    <div class="claim-list">${intel.claims.map((claim) => {
      const review = report.reviews?.[claim.id];
      return `<div class="claim-card">
        <div class="claim-heading"><b>${escapeHtml(claim.company)} · ${escapeHtml(claim.metric)}</b>
        <span class="signal-pill">${escapeHtml(claim.status)}</span></div>
        <p>${escapeHtml(claim.year)} · ${escapeHtml(claim.value)} ${escapeHtml(claim.unit)}
        ${claim.related_evidence_ids.map(citation).join(" ")}</p>
        <form class="claim-review" data-run="${id}" data-claim="${escapeHtml(claim.id)}">
          <label>Review decision <select name="verdict">
            ${[["needs_review", "Needs review"], ["accepted", "Accepted"], ["rejected", "Rejected"]].map(([value, label]) =>
              `<option value="${value}" ${(review?.verdict || "needs_review") === value ? "selected" : ""}>${label}</option>`).join("")}
          </select></label>
          <label>Review note <input name="note" maxlength="2000" value="${escapeHtml(review?.note || "")}" placeholder="Add a short note"></label>
          <button class="secondary" type="submit">Save review</button>
          <span class="review-message" aria-live="polite"></span>
        </form>
      </div>`;
    }).join("") || "<p>No passages met the numeric claim rules.</p>"}</div>
    <ul>${intel.limitations.map((note) => `<li>${escapeHtml(note)}</li>`).join("")}</ul>
  </div>
  <div class="intel-card"><div class="eyebrow">Market analysis</div><h2>Company comparisons</h2>
    <p class="subtle">Figures share a metric, year and unit. Confirm the underlying scope before comparing.</p>
    ${intel.comparisons.map((comparison) => `<h3>${escapeHtml(comparison.metric)} · ${escapeHtml(comparison.year)}</h3>
      ${comparison.companies.map((row) => `<div class="comparison-row"><b>${escapeHtml(row.company)}</b>
        <span>${escapeHtml(row.value)} ${escapeHtml(comparison.unit)}</span>
        <span>${row.evidence_ids.map(citation).join(" ")}</span></div>`).join("")}`).join("") || "<p>No comparable, non-conflicting figures found.</p>"}
    <h3>Calculated indicators</h3>
    ${(intel.indicators || []).map((row) => `<div class="comparison-row"><span>${escapeHtml(row.label)}</span>
      <b>${escapeHtml(row.value)} ${escapeHtml(row.unit)}</b><span>${row.evidence_ids.map(citation).join(" ")}</span></div>`).join("") || "<p>No supported changes or gaps calculated.</p>"}
    <h3>Suggested research actions</h3>
    <ul>${intel.actions.map((action) => `<li>${escapeHtml(action)}</li>`).join("")}</ul>
  </div>`;
}

document.addEventListener("submit", async (event) => {
  const form = event.target.closest(".claim-review");
  if (!form) return;
  event.preventDefault();
  const button = form.querySelector("button");
  const message = form.querySelector(".review-message");
  button.disabled = true;
  try {
    await api(`/api/runs/${form.dataset.run}/claims/${form.dataset.claim}/review`, {
      method: "PUT", body: JSON.stringify(Object.fromEntries(new FormData(form)))
    });
    message.textContent = "Review saved";
  } catch (error) { message.textContent = error.message; }
  finally { button.disabled = false; }
});

document.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-verify-run]");
  if (!button) return;
  button.disabled = true;
  try {
    await api(`/api/runs/${button.dataset.verifyRun}/verify`, { method: "POST" });
    await loadReport(button.dataset.verifyRun);
  } catch (error) { toast(error.message); button.disabled = false; }
});

function metric(value, label, note) {
  return `<div class="metric-card"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong><small>${escapeHtml(note)}</small></div>`;
}
function barRow(label, count, maximum, color = "") {
  const width = maximum ? Math.max(0, Math.min(100, count / maximum * 100)) : 0;
  return `<div class="bar-row"><span>${escapeHtml(label)}</span>
    <div class="bar-track"><div class="bar-fill ${color}" style="width:${width}%"></div></div>
    <b>${count}</b></div>`;
}
function citation(id) {
  return `<button class="citation" data-evidence="${escapeHtml(id)}">[${escapeHtml(id)}]</button>`;
}
function reportEvidence(item) {
  const link = safeLink(item.reference);
  return `<details class="evidence-card report-evidence" id="evidence-${escapeHtml(item.id)}">
    <summary><span class="evidence-id">${escapeHtml(item.id)}</span> ${escapeHtml(item.source_title)}</summary>
    <p>${escapeHtml(item.text)}</p>
    <div class="source-meta">${escapeHtml(item.signal)} · Model score ${percent(item.model_score)} · Relevance ${Number(item.relevance).toFixed(2)}</div>
    ${link ? `<a href="${escapeHtml(link)}" target="_blank" rel="noopener noreferrer">Open source ↗</a>` :
      `<div class="source-meta">${escapeHtml(item.reference)}</div>`}
  </details>`;
}
function forecastChart(series) {
  const observed = series.observations, future = series.forecast;
  const size = observed.length + future.length;
  const values = [...observed.map((p) => p.value), ...future.flatMap((p) => [p.lower, p.upper])];
  let low = Math.min(...values), high = Math.max(...values);
  const padding = Math.max((high - low) * 0.12, Math.abs(high) * 0.01, 1);
  low -= padding; high += padding;
  const x = (i) => 65 + i / Math.max(size - 1, 1) * 690;
  const y = (v) => 192 - (v - low) / (high - low) * 165;
  const coordinate = (i, v) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`;
  const actualLine = observed.map((p, i) => coordinate(i, p.value)).join(" ");
  const last = observed.length - 1;
  const forecastLine = [coordinate(last, observed[last].value), ...future.map((p, i) =>
    coordinate(observed.length + i, p.prediction))].join(" ");
  const band = [
    coordinate(last, observed[last].value),
    ...future.map((p, i) => coordinate(observed.length + i, p.upper)),
    ...future.map((p, i) => coordinate(observed.length + i, p.lower)).reverse(),
  ].join(" ");
  const format = (n) => new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 }).format(n);
  const grid = Array.from({ length: 5 }, (_, i) => {
    const value = low + (high - low) * i / 4, pos = y(value);
    return `<line x1="65" x2="755" y1="${pos}" y2="${pos}" stroke="#dce3ec"/>
      <text x="57" y="${pos + 4}" text-anchor="end" fill="#617188" font-size="11">${escapeHtml(format(value))}</text>`;
  }).join("");
  return `<svg class="forecast-chart" viewBox="0 0 775 230" role="img" aria-label="Observed values and three-month forecast">
    ${grid}<polygon points="${band}" fill="#ded8fa"/>
    <line x1="${x(last)}" x2="${x(last)}" y1="27" y2="192" stroke="#8b9ab2" stroke-dasharray="4 4"/>
    <polyline points="${actualLine}" fill="none" stroke="#3973d8" stroke-width="2.5" stroke-linejoin="round"/>
    <polyline points="${forecastLine}" fill="none" stroke="#7862cf" stroke-width="2.5" stroke-dasharray="6 4"/>
    <text x="65" y="216" fill="#617188" font-size="11">${escapeHtml(observed[0].month)}</text>
    <text x="${x(Math.floor(last / 2))}" y="216" text-anchor="middle" fill="#617188" font-size="11">${escapeHtml(observed[Math.floor(last / 2)].month)}</text>
    <text x="755" y="216" text-anchor="end" fill="#617188" font-size="11">${escapeHtml(future[future.length - 1].month)}</text>
  </svg>`;
}
function forecastCard(series) {
  const source = series.source;
  return `<div class="intel-card"><div class="eyebrow">Time-series forecasting</div>
    <h2>${escapeHtml(series.name)}</h2><p class="subtle">${escapeHtml(series.method)} · ${escapeHtml(series.unit)}</p>
    ${source ? `<p class="source-meta">Source <a href="${escapeHtml(safeLink(source.url) || "#")}" target="_blank" rel="noopener noreferrer">${escapeHtml(source.name)}</a>
      · ${escapeHtml(source.series_code)} · Retrieved ${escapeHtml(source.retrieved_at)}</p>` : ""}
    ${forecastChart(series)}
    <div class="chart-legend"><span>Observed</span><span class="forecast-key">Forecast</span><span class="band-key">Error band</span></div>
    <div class="metric-grid forecast-metrics">
      ${metric(series.model_score.mae, "Ridge MAE", `RMSE ${series.model_score.rmse}`)}
      ${metric(series.baseline_score.mae, "Naive MAE", `RMSE ${series.baseline_score.rmse}`)}
      ${series.seasonal_score ? metric(series.seasonal_score.mae, "Seasonal MAE", `RMSE ${series.seasonal_score.rmse}`) : ""}
    </div>
    <div class="table-wrap forecast-section"><table><thead><tr><th>Month</th><th>Forecast</th><th>Lower band</th><th>Upper band</th></tr></thead><tbody>
      ${series.forecast.map((p) => `<tr><td>${escapeHtml(p.month)}</td><td>${p.prediction}</td><td>${p.lower}</td><td>${p.upper}</td></tr>`).join("")}
    </tbody></table></div>
    <details><summary>Inspect backtest predictions</summary><div class="table-wrap"><table><thead><tr><th>Month</th><th>Actual</th><th>Ridge</th><th>Naive</th><th>Seasonal</th></tr></thead><tbody>
      ${series.backtest.map((p) => `<tr><td>${escapeHtml(p.month)}</td><td>${p.actual}</td><td>${p.prediction}</td><td>${p.baseline}</td><td>${p.seasonal ?? "—"}</td></tr>`).join("")}
    </tbody></table></div></details>
    <p class="source-meta">${escapeHtml(series.note)}</p></div>`;
}
async function loadReport(id) {
  const panel = $("#analysis-panel");
  panel.innerHTML = '<div class="intel-card">Loading intelligence report…</div>';
  try {
    const report = await api(`/api/runs/${id}/analysis`);
    if (state.view !== "analysis" || location.hash !== `#analysis/${id}`) return;
    const evidence = Object.fromEntries(report.evidence.map((item) => [item.id, item]));
    const maxSignal = Math.max(...report.signals.map((row) => row.count), 1);
    const maxYear = Math.max(...report.timeline.map((row) => row.count), 1);
    const sources = new Set(report.evidence.map((item) => item.reference)).size;
    panel.innerHTML = `
      <div class="report-banner">
        <div class="eyebrow">Market intelligence · Local analysis</div>
        <h2>${escapeHtml(report.project.name)}</h2>
        <p>${escapeHtml(report.project.question)}</p>
        <div class="banner-actions"><a class="hero-button" href="/api/runs/${id}/report.pdf" download>Download PDF</a>
        <a class="hero-button" href="/api/runs/${id}/report.md" download>Download Markdown</a>
        <a class="hero-button" href="#runs">All runs</a></div>
      </div>
      ${report.is_synthetic_demo ? '<div class="warning">Demonstration dataset · Companies, figures and source titles are fictional. Use your own documents for real research.</div>' : ""}
      ${report.telemetry ? `<div class="intel-card"><div class="eyebrow">Run diagnostics</div><h2>Execution summary</h2>
        <div class="metric-grid">${metric(report.telemetry.elapsed_ms + " ms", "Elapsed time", "Local workflow")}
        ${metric(report.telemetry.paid_api_calls, "Paid API calls", "Excludes computer and hosting costs")}</div>
        <details><summary>Step timings</summary>${report.telemetry.step_times.map((step) =>
          `<div class="comparison-row"><span>${escapeHtml(step.name)}</span><b>${step.elapsed_ms} ms</b></div>`).join("")}</details></div>` : ""}
      <div class="metric-grid">${report.evidence.length ? `
        ${metric(report.evidence.length, "Retrieved passages", "Evidence used in this report")}
        ${metric(sources, "Source records", "Distinct references")}
        ${metric(report.topics.length, "Topics", "Discovered with NMF")}
        ${metric(percent(report.model.macro_f1), "Model macro F1", "Held-out training dataset")}` : `
        ${metric((report.forecasts || []).length, "Forecast series", "Local backtests")}
        ${metric((report.forecasts || []).reduce((n, s) => n + s.observations.length, 0), "Observations", "Monthly values")}
        ${metric((report.forecasts || []).reduce((n, s) => n + s.backtest.length, 0), "Backtest steps", "Walk-forward predictions")}
        ${metric(report.forecasts?.[0]?.forecast.length || 0, "Forecast months", "Recursive horizon")}`}
      </div>
      ${intelligenceCard(report, id)}
      ${report.evidence.length ? `<div class="intel-card"><div class="eyebrow">Evidence summary</div><h2>Key passages</h2>
        <p class="subtle">Extractive highlights selected from the sources below.</p>
        <div class="highlight-list">${report.summary_ids.map((ref) => {
          const item = evidence[ref];
          return `<div class="highlight"><span class="signal-pill">${escapeHtml(item.signal)}</span>
            <p>${escapeHtml(item.text)} ${citation(ref)}</p></div>`;
        }).join("")}</div>
      </div>` : ""}
      ${report.evidence.length ? `<div class="intel-grid">
        <div class="intel-card"><div class="eyebrow">Classification</div><h2>Market signals</h2>
          <p class="subtle">Number of passages assigned to each predicted class.</p>
          ${report.signals.map((row) => barRow(titleCase(row.label), row.count, maxSignal, "signal-" + row.label)).join("")}
        </div>
        <div class="intel-card"><div class="eyebrow">Explicit years</div><h2>Evidence timeline</h2>
          <p class="subtle">Passages by first year mentioned. Counts do not measure market growth.</p>
          ${report.timeline.length ? report.timeline.map((row) => barRow(row.year, row.count, maxYear)).join("") : "<p>No explicit years found.</p>"}
        </div>
      </div>` : ""}
      ${(report.forecasts || []).map(forecastCard).join("")}
      ${report.evidence.length ? `<div class="intel-card"><div class="eyebrow">Unsupervised learning</div><h2>Discovered topics</h2>
        <div class="topic-grid">${report.topics.map((topic, index) => `
          <div class="topic-card"><span>Topic ${index + 1} · ${topic.count} passages</span>
            <b>${escapeHtml(topic.terms.slice(0, 2).join(" / "))}</b>
            <p>${escapeHtml(topic.terms.join(" · "))}</p>
            <div>${topic.evidence_ids.map(citation).join(" ")}</div></div>`).join("") || "<p>Not enough text to discover topics.</p>"}</div>
      </div>` : ""}
      ${report.companies.length ? `<div class="intel-card"><div class="eyebrow">Named companies</div><h2>Company mentions</h2>
        <p class="subtle">Counts show matching passages for the names supplied in the project run.</p>
        <div class="table-wrap"><table><thead><tr><th>Company</th><th>Passages</th><th>Evidence</th></tr></thead><tbody>
        ${report.companies.map((row) => `<tr><td>${escapeHtml(row.name)}</td><td>${row.mentions}</td>
          <td>${row.evidence_ids.map(citation).join(" ") || "No mentions"}</td></tr>`).join("")}</tbody></table></div></div>` : ""}
      ${report.evidence.length ? `<div class="intel-card"><div class="eyebrow">Traceability</div><h2>Evidence register</h2>
        <p class="subtle">Expand a passage to inspect its source and model score.</p>
        ${report.evidence.map(reportEvidence).join("")}
      </div>` : ""}
      <div class="intel-card"><div class="eyebrow">Method</div><h2>Model and limitations</h2>
        ${report.evidence.length ? `<p class="subtle">${escapeHtml(report.model.model)} · ${escapeHtml(report.model.dataset)}</p>` : ""}
        <ul>${report.method_notes.map((note) => `<li>${escapeHtml(note)}</li>`).join("")}</ul>
        ${report.evidence.length ? '<a class="secondary" href="#lab">Inspect model evaluation</a>' : ""}
      </div>`;
  } catch (error) {
    if (state.view === "analysis") panel.innerHTML = `<div class="intel-card"><h2>Report unavailable</h2><p>${escapeHtml(error.message)}</p><a href="#runs">View research runs</a></div>`;
  }
}
async function loadModelLab() {
  const panel = $("#lab-panel");
  panel.innerHTML = '<div class="intel-card">Training and evaluating the local model…</div>';
  try {
    const card = await api("/api/ml/evaluation");
    if (state.view !== "lab") return;
    panel.innerHTML = `
      <div class="report-banner"><div class="eyebrow">Machine learning · Model lab</div>
        <h2>Market signal classifier</h2><p>Inspect the training data, held-out evaluation and learned features of the local text model.</p></div>
      <div class="metric-grid">
        ${metric(percent(card.accuracy), "Holdout accuracy", `${card.test_examples} test examples`)}
        ${metric(percent(card.macro_f1), "Macro F1", "Equal weight per class")}
        ${metric(percent(card.baseline_accuracy), "Majority baseline", "Holdout accuracy")}
        ${metric(card.examples, "Training examples", "Curated teaching dataset")}
      </div>
      <div class="intel-card"><div class="eyebrow">Evaluation design</div><h2>Model performance</h2>
        <p>${escapeHtml(card.evaluation_note)}</p>
        <p class="subtle">Five-fold training-split macro F1 ${percent(card.cv_f1_mean)} ± ${percent(card.cv_f1_std)}. Dataset ${escapeHtml(card.dataset)} · Seed ${card.seed} · scikit-learn ${escapeHtml(card.sklearn_version)}</p>
        <div class="table-wrap"><table><thead><tr><th>Class</th><th>Precision</th><th>Recall</th><th>F1</th><th>Support</th></tr></thead><tbody>
          ${card.per_class.map((row) => `<tr><td>${titleCase(row.label)}</td><td>${percent(row.precision)}</td><td>${percent(row.recall)}</td><td>${percent(row.f1)}</td><td>${row.support}</td></tr>`).join("")}
        </tbody></table></div>
      </div>
      <div class="intel-card"><div class="eyebrow">Error analysis</div><h2>Confusion matrix</h2>
        <p class="subtle">Rows are actual labels. Columns are predicted labels.</p>
        <div class="table-wrap"><table class="matrix"><thead><tr><th>Actual / predicted</th>
          ${card.labels.map((label) => `<th>${titleCase(label)}</th>`).join("")}</tr></thead><tbody>
          ${card.confusion_matrix.map((row, i) => `<tr><th>${titleCase(card.labels[i])}</th>${row.map((value, j) =>
            `<td class="${i === j ? "matrix-diagonal" : ""}">${value}</td>`).join("")}</tr>`).join("")}
        </tbody></table></div>
      </div>
      <div class="intel-card"><div class="eyebrow">Interpretability</div><h2>Learned features</h2>
        <p class="subtle">Highest-weight word features in the model refit on all examples.</p>
        <div class="topic-grid">${card.labels.map((label) => `<div class="topic-card"><b>${titleCase(label)}</b>
          <p>${escapeHtml(card.top_terms[label].join(" · "))}</p></div>`).join("")}</div>
      </div>
      <div class="intel-card"><div class="eyebrow">Reproducibility</div><h2>Train locally</h2>
        <p>The dataset is hand-curated and small. These scores do not establish performance on real market documents.</p>
        <pre>python -m app.ml.train --output data/model-evaluation.json</pre>
        <p class="source-meta">Dataset SHA-256 · ${escapeHtml(card.dataset_sha256)}</p>
      </div>`;
  } catch (error) {
    if (state.view === "lab") panel.innerHTML = `<div class="intel-card">Model evaluation unavailable. ${escapeHtml(error.message)}</div>`;
  }
}
document.addEventListener("click", (event) => {
  const button = event.target.closest("[data-evidence]");
  if (!button) return;
  const item = document.getElementById("evidence-" + button.dataset.evidence);
  if (item) { item.open = true; item.scrollIntoView({ behavior: "smooth", block: "center" }); }
});

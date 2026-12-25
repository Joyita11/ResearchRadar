"""Persisted local-agent workflow and the reproducible fictional demo."""
import json
from pathlib import Path
from time import perf_counter

from sqlalchemy import select

from ..database import SessionLocal
from ..telemetry import record_step, track_run
from ..models import (
    AnalysisProfile, Evidence, LocalAnalysis, Project, ProjectDocument, ProjectSeries,
    ResearchRun, RunStep, SeriesProvenance, utc_now,
)

DEMO_KEY = "ev-local-v1"
STEPS = (
    "Collect local evidence", "Retrieve relevant passages", "Classify market signals",
    "Discover topics", "Backtest time series", "Check claims and compare companies", "Compile cited report",
)
DEMO_FILE = Path(__file__).parent / "data" / "ev_demo.json"
DEMO_SERIES = Path(__file__).parent / "data" / "ev_orders_demo.csv"


def create_local_run(db, project_id, options):
    run = ResearchRun(project_id=project_id, status="queued")
    run.local_analysis = LocalAnalysis(
        companies=options.companies, include_saved_sources=options.include_saved_sources
    )
    run.steps = [RunStep(position=i + 1, name=name, status="pending") for i, name in enumerate(STEPS)]
    db.add(run)
    db.commit()
    db.refresh(run)
    return run


def collect_sources(db, project_id, include_saved):
    documents = db.scalars(select(ProjectDocument).where(
        ProjectDocument.project_id == project_id
    ).order_by(ProjectDocument.id)).all()
    sources = [{"title": doc.name, "text": doc.text, "reference": f"document:{doc.id}",
                "type": "Document"} for doc in documents]
    if include_saved:
        rows = db.scalars(select(Evidence).join(
            ResearchRun, Evidence.run_id == ResearchRun.id
        ).where(ResearchRun.project_id == project_id, ResearchRun.status == "completed")
          .order_by(Evidence.id.desc()).limit(60)).all()
        seen = set()
        for row in rows:
            if row.reference in seen or row.source_type.endswith("metadata"):
                continue
            seen.add(row.reference)
            sources.append({"title": row.title, "text": row.excerpt,
                            "reference": row.reference, "type": row.source_type})
    return sources


@track_run
def execute_local(run_id):
    from .agents import EvidenceRetrievalAgent, ReportAgent, SignalClassificationAgent, TopicDiscoveryAgent
    from .forecast import ForecastAgent
    from .verification import VerificationAgent, attach_audit

    with SessionLocal() as db:
        run = db.get(ResearchRun, run_id)
        if run is None or run.status != "queued" or run.local_analysis is None:
            return
        run.status = "running"
        db.commit()
        step = None
        step_started = None
        try:
            project = db.get(Project, run.project_id)
            analysis = run.local_analysis
            if project is None:
                raise ValueError("Project is unavailable.")
            profile = db.get(AnalysisProfile, project.id)
            is_demo = bool(profile and profile.demo_key in (DEMO_KEY, "ev-verification-v1"))
            for step in run.steps:
                step.status = "running"
                db.commit()
                step_started = perf_counter()
                if step.position == 1:
                    sources = collect_sources(db, project.id, analysis.include_saved_sources)
                    series = db.scalars(select(ProjectSeries).where(ProjectSeries.project_id == project.id)).all()
                    if not sources and not series:
                        raise ValueError("Add a document, public source or monthly series before running local analysis.")
                    step.detail = f"Loaded {len(sources)} source records and {len(series)} monthly series."
                elif step.position == 2:
                    evidence = EvidenceRetrievalAgent().run(
                        sources, f"{project.question} {project.market} {project.region}"
                    )
                    if not evidence and not series:
                        raise ValueError("No matching passages found. Add a related document or monthly series.")
                    step.detail = f"Ranked {len(evidence)} passages using TF-IDF cosine similarity."
                elif step.position == 3:
                    signals = SignalClassificationAgent().run(evidence)
                    step.detail = f"Classified {len(evidence)} passages with the trained model."
                elif step.position == 4:
                    topics = TopicDiscoveryAgent().run(evidence)
                    step.detail = f"Discovered {len(topics)} topics with NMF."
                elif step.position == 5:
                    forecasts = [ForecastAgent().run(item) for item in series]
                    step.detail = f"Backtested {len(forecasts)} monthly series."
                elif step.position == 6:
                    intelligence = VerificationAgent().run(evidence, analysis.companies)
                    step.detail = f"Checked {len(intelligence['claims'])} explicit numeric claims."
                elif step.position == 7:
                    report = ReportAgent().run(
                        project, evidence, signals, topics, analysis.companies, is_demo
                    )
                    report["forecasts"] = forecasts
                    report = attach_audit(report, intelligence)
                    if not evidence:
                        report["method_notes"] = [
                            "Forecasts use lagged values and a time trend.",
                            "Backtests use only observations available before each prediction.",
                            "The error band is descriptive and is not a calibrated prediction interval.",
                            "A naive baseline may outperform the fitted model.",
                        ]
                    analysis.report = report
                    run.plan = [item.name for item in run.steps]
                    step.detail = "Saved the extractive report with evidence references."
                step.status = "completed"
                record_step(step.name, step_started)
                step_started = None
                db.commit()
            run.status = "completed"
            run.finished_at = utc_now()
            db.commit()
        except Exception as exc:
            if step is not None and step_started is not None:
                record_step(step.name, step_started)
            step_id = step.id if step else None
            db.rollback()
            run = db.get(ResearchRun, run_id)
            if step_id:
                failed = db.get(RunStep, step_id)
                if failed:
                    failed.status = "failed"
                    failed.detail = "This agent could not complete its task."
            run.status = "failed"
            run.error = str(exc)
            run.finished_at = utc_now()
            db.commit()


def ensure_demo():
    from ..schemas import LocalOptions
    from .forecast import parse_series

    with SessionLocal() as db:
        profile = db.scalar(select(AnalysisProfile).where(AnalysisProfile.demo_key == DEMO_KEY))
        if profile:
            project_id = profile.project_id
            existing = db.scalar(select(ResearchRun).join(
                LocalAnalysis, LocalAnalysis.run_id == ResearchRun.id
            ).where(ResearchRun.project_id == project_id, ResearchRun.status == "completed")
              .order_by(ResearchRun.id.desc()).limit(1))
            if existing and existing.local_analysis.report and "forecasts" in existing.local_analysis.report:
                return {"project_id": project_id, "run_id": existing.id}
            companies = profile.companies
        else:
            demo = json.loads(DEMO_FILE.read_text(encoding="utf-8"))
            project = Project(
                name="EV Market Intelligence Lab (Synthetic)",
                question="What demand, competition, policy, technology and risks shape the Indian electric vehicle market?",
                market="Electric vehicle market", region="India", time_range="2024–2026", is_sample=True,
            )
            db.add(project)
            db.flush()
            project_id = project.id
            companies = demo["companies"]
            db.add(AnalysisProfile(project_id=project_id, demo_key=DEMO_KEY, companies=companies))
            db.add_all(ProjectDocument(project_id=project_id, name=doc["name"], text=doc["text"])
                       for doc in demo["documents"])
            db.commit()
        if not db.scalar(select(ProjectSeries.id).where(ProjectSeries.project_id == project_id).limit(1)):
            db.add(ProjectSeries(project_id=project_id, name="Synthetic EV order index",
                                 unit="index points", points=parse_series(DEMO_SERIES.read_text(encoding="utf-8"))))
            db.commit()
        run = create_local_run(db, project_id, LocalOptions(companies=companies, include_saved_sources=False))
        run_id = run.id
    execute_local(run_id)
    return {"project_id": project_id, "run_id": run_id}


def ensure_bls_demo():
    from ..schemas import LocalOptions
    from .forecast import parse_series

    data_path = Path(__file__).parent / "data" / "us_cpi_bls.csv"
    metadata = json.loads(data_path.with_suffix(".json").read_text(encoding="utf-8"))
    with SessionLocal() as db:
        profile = db.scalar(select(AnalysisProfile).where(AnalysisProfile.demo_key == "bls-cpi-v1"))
        if profile:
            project_id = profile.project_id
            existing = db.scalar(select(ResearchRun.id).join(
                LocalAnalysis, LocalAnalysis.run_id == ResearchRun.id
            ).where(ResearchRun.project_id == project_id, ResearchRun.status == "completed")
              .order_by(ResearchRun.id.desc()).limit(1))
            if existing:
                return {"project_id": project_id, "run_id": existing}
        else:
            project = Project(
                name="US Consumer Prices (BLS snapshot)",
                question="How does a local model backtest and forecast the US consumer price index?",
                market="Consumer prices", region="United States", time_range="2021–2024", is_sample=True,
            )
            db.add(project)
            db.flush()
            project_id = project.id
            db.add(AnalysisProfile(project_id=project_id, demo_key="bls-cpi-v1", companies=[]))
            series = ProjectSeries(project_id=project_id, name="US CPI-U, all items",
                                   unit="index points (1982–84=100)",
                                   points=parse_series(data_path.read_text(encoding="utf-8")))
            series.provenance = SeriesProvenance(**metadata)
            db.add(series)
            db.commit()
        run = create_local_run(db, project_id, LocalOptions(include_saved_sources=False))
        run_id = run.id
    execute_local(run_id)
    return {"project_id": project_id, "run_id": run_id}


def ensure_verification_demo():
    from ..schemas import LocalOptions
    from .forecast import parse_series

    demo = json.loads((DEMO_FILE.parent / "verification_demo.json").read_text(encoding="utf-8"))
    with SessionLocal() as db:
        profile = db.scalar(select(AnalysisProfile).where(AnalysisProfile.demo_key == "ev-verification-v1"))
        if profile:
            project_id = profile.project_id
            existing = db.scalar(select(ResearchRun.id).join(
                LocalAnalysis, LocalAnalysis.run_id == ResearchRun.id
            ).where(ResearchRun.project_id == project_id, ResearchRun.status == "completed")
              .order_by(ResearchRun.id.desc()).limit(1))
            if existing:
                return {"project_id": project_id, "run_id": existing}
        else:
            project = Project(
                name="EV Evidence Review Lab (Synthetic)",
                question="How do Indian electric vehicle dealer panel market share and competitive risks compare in 2026?",
                market="Electric vehicle market", region="India", time_range="2026", is_sample=True,
            )
            db.add(project)
            db.flush()
            project_id = project.id
            db.add(AnalysisProfile(project_id=project_id, demo_key="ev-verification-v1", companies=demo["companies"]))
            db.add_all(ProjectDocument(project_id=project_id, name=doc["name"], text=doc["text"])
                       for doc in demo["documents"])
            db.add(ProjectSeries(project_id=project_id, name="Synthetic EV order index", unit="index points",
                                 points=parse_series(DEMO_SERIES.read_text(encoding="utf-8"))))
            db.commit()
        run = create_local_run(db, project_id, LocalOptions(companies=demo["companies"], include_saved_sources=False))
        run_id = run.id
    execute_local(run_id)
    return {"project_id": project_id, "run_id": run_id}


def report_markdown(report):
    project = report["project"]
    evidence = {item["id"]: item for item in report["evidence"]}
    lines = [f"# {project['name']}", ""]
    if report["is_synthetic_demo"]:
        lines.extend(["**Synthetic teaching data. Companies and figures are fictional.**", ""])
    lines.extend([f"**Question**: {project['question']}", "",
                  f"**Scope**: {project['market']} · {project['region']} · {project['time_range']}", ""])
    if evidence:
        lines.extend(["## Evidence-based highlights", ""])
        for ref in report["summary_ids"]:
            item = evidence[ref]
            lines.append(f"- {item['text']} [{ref}]")
        lines.extend(["", "## Predicted market signals", ""])
        lines.extend(f"- {row['label']}: {row['count']} passages" for row in report["signals"])
        lines.extend(["", "## Discovered topics", ""])
        lines.extend(f"- {', '.join(row['terms'])} ({row['count']} passages)" for row in report["topics"])
        if report["companies"]:
            lines.extend(["", "## Company mentions", ""])
            lines.extend(f"- {row['name']}: {row['mentions']} passages ({', '.join(row['evidence_ids'])})"
                         for row in report["companies"])
        lines.extend(["", "## Evidence register", ""])
        for item in report["evidence"]:
            lines.extend([f"### {item['id']} · {item['source_title']}",
                          f"Source: {item['reference']}", "",
                          f"> {item['text']}", "",
                          f"Signal: {item['signal']} · Model score: {item['model_score']}", ""])
    if report.get("intelligence"):
        intel = report["intelligence"]
        lines.extend(["## Claim checks", ""])
        audit = intel.get("citation_audit")
        if audit:
            lines.extend([f"Citation coverage: {audit['supported']} of {audit['checked']} references checked.", ""])
            if audit["unsupported"]:
                lines.extend([f"Unsupported references: {', '.join(audit['unsupported'])}", ""])
        for claim in intel["claims"]:
            lines.append(f"- {claim['id']} · {claim['company']} · {claim['metric']} · {claim['year']} · "
                         f"{claim['value']:g} {claim['unit']} · {claim['status']} "
                         f"({', '.join(claim['related_evidence_ids'])})")
            review = report.get("reviews", {}).get(claim["id"])
            if review:
                lines.append(f"  - Human review: {review['verdict']} · {review['note']}")
        if not intel["claims"]:
            lines.append("No explicit numeric claims met the extraction rules.")
        lines.extend(["", "## Company comparisons", ""])
        for comparison in intel["comparisons"]:
            lines.append(f"- {comparison['metric']} · {comparison['year']} · {comparison['unit']}")
            lines.extend(f"  - {row['company']}: {row['value']:g} [{', '.join(row['evidence_ids'])}]"
                         for row in comparison["companies"])
        if not intel["comparisons"]:
            lines.append("No comparable, non-conflicting figures were found.")
        lines.extend(["", "## Calculated indicators", ""])
        lines.extend(f"- {row['label']}: {row['value']:g} {row['unit']} [{', '.join(row['evidence_ids'])}]"
                     for row in intel.get("indicators", []))
        lines.extend(["", "## Suggested research actions", ""] + [f"- {a}" for a in intel["actions"]])
        lines.extend(["", "## Claim-check limitations", ""] + [f"- {n}" for n in intel["limitations"]])
    if report.get("forecasts"):
        lines.extend(["## Monthly forecasts", ""])
        for series in report["forecasts"]:
            lines.extend([f"### {series['name']} ({series['unit']})", series["method"],
                          f"Backtest MAE {series['model_score']['mae']} · Naive MAE {series['baseline_score']['mae']}",
                          "", "| Month | Forecast | Lower band | Upper band |", "| --- | --- | --- | --- |"])
            lines.extend(f"| {p['month']} | {p['prediction']} | {p['lower']} | {p['upper']} |" for p in series["forecast"])
            lines.extend(["", series["note"], ""])
            if series.get("seasonal_score"):
                lines.extend([f"Seasonal baseline MAE {series['seasonal_score']['mae']}.", ""])
            if series.get("source"):
                source = series["source"]
                lines.extend([f"Source: {source['name']} · {source['series_code']} · {source['url']}",
                              f"Snapshot retrieved {source['retrieved_at']}.", ""])
    lines.extend(["## Method and limitations", ""] + [f"- {note}" for note in report["method_notes"]])
    return "\n".join(lines) + "\n"

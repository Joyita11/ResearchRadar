from contextlib import asynccontextmanager
import os
from pathlib import Path

from fastapi import BackgroundTasks, FastAPI, HTTPException, Response
from fastapi.responses import FileResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import func, select

from .database import Base, SessionLocal, engine
from .documents import extract_text
from .models import AnalysisProfile, ClaimReview, Evidence, Project, ProjectDocument, ProjectSeries, ResearchRun, utc_now
from .orchestrator import create_run, execute_run
from .schemas import (
    DocumentCreate, DocumentRead, EvidenceRead, ProjectCreate, ProjectRead,
    ClaimReviewCreate, LocalOptions, ResearchOptions, RunRead, SeriesCreate, SeriesRead,
)

STATIC = Path(__file__).resolve().parent / "static"


def seed_sample():
    with SessionLocal() as db:
        if db.scalar(select(Project.id).limit(1)) is not None:
            return
        project = Project(
            name="Sustainable Packaging Outlook",
            question="What trends and competitors are shaping sustainable food packaging in Europe?",
            market="Sustainable food packaging",
            region="Europe",
            time_range="Last 12 months",
            is_sample=True,
        )
        db.add(project)
        db.commit()
        db.refresh(project)
        run_id = create_run(db, project.id).id
    execute_run(run_id)


@asynccontextmanager
async def lifespan(application):
    Base.metadata.create_all(bind=engine)
    if os.environ.get("MARKET_SEED_DEMO", "1") == "1":
        seed_sample()
        from .ml.workflow import ensure_demo
        ensure_demo()
    yield


app = FastAPI(title="ResearchRadar", version="1.0.0", lifespan=lifespan)
app.mount("/static", StaticFiles(directory=STATIC), name="static")
app.mount("/assets", StaticFiles(directory=STATIC.parent / "product"), name="product-assets")


@app.get("/api/health")
def health():
    return {"status": "ok", "version": app.version}


@app.get("/", include_in_schema=False)
def index():
    return FileResponse(STATIC.parent / "product" / "index.html")


# Serve the current workspace and its analysis routes when starting app.main as well.
# The legacy database endpoints below remain available.
from .web import app as product_app
app.include_router(product_app.router)


@app.get("/legacy", include_in_schema=False)
def legacy_index():
    return FileResponse(STATIC / "index.html")


@app.get("/api/projects", response_model=list[ProjectRead])
def list_projects():
    with SessionLocal() as db:
        return db.scalars(select(Project).order_by(Project.id.desc())).all()


@app.post("/api/projects", response_model=ProjectRead, status_code=201)
def add_project(payload: ProjectCreate):
    with SessionLocal() as db:
        project = Project(**payload.model_dump())
        db.add(project)
        db.commit()
        db.refresh(project)
        return project


@app.get("/api/projects/{project_id}", response_model=ProjectRead)
def get_project(project_id: int):
    with SessionLocal() as db:
        project = db.get(Project, project_id)
        if project is None:
            raise HTTPException(404, "Project not found")
        return project


@app.get("/api/research/config")
def research_config():
    return {"ai_available": False, "web_sources": ["OpenAlex", "Crossref"]}


@app.post("/api/demos/market-intelligence")
def open_demo():
    from .ml.workflow import ensure_demo
    return ensure_demo()


@app.post("/api/demos/bls-cpi")
def open_bls_demo():
    from .ml.workflow import ensure_bls_demo
    return ensure_bls_demo()


@app.post("/api/demos/verification")
def open_verification_demo():
    from .ml.workflow import ensure_verification_demo
    return ensure_verification_demo()


@app.get("/api/ml/evaluation")
def model_evaluation():
    from .ml.train import get_model
    return get_model()[1]


@app.get("/api/series/example.csv")
def example_series():
    from .ml.workflow import DEMO_SERIES
    return FileResponse(DEMO_SERIES, media_type="text/csv", filename="synthetic-ev-orders.csv")


@app.get("/api/projects/{project_id}/analysis-profile")
def analysis_profile(project_id: int):
    with SessionLocal() as db:
        if db.get(Project, project_id) is None:
            raise HTTPException(404, "Project not found")
        profile = db.get(AnalysisProfile, project_id)
        return {"companies": profile.companies if profile else [],
                "is_demo": bool(profile and profile.demo_key)}


@app.get("/api/projects/{project_id}/documents", response_model=list[DocumentRead])
def list_documents(project_id: int):
    with SessionLocal() as db:
        if db.get(Project, project_id) is None:
            raise HTTPException(404, "Project not found")
        return db.scalars(select(ProjectDocument).where(
            ProjectDocument.project_id == project_id
        ).order_by(ProjectDocument.id.desc())).all()


@app.post("/api/projects/{project_id}/documents", response_model=DocumentRead, status_code=201)
def add_document(project_id: int, payload: DocumentCreate):
    with SessionLocal() as db:
        if db.get(Project, project_id) is None:
            raise HTTPException(404, "Project not found")
        count = db.scalar(select(func.count()).select_from(ProjectDocument).where(
            ProjectDocument.project_id == project_id
        ))
        if count >= 10:
            raise HTTPException(400, "A project can contain up to 10 documents.")
        try:
            name, text = extract_text(payload.name, payload.content_base64)
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        document = ProjectDocument(project_id=project_id, name=name, text=text)
        db.add(document)
        db.commit()
        db.refresh(document)
        return document


@app.delete("/api/projects/{project_id}/documents/{document_id}", status_code=204)
def remove_document(project_id: int, document_id: int):
    with SessionLocal() as db:
        document = db.get(ProjectDocument, document_id)
        if document is None or document.project_id != project_id:
            raise HTTPException(404, "Document not found")
        db.delete(document)
        db.commit()
    return Response(status_code=204)


@app.get("/api/projects/{project_id}/series", response_model=list[SeriesRead])
def list_series(project_id: int):
    with SessionLocal() as db:
        if db.get(Project, project_id) is None:
            raise HTTPException(404, "Project not found")
        return db.scalars(select(ProjectSeries).where(
            ProjectSeries.project_id == project_id
        ).order_by(ProjectSeries.id.desc())).all()


@app.post("/api/projects/{project_id}/series", response_model=SeriesRead, status_code=201)
def add_series(project_id: int, payload: SeriesCreate):
    from .ml.forecast import parse_series
    with SessionLocal() as db:
        if db.get(Project, project_id) is None:
            raise HTTPException(404, "Project not found")
        count = db.scalar(select(func.count()).select_from(ProjectSeries).where(ProjectSeries.project_id == project_id))
        if count >= 5:
            raise HTTPException(400, "A project can contain up to five monthly series.")
        if not payload.name.strip() or not payload.unit.strip():
            raise HTTPException(400, "Provide a series name and unit.")
        try:
            points = parse_series(payload.csv_text)
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        series = ProjectSeries(project_id=project_id, name=payload.name.strip(), unit=payload.unit.strip(), points=points)
        db.add(series)
        db.commit()
        db.refresh(series)
        return series


@app.delete("/api/projects/{project_id}/series/{series_id}", status_code=204)
def remove_series(project_id: int, series_id: int):
    with SessionLocal() as db:
        series = db.get(ProjectSeries, series_id)
        if series is None or series.project_id != project_id:
            raise HTTPException(404, "Series not found")
        db.delete(series)
        db.commit()
    return Response(status_code=204)


@app.get("/api/runs", response_model=list[RunRead])
def list_runs(project_id: int | None = None):
    with SessionLocal() as db:
        query = select(ResearchRun).order_by(ResearchRun.id.desc())
        if project_id is not None:
            query = query.where(ResearchRun.project_id == project_id)
        return [RunRead.model_validate(run) for run in db.scalars(query).all()]


@app.get("/api/runs/{run_id}", response_model=RunRead)
def get_run(run_id: int):
    with SessionLocal() as db:
        run = db.get(ResearchRun, run_id)
        if run is None:
            raise HTTPException(404, "Run not found")
        return RunRead.model_validate(run)


@app.get("/api/runs/{run_id}/evidence", response_model=list[EvidenceRead])
def get_evidence(run_id: int):
    with SessionLocal() as db:
        if db.get(ResearchRun, run_id) is None:
            raise HTTPException(404, "Run not found")
        return db.scalars(select(Evidence).where(Evidence.run_id == run_id).order_by(Evidence.id)).all()


@app.get("/api/runs/{run_id}/analysis")
def get_analysis(run_id: int):
    with SessionLocal() as db:
        run = db.get(ResearchRun, run_id)
        if not run or not run.local_analysis or not run.local_analysis.report:
            raise HTTPException(404, "Completed local analysis not found")
        telemetry = run.telemetry
        return {**run.local_analysis.report, "telemetry": {
            "elapsed_ms": telemetry.elapsed_ms, "step_times": telemetry.step_times,
            "paid_api_calls": telemetry.paid_api_calls,
        } if telemetry else None, "reviews": {
            review.claim_id: {"verdict": review.verdict, "note": review.note,
                              "updated_at": review.updated_at.isoformat()}
            for review in run.claim_reviews
        }}


@app.get("/api/runs/{run_id}/telemetry")
def run_telemetry(run_id: int):
    with SessionLocal() as db:
        run = db.get(ResearchRun, run_id)
        if run is None:
            raise HTTPException(404, "Run not found")
        item = run.telemetry
        return {"elapsed_ms": item.elapsed_ms, "step_times": item.step_times,
                "paid_api_calls": item.paid_api_calls} if item else None


@app.post("/api/runs/{run_id}/verify")
def verify_existing_analysis(run_id: int):
    from .ml.verification import upgrade_report
    with SessionLocal() as db:
        run = db.get(ResearchRun, run_id)
        if not run or run.status != "completed" or not run.local_analysis or not run.local_analysis.report:
            raise HTTPException(404, "Completed local analysis not found")
        if "intelligence" not in run.local_analysis.report:
            run.local_analysis.report = upgrade_report(run.local_analysis.report)
            db.commit()
    return get_analysis(run_id)


@app.put("/api/runs/{run_id}/claims/{claim_id}/review")
def review_claim(run_id: int, claim_id: str, options: ClaimReviewCreate):
    with SessionLocal() as db:
        run = db.get(ResearchRun, run_id)
        report = run.local_analysis.report if run and run.local_analysis else None
        claims = (report or {}).get("intelligence", {}).get("claims", [])
        if not any(claim["id"] == claim_id for claim in claims):
            raise HTTPException(404, "Claim not found in this analysis")
        review = db.get(ClaimReview, (run_id, claim_id))
        if review is None:
            review = ClaimReview(run_id=run_id, claim_id=claim_id)
            db.add(review)
        review.verdict = options.verdict
        review.note = options.note.strip()
        review.updated_at = utc_now()
        db.commit()
    return {"claim_id": claim_id, "verdict": options.verdict, "note": options.note.strip()}


@app.get("/api/runs/{run_id}/report.md", response_class=PlainTextResponse)
def download_analysis(run_id: int):
    from .ml.workflow import report_markdown
    report = get_analysis(run_id)
    return PlainTextResponse(report_markdown(report), media_type="text/markdown",
                             headers={"Content-Disposition": f'attachment; filename="market-report-{run_id}.md"'})


@app.get("/api/runs/{run_id}/report.pdf")
def download_analysis_pdf(run_id: int):
    from .ml.pdf_report import render_pdf
    return Response(render_pdf(get_analysis(run_id)), media_type="application/pdf",
                    headers={"Content-Disposition": f'attachment; filename="market-report-{run_id}.pdf"'})


@app.post("/api/projects/{project_id}/runs", response_model=RunRead, status_code=201)
def start_run(project_id: int, background: BackgroundTasks):
    with SessionLocal() as db:
        if db.get(Project, project_id) is None:
            raise HTTPException(404, "Project not found")
        run = create_run(db, project_id)
        result = RunRead.model_validate(run)
    background.add_task(execute_run, result.id)
    return result


@app.post("/api/projects/{project_id}/research-runs", response_model=RunRead, status_code=201)
def start_research(project_id: int, options: ResearchOptions, background: BackgroundTasks):
    with SessionLocal() as db:
        if db.get(Project, project_id) is None:
            raise HTTPException(404, "Project not found")
        if options.use_ai:
            raise HTTPException(400, "External model planning is unavailable. Use local AI analysis.")
        if not options.include_web and not db.scalar(select(ProjectDocument.id).where(
            ProjectDocument.project_id == project_id
        ).limit(1)):
            raise HTTPException(400, "Enable public sources or upload a document first.")
        run = create_run(db, project_id, options)
        result = RunRead.model_validate(run)
    background.add_task(execute_run, result.id)
    return result


@app.post("/api/projects/{project_id}/analysis-runs", response_model=RunRead, status_code=201)
def start_local_analysis(project_id: int, options: LocalOptions, background: BackgroundTasks):
    from .ml.workflow import collect_sources, create_local_run
    with SessionLocal() as db:
        if db.get(Project, project_id) is None:
            raise HTTPException(404, "Project not found")
        has_series = db.scalar(select(ProjectSeries.id).where(ProjectSeries.project_id == project_id).limit(1))
        if not collect_sources(db, project_id, options.include_saved_sources) and not has_series:
            raise HTTPException(400, "Add a document, public source or monthly series first.")
        run = create_local_run(db, project_id, options)
        result = RunRead.model_validate(run)
    background.add_task(execute_run, result.id)
    return result

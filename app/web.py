"""Stateless application for the public research workspace."""
from functools import lru_cache
import json
import os
from pathlib import Path
from time import perf_counter
from types import SimpleNamespace

from fastapi import FastAPI, HTTPException, Response
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .documents import extract_text
from .academic import router as academic_router
from .ml.agents import EvidenceRetrievalAgent, ReportAgent, SignalClassificationAgent, TopicDiscoveryAgent
from .ml.demo_data import EV_ORDERS_CSV, VERIFICATION_DEMO
from .ml.forecast import ForecastAgent, parse_series
from .ml.train import get_model
from .ml.verification import VerificationAgent, attach_audit

PRODUCT = Path(__file__).parent / "product"
DATA = Path(__file__).parent / "ml" / "data"
app = FastAPI(title="ResearchRadar", version="1.1.0")
app.include_router(academic_router)
app.mount("/assets", StaticFiles(directory=PRODUCT, check_dir=False), name="assets")


class Scope(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    question: str = Field(min_length=5, max_length=1200)
    market: str = Field(min_length=1, max_length=120)
    region: str = Field(min_length=1, max_length=120)
    time_range: str = Field(min_length=1, max_length=80)


class Source(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    text: str = Field(min_length=1, max_length=150_000)
    reference: str = Field(min_length=1, max_length=500)


class Series(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    unit: str = Field(min_length=1, max_length=40)
    csv_text: str = Field(min_length=1, max_length=20_000)


class AnalysisRequest(BaseModel):
    project: Scope
    companies: list[str] = Field(default_factory=list, max_length=8)
    sources: list[Source] = Field(default_factory=list, max_length=12)
    series: list[Series] = Field(default_factory=list, max_length=2)
    synthetic: bool = False


class ExtractionRequest(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    content_base64: str = Field(min_length=1, max_length=4_000_000)


class SearchRequest(BaseModel):
    query: str = Field(min_length=5, max_length=200)


class ExportRequest(BaseModel):
    report: dict
    reviews: dict = Field(default_factory=dict)


@app.get("/", include_in_schema=False)
def home():
    return FileResponse(PRODUCT / "index.html")


@app.get("/api/health")
def health():
    return {"status": "ok", "version": app.version}


@app.get("/api/config")
def public_config():
    """Expose only the public Supabase client configuration to the browser."""
    return {
        "supabase_url": os.environ.get("SUPABASE_URL", "").rstrip("/"),
        "supabase_public_key": os.environ.get("SUPABASE_PUBLISHABLE_KEY") or os.environ.get("SUPABASE_ANON_KEY", ""),
    }


@app.post("/api/extract")
def extract(request: ExtractionRequest):
    try:
        name, text = extract_text(request.name, request.content_base64)
        return {"name": name, "text": text}
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@app.post("/api/research")
def research(request: SearchRequest):
    from .sources import collect_web
    records, warnings = collect_web([request.query.strip()])
    sources = [{"name": row["title"][:200], "text": row["excerpt"][:3500], "reference": row["reference"]}
               for row in records if row["source_type"].endswith("abstract")][:12]
    return {"sources": sources, "warnings": warnings}


def analyze(request: AnalysisRequest):
    started = perf_counter()
    companies = list(dict.fromkeys(name.strip() for name in request.companies if name.strip()))
    if any(len(name) > 80 for name in companies):
        raise ValueError("Company names must be at most 80 characters.")
    if not request.sources and not request.series:
        raise ValueError("Add a source or a monthly series before running an analysis.")
    project = SimpleNamespace(**request.project.model_dump())
    sources = [{"title": s.name, "text": s.text, "reference": s.reference, "type": "Source"}
               for s in request.sources]
    evidence = EvidenceRetrievalAgent().run(sources, f"{project.question} {project.market} {project.region}")
    if not evidence and not request.series:
        raise ValueError("No relevant passages were found. Add a source related to the research question.")
    signals = SignalClassificationAgent().run(evidence)
    topics = TopicDiscoveryAgent().run(evidence)
    forecasts = []
    for item in request.series:
        series = SimpleNamespace(name=item.name, unit=item.unit, points=parse_series(item.csv_text), provenance=None)
        forecasts.append(ForecastAgent().run(series))
    intelligence = VerificationAgent().run(evidence, companies)
    report = ReportAgent().run(project, evidence, signals, topics, companies, request.synthetic)
    report = attach_audit(report, intelligence)
    report["forecasts"] = forecasts
    if not evidence:
        report["method_notes"] = ["Forecasts use lagged monthly observations and a time trend.",
                                  "Walk-forward backtests use earlier observations only.",
                                  "Error bands are descriptive and are not calibrated intervals."]
    report["elapsed_ms"] = round((perf_counter() - started) * 1000)
    return report


@app.post("/api/analyze")
def run_analysis(request: AnalysisRequest):
    try:
        return analyze(request)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@lru_cache(maxsize=1)
def example():
    try:
        data = json.loads((DATA / "verification_demo.json").read_text(encoding="utf-8"))
    except FileNotFoundError:
        data = VERIFICATION_DEMO
    try:
        series_csv = (DATA / "ev_orders_demo.csv").read_text(encoding="utf-8")
    except FileNotFoundError:
        series_csv = EV_ORDERS_CSV
    payload = {
        "project": {"name": "Electric vehicle market", "question": "How do Indian electric vehicle dealer panel market share and competitive risks compare in 2026?",
                    "market": "Electric vehicles", "region": "India", "time_range": "2025–2026"},
        "companies": data["companies"], "synthetic": True,
        "sources": [{"name": row["name"], "text": row["text"], "reference": f"example:{i+1}"}
                    for i, row in enumerate(data["documents"])],
        "series": [{"name": "EV order index", "unit": "index points",
                    "csv_text": series_csv}],
    }
    return {"input": payload, "report": analyze(AnalysisRequest(**payload))}


@app.get("/api/example")
def get_example():
    return example()


@app.get("/api/model")
def model_details():
    _, card = get_model()
    return card


def export_report(request):
    report = dict(request.report)
    report["reviews"] = request.reviews
    return report


@app.post("/api/export/pdf")
def export_pdf(request: ExportRequest):
    from .ml.pdf_report import render_pdf
    try:
        content = render_pdf(export_report(request))
    except (KeyError, TypeError, ValueError) as exc:
        raise HTTPException(400, "The report is incomplete.") from exc
    return Response(content, media_type="application/pdf",
                    headers={"Content-Disposition": 'attachment; filename="market-report.pdf"'})


@app.post("/api/export/markdown")
def export_markdown(request: ExportRequest):
    report = export_report(request)
    try:
        project = report["project"]
        lines = [f"# {project['name']}", "", project["question"], "",
                 f"{project['market']} · {project['region']} · {project['time_range']}", ""]
        if report["is_synthetic_demo"]:
            lines.extend(["Fictional demonstration data.", ""])
        evidence = {item["id"]: item for item in report["evidence"]}
        lines.extend(["## Executive summary", ""])
        lines.extend(f"- {evidence[ref]['text']} [{ref}]" for ref in report["summary_ids"])
        lines.extend(["", "## Claim checks", ""])
        for claim in report["intelligence"]["claims"]:
            review = request.reviews.get(claim["id"], {})
            lines.append(f"- {claim['company']} · {claim['metric']} · {claim['year']} · {claim['value']:g} {claim['unit']} · {claim['status']} [{', '.join(claim['related_evidence_ids'])}]")
            if review:
                lines.append(f"  - Review: {review.get('verdict', '')} {review.get('note', '')}")
        lines.extend(["", "## Indicators", ""])
        lines.extend(f"- {row['label']}: {row['value']:g} {row['unit']} [{', '.join(row['evidence_ids'])}]"
                     for row in report["intelligence"]["indicators"])
        for series in report.get("forecasts", []):
            lines.extend(["", f"## Forecast · {series['name']}", series["method"], ""])
            lines.extend(f"- {p['month']}: {p['prediction']} {series['unit']}" for p in series["forecast"])
            lines.append(series["note"])
        lines.extend(["", "## Evidence register", ""])
        for item in report["evidence"]:
            lines.extend([f"### {item['id']} · {item['source_title']}", item["text"], item["reference"], ""])
        lines.extend(["## Limitations", ""] + [f"- {note}" for note in report["method_notes"]])
        return Response("\n".join(lines), media_type="text/markdown",
                        headers={"Content-Disposition": 'attachment; filename="market-report.md"'})
    except (KeyError, TypeError, ValueError) as exc:
        raise HTTPException(400, "The report is incomplete.") from exc

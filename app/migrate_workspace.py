"""Export a previous SQLite workspace for import into the browser workspace."""
import argparse
import json
import os
from pathlib import Path


def export_workspace(database_path):
    database_path = database_path.resolve()
    if not database_path.is_file():
        raise FileNotFoundError(f"Database not found: {database_path}")
    os.environ["MARKET_DATABASE_URL"] = "sqlite:///" + database_path.as_posix()
    from sqlalchemy import inspect, select
    from .database import SessionLocal, engine
    from .models import Project
    from .ml.verification import upgrade_report

    has_reviews = inspect(engine).has_table("claim_reviews")
    projects, reports = [], []
    with SessionLocal() as db:
        for project in db.scalars(select(Project).order_by(Project.id)):
            project_id = f"legacy-project-{project.id}"
            sources = [{"name": doc.name, "text": doc.text, "reference": f"document:{doc.id}"}
                       for doc in project.documents]
            seen = {s["reference"] for s in sources}
            for run in project.runs:
                if not run.research:
                    continue
                for item in run.research.evidence:
                    if item.source_type.endswith("abstract") and item.reference not in seen:
                        sources.append({"name": item.title, "text": item.excerpt, "reference": item.reference})
                        seen.add(item.reference)
            series = [{"name": item.name, "unit": item.unit,
                       "csv_text": "month,value\n" + "\n".join(
                           f"{point['month']},{point['value']}" for point in item.points)}
                      for item in project.series]
            projects.append({
                "id": project_id, "name": project.name, "question": project.question,
                "market": project.market, "region": project.region, "time_range": project.time_range,
                "companies": project.analysis_profile.companies if project.analysis_profile else [],
                "sources": sources, "series": series, "createdAt": project.created_at.isoformat(),
                "synthetic": bool(project.analysis_profile and project.analysis_profile.demo_key in
                                  ("ev-local-v1", "ev-verification-v1")),
            })
            for run in project.runs:
                if not run.local_analysis or not run.local_analysis.report:
                    continue
                report = dict(run.local_analysis.report)
                if "intelligence" not in report:
                    report = upgrade_report(report)
                report["intelligence"].setdefault("indicators", [])
                reviews = {r.claim_id: {"verdict": r.verdict, "note": r.note}
                           for r in run.claim_reviews} if has_reviews else {}
                reports.append({"id": f"legacy-report-{run.id}", "projectId": project_id,
                                "report": report, "reviews": reviews, "createdAt": run.created_at.isoformat()})
    engine.dispose()
    reports.sort(key=lambda r: r["createdAt"], reverse=True)
    return {"version": 1, "projects": projects, "reports": reports}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--database", type=Path, default=Path("data/market.db"))
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    if args.output.exists():
        parser.error("Output already exists. Choose a new file name.")
    data = export_workspace(args.database)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Exported {len(data['projects'])} projects and {len(data['reports'])} reports.")


if __name__ == "__main__":
    main()

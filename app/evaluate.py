"""Run the offline demonstration in a temporary database and measure its output."""
import argparse
import json
import os
from pathlib import Path
import tempfile


def claim_key(claim):
    return tuple(claim[key] for key in ("company", "metric", "year", "value", "unit"))


def score_report(report, gold, documents):
    expected = {claim_key(c): c["status"] for c in gold["claims"]}
    actual = {claim_key(c): c["status"] for c in report["intelligence"]["claims"]}
    matches = set(actual) & set(expected)
    evidence = {e["id"]: e for e in report["evidence"]}
    claims = report["intelligence"]["claims"]
    supported = 0
    for claim in claims:
        item = evidence.get(claim["evidence_id"])
        source = documents.get(claim["reference"], "")
        supported += bool(item and item["text"] == claim["text"] and claim["text"] in source
                          and claim_key(claim) in expected)
    audit = report["intelligence"]["citation_audit"]
    return {
        "unique_expected": len(expected), "unique_extracted": len(actual),
        "claim_precision": round(len(matches) / len(actual), 4) if actual else 0,
        "claim_recall": round(len(matches) / len(expected), 4) if expected else 0,
        "status_accuracy_on_matched": round(sum(actual[k] == expected[k] for k in matches) / len(matches), 4) if matches else 0,
        "source_and_gold_supported_passages": supported, "claim_passages": len(claims),
        "citation_audit": audit,
    }


def evaluate(runs):
    # Configure storage before importing the application database module.
    with tempfile.TemporaryDirectory() as directory:
        previous = os.environ.get("MARKET_DATABASE_URL")
        os.environ["MARKET_DATABASE_URL"] = "sqlite:///" + (Path(directory) / "evaluation.db").as_posix()
        try:
            from .database import Base, SessionLocal, engine
            from .models import ProjectDocument, ResearchRun
            from .schemas import LocalOptions
            from .ml.workflow import create_local_run, ensure_verification_demo, execute_local
            from sqlalchemy import select

            Base.metadata.create_all(engine)
            demo = ensure_verification_demo()
            with SessionLocal() as db:
                project_id = demo["project_id"]
                profile = db.get(ResearchRun, demo["run_id"])
                companies = profile.local_analysis.companies
            ids = [demo["run_id"]]
            for _ in range(runs - 1):
                with SessionLocal() as db:
                    run_id = create_local_run(db, project_id, LocalOptions(
                        companies=companies, include_saved_sources=False
                    )).id
                execute_local(run_id)
                ids.append(run_id)
            gold_path = Path(__file__).parent / "ml/data/verification_gold.json"
            gold = json.loads(gold_path.read_text(encoding="utf-8"))
            results = []
            with SessionLocal() as db:
                documents = {f"document:{d.id}": d.text for d in db.scalars(
                    select(ProjectDocument).where(ProjectDocument.project_id == project_id)
                )}
                for run_id in ids:
                    run = db.get(ResearchRun, run_id)
                    if run.status != "completed":
                        raise RuntimeError(f"Evaluation run failed: {run.error}")
                    result = score_report(run.local_analysis.report, gold, documents)
                    result["elapsed_ms"] = run.telemetry.elapsed_ms
                    result["step_times"] = run.telemetry.step_times
                    result["paid_api_calls"] = run.telemetry.paid_api_calls
                    results.append(result)
            engine.dispose()
            return {"dataset": gold["description"], "runs": results,
                    "scope": "Synthetic fixture only. Human review is needed for real-world factual support and usefulness."}
        finally:
            if previous is None:
                os.environ.pop("MARKET_DATABASE_URL", None)
            else:
                os.environ["MARKET_DATABASE_URL"] = previous


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--runs", type=int, default=3)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    if not 1 <= args.runs <= 20:
        parser.error("--runs must be between 1 and 20")
    result = json.dumps(evaluate(args.runs), indent=2)
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(result + "\n", encoding="utf-8")
    else:
        print(result)


if __name__ == "__main__":
    main()

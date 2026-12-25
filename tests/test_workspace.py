import os
import base64
from io import BytesIO
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

# Use a separate database so tests never change the workspace data.
TEST_DIR = tempfile.TemporaryDirectory()
os.environ["MARKET_DATABASE_URL"] = f"sqlite:///{(Path(TEST_DIR.name) / 'test.db').as_posix()}"
os.environ["MARKET_SEED_DEMO"] = "0"

from fastapi.testclient import TestClient
from sqlalchemy import select

from app.database import SessionLocal, engine
from app.main import app
from app.models import Project


class WorkspaceTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.client = TestClient(app)
        cls.client.__enter__()

    @classmethod
    def tearDownClass(cls):
        cls.client.__exit__(None, None, None)
        engine.dispose()
        TEST_DIR.cleanup()

    def setUp(self):
        with SessionLocal() as db:
            for project in db.scalars(select(Project)).all():
                db.delete(project)
            db.commit()

    def create_project(self):
        response = self.client.post("/api/projects", json={
            "name": " Battery outlook ",
            "question": "What is changing in battery demand?",
            "market": "Batteries",
            "region": "Europe",
            "time_range": "Last 12 months",
        })
        self.assertEqual(response.status_code, 201)
        return response.json()

    def test_project_and_sample_run(self):
        project = self.create_project()
        self.assertEqual(project["name"], "Battery outlook")
        self.assertFalse(project["is_sample"])
        response = self.client.post(f"/api/projects/{project['id']}/runs")
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json()["status"], "queued")
        run = self.client.get(f"/api/runs/{response.json()['id']}").json()
        self.assertEqual(run["status"], "completed")
        self.assertEqual(len(run["plan"]), 4)
        self.assertEqual([step["status"] for step in run["steps"]], ["completed"] * 3)
        self.assertIsNotNone(run["finished_at"])
        self.assertEqual(len(self.client.get(f"/api/runs?project_id={project['id']}").json()), 1)
        self.assertEqual(len(self.client.get("/api/projects").json()), 1)

    def test_invalid_and_missing_resources(self):
        response = self.client.post("/api/projects", json={
            "name": " ", "question": "Question", "market": "Market",
            "region": "Region", "time_range": "Year",
        })
        self.assertEqual(response.status_code, 422)
        self.assertEqual(self.client.get("/api/projects/999").status_code, 404)
        self.assertEqual(self.client.post("/api/projects/999/runs").status_code, 404)
        self.assertEqual(self.client.get("/api/runs/999").status_code, 404)

    def test_failed_step_is_persisted(self):
        project = self.create_project()
        with patch("app.orchestrator.build_plan", side_effect=ValueError("Sample failure")):
            response = self.client.post(f"/api/projects/{project['id']}/runs")
        run = self.client.get(f"/api/runs/{response.json()['id']}").json()
        self.assertEqual(run["status"], "failed")
        self.assertEqual(run["steps"][1]["status"], "failed")
        self.assertEqual(run["error"], "Sample failure")

    def test_workspace_assets(self):
        self.assertEqual(self.client.get("/").status_code, 200)
        self.assertEqual(self.client.get("/static/app.js").status_code, 200)
        self.assertEqual(self.client.get("/static/styles.css").status_code, 200)

    def test_document_research_and_historical_evidence(self):
        project = self.create_project()
        encoded = base64.b64encode(b"Battery demand in Europe grew in the sample survey.").decode()
        response = self.client.post(f"/api/projects/{project['id']}/documents", json={
            "name": "survey.txt", "content_base64": encoded,
        })
        self.assertEqual(response.status_code, 201)
        document_id = response.json()["id"]
        self.assertEqual(len(self.client.get(f"/api/projects/{project['id']}/documents").json()), 1)
        response = self.client.post(f"/api/projects/{project['id']}/research-runs", json={
            "include_web": False, "use_ai": False,
        })
        self.assertEqual(response.status_code, 201)
        run_id = response.json()["id"]
        run = self.client.get(f"/api/runs/{run_id}").json()
        self.assertEqual(run["status"], "completed")
        self.assertEqual(run["research"]["planner_mode"], "rules")
        evidence = self.client.get(f"/api/runs/{run_id}/evidence").json()
        self.assertEqual(evidence[0]["source_type"], "Document")
        self.assertIn("Battery demand", evidence[0]["excerpt"])
        self.assertEqual(self.client.delete(f"/api/projects/{project['id']}/documents/{document_id}").status_code, 204)
        self.assertEqual(len(self.client.get(f"/api/runs/{run_id}/evidence").json()), 1)

    def test_public_research_with_mocked_sources(self):
        project = self.create_project()
        record = {
            "source_type": "OpenAlex abstract", "title": "Battery study",
            "reference": "https://example.org/study", "excerpt": "Battery demand study.",
            "published": "2025",
        }
        with patch("app.sources.collect_web", return_value=([record], ["Crossref unavailable."])):
            response = self.client.post(f"/api/projects/{project['id']}/research-runs", json={})
        run_id = response.json()["id"]
        run = self.client.get(f"/api/runs/{run_id}").json()
        self.assertEqual(run["status"], "completed")
        self.assertEqual(run["research"]["warnings"], ["Crossref unavailable."])
        self.assertEqual(self.client.get(f"/api/runs/{run_id}/evidence").json()[0]["title"], "Battery study")

    def test_research_input_errors_and_empty_results(self):
        project = self.create_project()
        with patch.dict(os.environ, {"OPENAI_API_KEY": ""}):
            self.assertEqual(self.client.post(f"/api/projects/{project['id']}/research-runs", json={
                "use_ai": True,
            }).status_code, 400)
        self.assertEqual(self.client.post(f"/api/projects/{project['id']}/research-runs", json={
            "include_web": False,
        }).status_code, 400)
        self.assertEqual(self.client.post(f"/api/projects/{project['id']}/documents", json={
            "name": "bad.txt", "content_base64": "not base64",
        }).status_code, 400)
        with patch("app.sources.collect_web", return_value=([], ["Openalex could not be queried for one search."])):
            response = self.client.post(f"/api/projects/{project['id']}/research-runs", json={})
        run = self.client.get(f"/api/runs/{response.json()['id']}").json()
        self.assertEqual(run["status"], "failed")
        self.assertEqual(run["steps"][2]["status"], "failed")

    def test_public_collection_uses_local_planning(self):
        project = self.create_project()
        with patch(
            "app.sources.collect_web", return_value=([{
                "source_type": "Crossref metadata", "title": "Study", "reference": "https://example.org",
                "excerpt": "Bibliographic record.", "published": None,
            }], [])
        ):
            response = self.client.post(f"/api/projects/{project['id']}/research-runs", json={"use_ai": False})
        run = self.client.get(f"/api/runs/{response.json()['id']}").json()
        self.assertEqual(run["research"]["planner_mode"], "rules")
        self.assertTrue(run["research"]["queries"])
        self.assertEqual(self.client.post(f"/api/projects/{project['id']}/research-runs",
                                          json={"use_ai": True}).status_code, 400)

    def test_source_parsing(self):
        from app.sources import openalex
        with patch("app.sources.request_json", return_value={"results": [{
            "display_name": "Battery study", "id": "https://openalex.org/W1",
            "publication_year": 2025, "abstract_inverted_index": {"Battery": [0], "demand": [1]},
        }]}):
            result = openalex("battery")
            self.assertEqual(result[0]["excerpt"], "Battery demand")

    def test_pdf_text_extraction(self):
        from app.documents import extract_text
        stream = b"BT /F1 12 Tf 20 100 Td (Battery demand survey) Tj ET"
        objects = [
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
            b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
            b"<< /Length " + str(len(stream)).encode() + b" >>\nstream\n" + stream + b"\nendstream",
        ]
        pdf = b"%PDF-1.4\n"
        offsets = [0]
        for index, obj in enumerate(objects, 1):
            offsets.append(len(pdf))
            pdf += str(index).encode() + b" 0 obj\n" + obj + b"\nendobj\n"
        xref = len(pdf)
        pdf += b"xref\n0 6\n0000000000 65535 f \n"
        for offset in offsets[1:]:
            pdf += f"{offset:010d} 00000 n \n".encode()
        pdf += f"trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF".encode()
        name, text = extract_text("survey.pdf", base64.b64encode(pdf).decode())
        self.assertEqual(name, "survey.pdf")
        self.assertIn("Battery demand survey", text)

    def test_crossref_parsing(self):
        from app.sources import crossref
        with patch("app.sources.request_json", return_value={"message": {"items": [{
            "title": ["&lt;p&gt;Battery study&lt;/p&gt;"], "URL": "https://example.org",
            "abstract": "<jats:p>Battery demand</jats:p>",
        }]}}):
            result = crossref("battery")
            self.assertEqual(result[0]["title"], "Battery study")
            self.assertEqual(result[0]["excerpt"], "Battery demand")

    def test_local_demo_and_report(self):
        with patch("app.sources.collect_web", side_effect=AssertionError("Network should not be used")):
            first = self.client.post("/api/demos/market-intelligence").json()
            second = self.client.post("/api/demos/market-intelligence").json()
        self.assertEqual(first, second)
        run = self.client.get(f"/api/runs/{first['run_id']}").json()
        self.assertEqual(run["status"], "completed", run["error"])
        self.assertTrue(run["local_analysis"]["ready"])
        self.assertTrue(all(step["status"] == "completed" for step in run["steps"]))
        report = self.client.get(f"/api/runs/{first['run_id']}/analysis").json()
        self.assertTrue(report["is_synthetic_demo"])
        self.assertGreater(len(report["evidence"]), 10)
        ids = {item["id"] for item in report["evidence"]}
        self.assertTrue(set(report["summary_ids"]).issubset(ids))
        self.assertEqual(sum(row["count"] for row in report["signals"]), len(ids))
        self.assertTrue(report["topics"])
        self.assertEqual(len(report["companies"]), 3)
        self.assertEqual(len(report["forecasts"][0]["forecast"]), 3)
        self.assertIsNotNone(report["forecasts"][0]["seasonal_score"])
        export = self.client.get(f"/api/runs/{first['run_id']}/report.md")
        self.assertEqual(export.status_code, 200)
        self.assertIn("Synthetic teaching data", export.text)
        self.assertIn("Evidence register", export.text)

    def test_local_analysis_on_user_document(self):
        project = self.create_project()
        self.assertEqual(self.client.post(f"/api/projects/{project['id']}/analysis-runs", json={}).status_code, 400)
        text = b"Battery demand in Europe increased in 2025. Rival battery suppliers competed for new contracts."
        self.client.post(f"/api/projects/{project['id']}/documents", json={
            "name": "research.txt", "content_base64": base64.b64encode(text).decode(),
        })
        response = self.client.post(f"/api/projects/{project['id']}/analysis-runs", json={
            "companies": ["Rival"], "include_saved_sources": False,
        })
        self.assertEqual(response.status_code, 201)
        run = self.client.get(f"/api/runs/{response.json()['id']}").json()
        self.assertEqual(run["status"], "completed", run["error"])
        report = self.client.get(f"/api/runs/{run['id']}/analysis").json()
        self.assertFalse(report["is_synthetic_demo"])
        self.assertEqual(report["companies"][0]["mentions"], 1)
        self.assertTrue(all(item["reference"].startswith("document:") for item in report["evidence"]))

    def test_model_evaluation_is_reproducible(self):
        card = self.client.get("/api/ml/evaluation").json()
        self.assertEqual(card["examples"], card["train_examples"] + card["test_examples"])
        self.assertEqual(card["examples"], 250)
        self.assertEqual(card["test_examples"], 50)
        self.assertIn("character TF-IDF", card["model"])
        self.assertEqual(sum(sum(row) for row in card["confusion_matrix"]), card["test_examples"])
        self.assertGreater(card["accuracy"], card["baseline_accuracy"])
        self.assertTrue(0 <= card["macro_f1"] <= 1)
        self.assertTrue(card["dataset_description"].startswith("250 constructed teaching sentences"))
        self.assertEqual(len(card["labels"]), 5)
        self.assertEqual(self.client.get("/static/intelligence.js").status_code, 200)

    def test_monthly_series_and_backtest(self):
        project = self.create_project()
        csv_text = "month,value\n" + "\n".join(f"2024-{month:02d},{100 + month * 2}" for month in range(1, 13))
        response = self.client.post(f"/api/projects/{project['id']}/series", json={
            "name": "Monthly orders", "unit": "orders", "csv_text": csv_text,
        })
        self.assertEqual(response.status_code, 201)
        run = self.client.post(f"/api/projects/{project['id']}/analysis-runs", json={
            "include_saved_sources": False,
        }).json()
        result = self.client.get(f"/api/runs/{run['id']}").json()
        self.assertEqual(result["status"], "completed", result["error"])
        report = self.client.get(f"/api/runs/{run['id']}/analysis").json()
        series = report["forecasts"][0]
        self.assertEqual(len(series["backtest"]), 3)
        self.assertEqual(series["forecast"][0]["month"], "2025-01")
        self.assertGreaterEqual(series["model_score"]["mae"], 0)
        self.assertIsNone(series["seasonal_score"])
        self.assertEqual(self.client.delete(f"/api/projects/{project['id']}/series/{response.json()['id']}").status_code, 204)
        self.assertEqual(self.client.get(f"/api/runs/{run['id']}/analysis").status_code, 200)
        bad = self.client.post(f"/api/projects/{project['id']}/series", json={
            "name": "Bad", "unit": "units", "csv_text": "month,value\n2024-01,1\n2024-03,2",
        })
        self.assertEqual(bad.status_code, 400)

    def test_bls_snapshot_demo(self):
        with patch("httpx.post", side_effect=AssertionError("Demo must work offline")):
            first = self.client.post("/api/demos/bls-cpi").json()
            second = self.client.post("/api/demos/bls-cpi").json()
        self.assertEqual(first, second)
        report = self.client.get(f"/api/runs/{first['run_id']}/analysis").json()
        self.assertFalse(report["is_synthetic_demo"])
        series = report["forecasts"][0]
        self.assertEqual(len(series["observations"]), 48)
        self.assertEqual(series["source"]["series_code"], "CUUR0000SA0")
        self.assertEqual(series["forecast"][0]["month"], "2025-01")
        self.assertIn("Bureau of Labor Statistics", self.client.get(f"/api/runs/{first['run_id']}/report.md").text)

    def test_verification_demo_review_and_exports(self):
        from pypdf import PdfReader

        first = self.client.post("/api/demos/verification").json()
        self.assertEqual(first, self.client.post("/api/demos/verification").json())
        run_id = first["run_id"]
        report = self.client.get(f"/api/runs/{run_id}/analysis").json()
        self.assertTrue(report["is_synthetic_demo"])
        intel = report["intelligence"]
        self.assertGreater(intel["counts"]["matching sources"], 0)
        self.assertGreater(intel["counts"]["potential conflict"], 0)
        self.assertTrue(intel["comparisons"])
        self.assertTrue(intel["indicators"])
        self.assertEqual(intel["citation_audit"]["unsupported"], [])
        claim_id = intel["claims"][0]["id"]
        path = f"/api/runs/{run_id}/claims/{claim_id}/review"
        self.assertEqual(self.client.put(path, json={"verdict": "accepted", "note": "Checked panel"}).status_code, 200)
        self.assertEqual(self.client.get(f"/api/runs/{run_id}/analysis").json()["reviews"][claim_id]["note"], "Checked panel")
        self.assertEqual(self.client.put(path, json={"verdict": "unknown"}).status_code, 422)
        self.assertEqual(self.client.put(f"/api/runs/{run_id}/claims/C999/review", json={"verdict": "accepted"}).status_code, 404)
        self.assertIn("Checked panel", self.client.get(f"/api/runs/{run_id}/report.md").text)
        pdf = self.client.get(f"/api/runs/{run_id}/report.pdf")
        self.assertEqual(pdf.status_code, 200)
        self.assertEqual(pdf.headers["content-type"], "application/pdf")
        pages = PdfReader(BytesIO(pdf.content)).pages
        self.assertGreater(len(pages), 1)
        self.assertIn("Claim checks", pages[0].extract_text())
        self.assertIn("Checked panel", "".join(page.extract_text() for page in pages))

    def test_upgrade_older_report(self):
        from app.models import ResearchRun

        run_id = self.client.post("/api/demos/market-intelligence").json()["run_id"]
        with SessionLocal() as db:
            analysis = db.get(ResearchRun, run_id).local_analysis
            analysis.report = {key: value for key, value in analysis.report.items() if key != "intelligence"}
            db.commit()
        self.assertNotIn("intelligence", self.client.get(f"/api/runs/{run_id}/analysis").json())
        upgraded = self.client.post(f"/api/runs/{run_id}/verify")
        self.assertEqual(upgraded.status_code, 200)
        self.assertIn("citation_audit", upgraded.json()["intelligence"])
        self.assertEqual(self.client.post("/api/runs/999999/verify").status_code, 404)

    def test_run_telemetry_and_health(self):
        self.assertEqual(self.client.get("/api/health").json()["status"], "ok")
        run_id = self.client.post("/api/demos/verification").json()["run_id"]
        timing = self.client.get(f"/api/runs/{run_id}/telemetry").json()
        self.assertGreater(timing["elapsed_ms"], 0)
        self.assertEqual(len(timing["step_times"]), 7)
        self.assertEqual(timing["paid_api_calls"], 0)
        self.assertEqual(self.client.get(f"/api/runs/{run_id}/analysis").json()["telemetry"], timing)
        self.assertEqual(self.client.get("/api/runs/999999/telemetry").status_code, 404)

    def test_local_model_failure_is_recorded(self):
        project = self.create_project()
        text = b"Battery demand in Europe increased in 2025 as fleet operators placed new orders."
        self.client.post(f"/api/projects/{project['id']}/documents", json={
            "name": "battery.txt", "content_base64": base64.b64encode(text).decode(),
        })
        with patch("app.ml.agents.get_model", side_effect=RuntimeError("Model unavailable")):
            response = self.client.post(f"/api/projects/{project['id']}/analysis-runs", json={})
        run_id = response.json()["id"]
        run = self.client.get(f"/api/runs/{run_id}").json()
        self.assertEqual(run["status"], "failed")
        self.assertIn("Model unavailable", run["error"])
        self.assertEqual(run["steps"][2]["status"], "failed")
        self.assertEqual(len(self.client.get(f"/api/runs/{run_id}/telemetry").json()["step_times"]), 3)

    def test_public_source_timeout_is_partial_failure(self):
        import httpx
        from app.sources import collect_web, request_json

        with patch("app.sources.httpx.get", side_effect=httpx.ReadTimeout("timeout")) as request:
            with self.assertRaises(httpx.ReadTimeout):
                request_json("https://example.com", {})
            self.assertEqual(request.call_count, 2)
        with patch("app.sources.openalex", side_effect=httpx.ReadTimeout("timeout")) as unavailable, patch(
            "app.sources.crossref", return_value=[{"reference": "example", "title": "Available"}]
        ):
            unavailable.__name__ = "openalex"
            records, warnings = collect_web(["battery demand"])
        self.assertEqual(len(records), 1)
        self.assertTrue(warnings)

    def test_browser_workspace_migration(self):
        import json
        import subprocess
        import sys

        demo = self.client.post("/api/demos/verification").json()
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "workspace.json"
            subprocess.run([sys.executable, "-m", "app.migrate_workspace", "--database",
                            str(engine.url.database), "--output", str(output)],
                           check=True, capture_output=True, text=True)
            data = json.loads(output.read_text(encoding="utf-8"))
        self.assertEqual(data["version"], 1)
        self.assertTrue(any(p["id"] == f"legacy-project-{demo['project_id']}" for p in data["projects"]))
        self.assertTrue(any(r["id"] == f"legacy-report-{demo['run_id']}" for r in data["reports"]))


if __name__ == "__main__":
    unittest.main()

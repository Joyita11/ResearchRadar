from io import BytesIO
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient
from pypdf import PdfReader

from app.academic import Document, compare, profile
from app.web import app


DOCUMENT = {
    "title": "Traffic Scene Intelligence and Congestion Clearance Prediction",
    "question": "How accurately can we predict congestion clearance time?",
    "text": """Declaration
This is a declaration about a random forest and unrelated work.
Abstract
The objective of this study is to predict congestion clearance time from traffic video.
We propose a system combining YOLOv8 object detection and DeepSORT tracking.
Methodology
The method uses an LSTM to predict clearance time on an urban traffic dataset.
Results
We evaluate the predictions using MAE on held-out recordings.
Conclusion
Future work will test the system in adverse weather conditions.
References
Random forest classification in a bibliography entry.
""",
}
PAPER = {
    "title": "Vehicle detection and traffic congestion monitoring",
    "url": "https://doi.org/10.1234/example",
    "doi": "10.1234/example",
    "year": 2024,
    "authors": ["Example Author"],
    "abstract": "We use YOLO for object detection in an urban traffic dataset. We evaluate accuracy.",
    "provider": "Crossref",
}


class AcademicTests(unittest.TestCase):
    def test_manuscript_pdf_export(self):
        with TestClient(app) as client:
            response = client.post("/api/academic/manuscript/pdf", json={
                "title": "Study draft",
                "sections": [{"title": "Methods", "text": "A held-out evaluation was used. [R1]"}],
                "references": ["[R1] Author. 2024. Related study."],
            })
            self.assertEqual(response.status_code, 200)
            text = " ".join(page.extract_text() or "" for page in PdfReader(BytesIO(response.content)).pages)
            self.assertIn("Study draft", text)
            self.assertIn("Related study", text)
            self.assertEqual(client.post("/api/academic/manuscript/pdf", json={"title": ""}).status_code, 422)

    def test_search_reuses_successful_results(self):
        from app.academic import _cached_fetch, collect
        _cached_fetch.cache_clear()
        try:
            with patch("app.academic._fetch", return_value=[PAPER]) as fetch:
                first, _ = collect(["unique cache test", "unique cache test"])
                second, _ = collect(["unique cache test"])
                self.assertEqual(len(first), 2)
                self.assertEqual(first, second)
                self.assertEqual(fetch.call_count, 2)
        finally:
            _cached_fetch.cache_clear()
    def test_pdf_table_and_out_of_scope_are_not_findings(self):
        document = Document(title="Traffic study", text="""Table of contents
Chapter 1 Introduction
Introduction
Table 1.1: Project scope In scope Out of scope
Multi-step forecasting with Random forest and simulation.
Formal feature selection methods were not run in this project.
Methodology
We train an LSTM to predict the next traffic density class.
We reuse YOLO as an existing baseline for vehicle detection.
Out of scope
We would use XGBoost for additional experiments.
References
Random forest classification.
""")
        result = profile(document)
        self.assertNotIn("Random forest", result["methods"])
        self.assertNotIn("XGBoost", result["methods"])
        self.assertNotIn("Simulation", result["methods"])
        self.assertEqual(result["method_roles"]["YOLO"], "Baseline")
        self.assertEqual(result["method_roles"]["LSTM"], "Project method")
        self.assertFalse(any("Table 1.1" in r["text"] for r in result["objectives"]))

    def test_profile_uses_document_sections(self):
        result = profile(Document(**DOCUMENT))
        self.assertIn("YOLO", result["methods"])
        self.assertIn("DeepSORT", result["methods"])
        self.assertIn("LSTM", result["methods"])
        self.assertNotIn("Random forest", result["methods"])
        self.assertTrue(result["objectives"])
        self.assertTrue(result["scope"])
        self.assertTrue(result["queries"])

    def test_comparison_deduplicates_and_limits_claims(self):
        result = compare(Document(**DOCUMENT), [PAPER, {**PAPER, "doi": "https://doi.org/10.1234/example"}])
        self.assertEqual(len(result["papers"]), 1)
        self.assertIn("YOLO", result["comparisons"][0]["shared_methods"])
        self.assertIn("LSTM", result["comparisons"][0]["project_methods_unmentioned"])
        rows = {r["method"]: r for r in result["comparisons"][0]["method_comparison"]}
        self.assertEqual(rows["YOLO"]["status"], "Mentioned in both")
        self.assertTrue(rows["YOLO"]["project_evidence"])
        self.assertTrue(rows["YOLO"]["paper_evidence"])
        self.assertEqual(rows["LSTM"]["status"], "Unmentioned in paper abstract")
        self.assertTrue(any(g.get("assessment") for g in result["gaps"]))
        self.assertIn("full papers", result["novelty"])
        self.assertTrue(result["gaps"])
        self.assertTrue(result["future_scope"])

    def test_missing_abstract_and_no_results_are_explicit(self):
        result = compare(Document(**DOCUMENT), [{**PAPER, "abstract": ""}])
        self.assertFalse(result["comparisons"][0]["has_abstract"])
        self.assertEqual(result["comparisons"][0]["project_methods_unmentioned"], [])
        self.assertIn("cannot be assessed", compare(Document(**DOCUMENT), [])["novelty"])

    @patch("app.academic.collect")
    def test_search_and_exports(self, collect):
        collect.return_value = ([PAPER], ["OpenAlex was unavailable for one search."])
        with TestClient(app) as client:
            self.assertEqual(client.get("/assets/academic.js").status_code, 200)
            response = client.post("/api/academic/review", json={**DOCUMENT, "queries": ["traffic clearance"]})
            self.assertEqual(response.status_code, 200)
            report = response.json()
            collect.assert_called_once_with(["traffic clearance"])
            self.assertEqual(report["queries"], ["traffic clearance"])
            self.assertTrue(report["warnings"])
            report["ai_analysis"] = {
                "model": "Qwen test fixture", "generated_at": "2026-01-01T00:00:00Z", "compared_count": 1,
                "sections": {"summary": [{"text": "AI summary from the browser model.", "citations": ["D1", "P1"]}],
                             "novelty": [], "gaps": [], "future_scope": []},
                "comparisons": [{"paper_id": "P1", "text": "AI method comparison fixture.", "citations": ["D1", "P1"]}],
            }
            pdf = client.post("/api/academic/export/pdf", json={"report": report})
            self.assertEqual(pdf.status_code, 200)
            pdf_text = " ".join(page.extract_text() or "" for page in PdfReader(BytesIO(pdf.content)).pages)
            self.assertIn("AI summary from the browser model", pdf_text)
            md = client.post("/api/academic/export/markdown", json={"report": report})
            self.assertEqual(md.status_code, 200)
            self.assertIn("https://doi.org/10.1234/example", md.text)
            self.assertIn("## Assessment of originality", md.text)
            self.assertIn("## AI-generated synthesis", md.text)
            self.assertIn("AI method comparison fixture", md.text)

    def test_manual_comparison_and_validation(self):
        with TestClient(app) as client:
            response = client.post("/api/academic/compare", json={**DOCUMENT, "papers": [PAPER]})
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.json()["papers"][0]["id"], "P1")
            self.assertEqual(client.post("/api/academic/profile", json={"title": "Short", "text": "short"}).status_code, 422)
            self.assertEqual(client.post("/api/academic/export/pdf", json={"report": {}}).status_code, 400)

    @patch("app.academic.collect")
    def test_project_review_combines_documents_and_full_text_papers(self, collect):
        collect.return_value = ([PAPER], [])
        with TestClient(app) as client:
            response = client.post("/api/academic/project-review", json={
                "title": "Traffic intelligence research",
                "question": "How can traffic clearance be predicted?",
                "documents": [
                    {"title": "Main report", "text": "The objective of this study is to predict congestion clearance time from traffic video."},
                    {"title": "Additional findings", "text": "Our method combines YOLO vehicle detection with an LSTM for clearance prediction."},
                ],
                "papers": [{"title": "User supplied full paper", "full_text":
                    "This study applies YOLO detection and LSTM forecasting to traffic observations."}],
                "search": True,
            })
            self.assertEqual(response.status_code, 200)
            report = response.json()
            self.assertEqual(report["source_documents"], ["Main report", "Additional findings"])
            self.assertEqual(len(report["papers"]), 2)
            self.assertTrue(any(p["evidence_basis"] == "Full text" for p in report["papers"]))
            self.assertTrue(report["comparisons"])
            collect.assert_called_once()

    def test_previous_entrypoint_serves_current_workspace(self):
        from app.main import app as previous_app
        client = TestClient(previous_app)
        self.assertIn("Academic review", client.get("/").text)
        self.assertEqual(client.get("/assets/academic.js").status_code, 200)
        response = client.post("/api/academic/profile", json=DOCUMENT)
        self.assertEqual(response.status_code, 200)
        self.assertIn("LSTM", response.json()["methods"])

    @patch("app.academic._fetch")
    def test_provider_failure_keeps_other_results(self, fetch):
        def fetch_provider(provider, query):
            if provider == "OpenAlex":
                raise ValueError("Unavailable")
            return [PAPER]
        fetch.side_effect = fetch_provider
        from app.academic import collect
        papers, warnings = collect(["traffic"])
        self.assertEqual(len(papers), 1)
        self.assertTrue(any("OpenAlex" in warning for warning in warnings))


if __name__ == "__main__":
    unittest.main()

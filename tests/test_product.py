import base64
from io import BytesIO
import unittest

from fastapi.testclient import TestClient
from pypdf import PdfReader

from app.web import app


class ProductTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.client = TestClient(app)
        cls.client.__enter__()

    @classmethod
    def tearDownClass(cls):
        cls.client.__exit__(None, None, None)

    def test_home_and_assets(self):
        page = self.client.get("/")
        self.assertEqual(page.status_code, 200)
        self.assertIn('aria-label="Main navigation"', page.text)
        self.assertNotIn('class="sidebar"', page.text)
        self.assertIn('/assets/ai-synthesis.js',page.text)
        for path in ("/assets/app.js", "/assets/styles.css", "/assets/ai-synthesis.js", "/api/health"):
            self.assertEqual(self.client.get(path).status_code, 200)
        ai_bundle = self.client.get("/assets/ai-engine.js")
        self.assertEqual(ai_bundle.status_code, 200)
        self.assertGreater(len(ai_bundle.content), 1_000_000)

    def test_example_analysis_and_exports(self):
        example = self.client.get("/api/example").json()
        report = self.client.post("/api/analyze", json=example["input"]).json()
        self.assertTrue(report["is_synthetic_demo"])
        self.assertGreater(report["intelligence"]["counts"]["potential conflict"], 0)
        self.assertTrue(report["forecasts"][0]["forecast"])
        self.assertEqual(report["intelligence"]["citation_audit"]["unsupported"], [])
        payload = {"report": report, "reviews": {"C1": {"verdict": "accepted", "note": "Reviewed"}}}
        pdf = self.client.post("/api/export/pdf", json=payload)
        self.assertEqual(pdf.status_code, 200)
        self.assertGreater(len(PdfReader(BytesIO(pdf.content)).pages), 0)
        markdown = self.client.post("/api/export/markdown", json=payload)
        self.assertEqual(markdown.status_code, 200)
        self.assertIn("Reviewed", markdown.text)

    def test_user_source_and_validation(self):
        payload = {
            "project": {"name": "Battery outlook", "question": "What drives battery demand in Europe?",
                        "market": "Batteries", "region": "Europe", "time_range": "2025"},
            "companies": ["Alpha"],
            "sources": [{"name": "Survey", "reference": "document:1",
                         "text": "In 2025 Alpha reported a market share of 30 percent in the battery market in Europe."}],
        }
        result = self.client.post("/api/analyze", json=payload)
        self.assertEqual(result.status_code, 200)
        self.assertFalse(result.json()["is_synthetic_demo"])
        self.assertTrue(result.json()["intelligence"]["claims"])
        payload["sources"] = []
        self.assertEqual(self.client.post("/api/analyze", json=payload).status_code, 400)
        payload["series"] = [{"name": "Orders", "unit": "orders", "csv_text": "month,value\n2025-01,10"}]
        self.assertEqual(self.client.post("/api/analyze", json=payload).status_code, 400)

    def test_extract_and_model(self):
        encoded = base64.b64encode(b"Battery demand increased in Europe in 2025.").decode()
        result = self.client.post("/api/extract", json={"name": "source.txt", "content_base64": encoded})
        self.assertEqual(result.status_code, 200)
        self.assertIn("Battery demand", result.json()["text"])
        card = self.client.get("/api/model").json()
        self.assertEqual(len(card["labels"]), 5)
        self.assertTrue(0 <= card["macro_f1"] <= 1)


if __name__ == "__main__":
    unittest.main()

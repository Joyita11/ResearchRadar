import unittest

from app.ml.verification import VerificationAgent, attach_audit


def passage(number, text, source=None):
    return {"id": f"E{number}", "text": text, "reference": source or f"source:{number}"}


class VerificationTests(unittest.TestCase):
    def test_matching_conflicts_and_comparison(self):
        evidence = [
            passage(1, "In 2025, Alpha held a market share of 30 percent."),
            passage(2, "Alpha reported 30% market share in 2025."),
            passage(3, "Beta held 20% market share in 2025."),
            passage(4, "Gamma reported 18% market share in 2025."),
            passage(5, "Gamma recorded 19% market share in 2025."),
            passage(6, "Alpha recorded 25% market share in 2024."),
        ]
        result = VerificationAgent().run(evidence, ["Alpha", "Beta", "Gamma"])
        self.assertEqual(result["counts"], {"matching sources": 2, "potential conflict": 2, "single source": 2})
        self.assertEqual([row["company"] for row in result["comparisons"][0]["companies"]], ["Alpha", "Beta"])
        self.assertTrue(any(row["value"] == 5 and row["unit"] == "percentage points" for row in result["indicators"]))

    def test_ambiguous_and_duplicate_sources(self):
        evidence = [
            passage(1, "Alpha and Beta held market share of 30% in 2025."),
            passage(2, "Alpha held market share of 30% in 2025 and 25% in 2024."),
            passage(3, "Alpha had market share of 30% in 2025.", "same"),
            passage(4, "In 2025 Alpha reported market share of 30%.", "same"),
        ]
        result = VerificationAgent().run(evidence, ["Alpha", "Beta"])
        self.assertEqual(len(result["claims"]), 2)
        self.assertEqual(result["counts"]["single source"], 2)
        self.assertEqual(result["comparisons"], [])

    def test_missing_citation_is_flagged(self):
        report = {"evidence": [], "summary_ids": ["E99"]}
        intel = {"claims": [], "comparisons": []}
        result = attach_audit(report, intel)
        self.assertEqual(result["intelligence"]["citation_audit"]["unsupported"], ["Highlight E99"])


if __name__ == "__main__":
    unittest.main()

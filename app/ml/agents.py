"""Composable local agents for evidence retrieval and market intelligence."""
from collections import Counter, defaultdict
import re

import numpy as np
from sklearn.decomposition import NMF
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics.pairwise import linear_kernel
from threadpoolctl import threadpool_limits

from .train import LABELS, get_model


def sentences(text: str) -> list[str]:
    parts = re.split(r"(?<=[.!?])\s+(?=[A-Z0-9])|[\r\n]+", text)
    return [part.strip()[:600] for part in parts if len(part.strip()) >= 25]


class EvidenceRetrievalAgent:
    def run(self, sources: list[dict], question: str) -> list[dict]:
        candidates, seen = [], set()
        for source in sources:
            for sentence in sentences(source["text"])[:120]:
                normalized = (source["reference"], " ".join(sentence.lower().split()))
                if normalized in seen:
                    continue
                seen.add(normalized)
                candidates.append({
                    "text": sentence, "source_title": source["title"],
                    "reference": source["reference"], "source_type": source["type"],
                })
        if not candidates:
            return []
        try:
            matrix = TfidfVectorizer(stop_words="english", ngram_range=(1, 2)).fit_transform(
                [item["text"] for item in candidates] + [question]
            )
        except ValueError:
            return []
        scores = linear_kernel(matrix[-1], matrix[:-1]).ravel()
        ordered = sorted(range(len(candidates)), key=lambda i: (-float(scores[i]), i))
        results, source_counts = [], Counter()
        for i in ordered:
            item = candidates[i]
            if scores[i] <= 0.02 or source_counts[item["reference"]] >= 8:
                continue
            source_counts[item["reference"]] += 1
            results.append({**item, "relevance": round(float(scores[i]), 4), "id": f"E{len(results) + 1}"})
            if len(results) == 60:
                break
        return results


class SignalClassificationAgent:
    def run(self, evidence: list[dict]) -> dict:
        if not evidence:
            return {"counts": [{"label": label, "count": 0} for label in LABELS], "card": None}
        model, card = get_model()
        probabilities = model.predict_proba([item["text"] for item in evidence])
        classes = model.named_steps["classifier"].classes_
        counts = Counter()
        for item, scores in zip(evidence, probabilities):
            index = int(np.argmax(scores))
            item["signal"] = str(classes[index])
            item["model_score"] = round(float(scores[index]), 3)
            counts[item["signal"]] += 1
        return {"counts": [{"label": label, "count": counts[label]} for label in LABELS], "card": card}


class TopicDiscoveryAgent:
    def run(self, evidence: list[dict]) -> list[dict]:
        if len(evidence) < 2:
            return []
        vectorizer = TfidfVectorizer(stop_words="english", max_features=2000, ngram_range=(1, 2))
        try:
            matrix = vectorizer.fit_transform([item["text"] for item in evidence])
        except ValueError:
            return []
        count = min(4, matrix.shape[0], matrix.shape[1])
        if count < 2:
            return []
        with threadpool_limits(limits=1):
            model = NMF(n_components=count, init="nndsvda", random_state=42, max_iter=500)
            weights = model.fit_transform(matrix)
        terms = vectorizer.get_feature_names_out()
        assignment = weights.argmax(axis=1)
        topics = []
        for index, component in enumerate(model.components_):
            members = [evidence[i]["id"] for i, topic in enumerate(assignment) if topic == index]
            if not members:
                continue
            top = [str(terms[i]) for i in component.argsort()[-5:][::-1] if component[i] > 0]
            topics.append({"terms": top, "count": len(members), "evidence_ids": members[:5]})
        return sorted(topics, key=lambda item: -item["count"])


class ReportAgent:
    def run(self, project, evidence, signals, topics, companies, is_demo) -> dict:
        timeline = defaultdict(list)
        for item in evidence:
            year = re.search(r"\b(?:19|20)\d{2}\b", item["text"])
            item["period"] = year.group() if year else None
            if year:
                timeline[year.group()].append(item["id"])
        company_rows = []
        for company in companies:
            pattern = re.compile(r"(?<!\w)" + re.escape(company) + r"(?!\w)", re.IGNORECASE)
            matches = [item for item in evidence if pattern.search(item["text"])]
            company_rows.append({
                "name": company, "mentions": len(matches),
                "signals": dict(Counter(item["signal"] for item in matches)),
                "evidence_ids": [item["id"] for item in matches],
            })
        # Select exact evidence sentences, giving each signal category a chance to appear.
        ranked = sorted(evidence, key=lambda item: -(item["relevance"] * (0.5 + item["model_score"] / 2)))
        summary, used_signals = [], set()
        for item in ranked:
            if item["signal"] not in used_signals:
                summary.append(item["id"])
                used_signals.add(item["signal"])
            if len(summary) == 5:
                break
        for item in ranked:
            if len(summary) >= min(5, len(evidence)):
                break
            if item["id"] not in summary:
                summary.append(item["id"])
        card = signals["card"]
        return {
            "project": {"name": project.name, "question": project.question, "market": project.market,
                        "region": project.region, "time_range": project.time_range},
            "is_synthetic_demo": is_demo,
            "summary_ids": summary, "evidence": evidence, "topics": topics,
            "signals": signals["counts"],
            "timeline": [{"year": year, "count": len(ids), "evidence_ids": ids}
                         for year, ids in sorted(timeline.items())],
            "companies": company_rows,
            "model": {key: card[key] for key in (
                "model", "dataset", "dataset_sha256", "accuracy", "macro_f1", "test_examples", "sklearn_version"
            )} if card else None,
            "method_notes": [
                "Summary sentences are extracted verbatim from retrieved evidence.",
                "Signal labels and scores are model predictions and may be wrong.",
                "Year counts reflect the first year explicitly mentioned in each selected sentence.",
                "Company counts reflect text mentions, not market share.",
                "Topics are learned from the retrieved text using NMF.",
            ],
        }

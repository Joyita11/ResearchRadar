"""Train and evaluate the local market-signal classifier."""
import argparse
import csv
from functools import lru_cache
import hashlib
from io import StringIO
import json
import os
from pathlib import Path

import numpy as np
import sklearn
from sklearn.dummy import DummyClassifier
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.pipeline import FeatureUnion
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, confusion_matrix, precision_recall_fscore_support
from sklearn.model_selection import StratifiedKFold, cross_val_score, train_test_split
from sklearn.pipeline import Pipeline
from threadpoolctl import threadpool_limits

from .demo_data import SIGNAL_TRAINING_TSV

DEFAULT_DATA = Path(__file__).parent / "data" / "signal_training.tsv"
LABELS = ("competition", "demand", "innovation", "regulation", "risk")
SEED = 42


def classifier():
    return Pipeline([
        ("features", FeatureUnion([
            ("word", TfidfVectorizer(ngram_range=(1, 2), stop_words="english", sublinear_tf=True)),
            ("character", TfidfVectorizer(analyzer="char_wb", ngram_range=(3, 5), min_df=2,
                                           sublinear_tf=True)),
        ], transformer_weights={"word": 1.0, "character": 0.5})),
        ("classifier", LogisticRegression(class_weight="balanced", max_iter=1500, random_state=SEED)),
    ])


def read_dataset(path: Path):
    rows = list(csv.DictReader(StringIO(dataset_text(path)), delimiter="\t"))
    texts = [row["text"].strip() for row in rows]
    labels = [row["label"].strip() for row in rows]
    if not all(texts) or set(labels) != set(LABELS):
        raise ValueError("Training data must contain text and all five market-signal labels.")
    if len(set(texts)) != len(texts):
        raise ValueError("Training examples must be unique.")
    if min(labels.count(label) for label in LABELS) < 7:
        raise ValueError("Provide at least seven examples per label.")
    return texts, labels


def dataset_text(path: Path):
    if path.is_file():
        return path.read_text(encoding="utf-8")
    if path.resolve() == DEFAULT_DATA.resolve():
        return SIGNAL_TRAINING_TSV
    raise FileNotFoundError(path)


@lru_cache(maxsize=2)
def train_model(dataset_path: str):
    path = Path(dataset_path)
    texts, labels = read_dataset(path)
    train_x, test_x, train_y, test_y = train_test_split(
        texts, labels, test_size=0.2, random_state=SEED, stratify=labels
    )
    with threadpool_limits(limits=1):
        evaluated = classifier().fit(train_x, train_y)
        predicted = evaluated.predict(test_x)
        baseline = DummyClassifier(strategy="most_frequent").fit(np.zeros((len(train_y), 1)), train_y)
        baseline_accuracy = accuracy_score(test_y, baseline.predict(np.zeros((len(test_y), 1))))
        folds = StratifiedKFold(n_splits=5, shuffle=True, random_state=SEED)
        cv = cross_val_score(classifier(), train_x, train_y, cv=folds, scoring="f1_macro")
        precision, recall, f1, support = precision_recall_fscore_support(
            test_y, predicted, labels=LABELS, average=None, zero_division=0
        )
        matrix = confusion_matrix(test_y, predicted, labels=LABELS)
        final_model = classifier().fit(texts, labels)
    features = final_model.named_steps["features"]
    vectorizer = features.transformer_list[0][1]
    terms = vectorizer.get_feature_names_out()
    weights = final_model.named_steps["classifier"].coef_[:, :len(terms)]
    important = {}
    for label, row in zip(final_model.named_steps["classifier"].classes_, weights):
        important[str(label)] = [str(terms[i]) for i in row.argsort()[-8:][::-1]]
    card = {
        "model": "Word and character TF-IDF + class-balanced logistic regression",
        "dataset": path.name,
        "dataset_description": f"{len(texts)} constructed teaching sentences across five market-signal labels; not live market data.",
        "dataset_sha256": hashlib.sha256(dataset_text(path).encode("utf-8")).hexdigest(),
        "sklearn_version": sklearn.__version__,
        "examples": len(texts), "train_examples": len(train_x), "test_examples": len(test_x),
        "seed": SEED, "labels": list(LABELS),
        "accuracy": float(accuracy_score(test_y, predicted)),
        "macro_f1": float(np.mean(f1)),
        "baseline_accuracy": float(baseline_accuracy),
        "cv_f1_mean": float(np.mean(cv)), "cv_f1_std": float(np.std(cv)),
        "per_class": [
            {"label": label, "precision": float(p), "recall": float(r), "f1": float(f), "support": int(s)}
            for label, p, r, f, s in zip(LABELS, precision, recall, f1, support)
        ],
        "confusion_matrix": matrix.tolist(), "top_terms": important,
        "evaluation_note": "Stratified 80/20 holdout with five-fold cross-validation on the training split only. The inference model is then refit on all examples. Results describe constructed teaching examples, not real-world market performance.",
    }
    return final_model, card


def get_model():
    return train_model(os.environ.get("MARKET_TRAINING_DATA", str(DEFAULT_DATA)))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dataset", default=os.environ.get("MARKET_TRAINING_DATA", str(DEFAULT_DATA)))
    parser.add_argument("--output", help="Optional path for the evaluation JSON")
    args = parser.parse_args()
    _, card = train_model(args.dataset)
    output = json.dumps(card, indent=2)
    if args.output:
        destination = Path(args.output)
        destination.parent.mkdir(parents=True, exist_ok=True)
        destination.write_text(output + "\n", encoding="utf-8")
    print(output)


if __name__ == "__main__":
    main()

"""Monthly lag-feature regression with expanding-window backtesting."""
import csv
from io import StringIO
import math
import re

import numpy as np
from sklearn.linear_model import Ridge
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

LAGS = 3
HORIZON = 3


def month_index(value: str) -> int:
    if not re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])", value):
        raise ValueError("Months must use YYYY-MM format.")
    year, month = map(int, value.split("-"))
    if not 1900 <= year <= 2100:
        raise ValueError("Year must be between 1900 and 2100.")
    return year * 12 + month - 1


def format_month(index: int) -> str:
    year, month = divmod(index, 12)
    return f"{year:04d}-{month + 1:02d}"


def parse_series(text: str) -> list[dict]:
    reader = csv.DictReader(StringIO(text.lstrip("\ufeff")))
    if not reader.fieldnames or not {"month", "value"}.issubset(reader.fieldnames):
        raise ValueError("CSV must contain month and value columns.")
    points = []
    for row in reader:
        month = (row.get("month") or "").strip()
        month_index(month)
        try:
            value = float(row.get("value") or "")
        except ValueError as exc:
            raise ValueError("Each value must be numeric.") from exc
        if not math.isfinite(value) or abs(value) > 1e12:
            raise ValueError("Values must be finite and within ±1 trillion.")
        points.append({"month": month, "value": value})
    if not 12 <= len(points) <= 120:
        raise ValueError("Provide 12 to 120 monthly observations.")
    points.sort(key=lambda point: month_index(point["month"]))
    indices = [month_index(point["month"]) for point in points]
    if any(b - a != 1 for a, b in zip(indices, indices[1:])):
        raise ValueError("Months must be consecutive with no duplicates or gaps.")
    return points


def features(values, index, lags):
    return [index] + [values[index - lag] for lag in lags]


def fit_model(values, end, lags):
    start = max(lags)
    x = [features(values, index, lags) for index in range(start, end)]
    y = values[start:end]
    return make_pipeline(StandardScaler(), Ridge(alpha=1.0)).fit(x, y)


def score(actual, predicted):
    errors = np.asarray(actual) - np.asarray(predicted)
    return {"mae": round(float(np.abs(errors).mean()), 3),
            "rmse": round(float(np.sqrt(np.square(errors).mean())), 3)}


class ForecastAgent:
    def run(self, series) -> dict:
        points = series.points
        values = [point["value"] for point in points]
        lags = [1, 2, 3, 12] if len(values) >= 30 else [1, 2, 3]
        test_count = max(3, math.ceil(len(values) * 0.2))
        start = len(values) - test_count
        backtest = []
        for index in range(start, len(values)):
            model = fit_model(values, index, lags)
            prediction = float(model.predict([features(values, index, lags)])[0])
            backtest.append({"month": points[index]["month"], "actual": values[index],
                             "prediction": round(prediction, 3), "baseline": values[index - 1],
                             "seasonal": values[index - 12] if 12 in lags else None})
        actual = [row["actual"] for row in backtest]
        model_score = score(actual, [row["prediction"] for row in backtest])
        baseline_score = score(actual, [row["baseline"] for row in backtest])
        seasonal_score = score(actual, [row["seasonal"] for row in backtest]) if 12 in lags else None
        # This is a descriptive error band, not a calibrated prediction interval.
        band = float(np.quantile([abs(row["actual"] - row["prediction"]) for row in backtest], 0.8))
        model = fit_model(values, len(values), lags)
        history = list(values)
        last_month = month_index(points[-1]["month"])
        forecast = []
        for offset in range(1, HORIZON + 1):
            prediction = float(model.predict([features(history, len(history), lags)])[0])
            history.append(prediction)
            forecast.append({"month": format_month(last_month + offset), "prediction": round(prediction, 3),
                             "lower": round(prediction - band, 3), "upper": round(prediction + band, 3)})
        provenance = series.provenance
        return {
            "name": series.name, "unit": series.unit, "observations": points,
            "backtest": backtest, "forecast": forecast, "model_score": model_score,
            "baseline_score": baseline_score, "band_width": round(band, 3),
            "seasonal_score": seasonal_score,
            "source": {"name": provenance.source, "url": provenance.url, "series_code": provenance.series_code,
                       "retrieved_at": provenance.retrieved_at} if provenance else None,
            "method": "Ridge regression with trend and monthly lags " + ", ".join(map(str, lags)),
            "note": "Expanding-window one-step backtest. Forecasts are recursive. The band uses the 80th percentile of absolute backtest errors and is not a calibrated interval.",
        }

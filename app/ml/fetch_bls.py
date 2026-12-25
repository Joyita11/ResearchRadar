"""Download a reproducible CPI-U snapshot from the public BLS API."""
import argparse
import csv
from datetime import datetime, timezone
import json
from pathlib import Path

import httpx

from .forecast import parse_series

SERIES_ID = "CUUR0000SA0"
ENDPOINT = "https://api.bls.gov/publicAPI/v1/timeseries/data/"
SOURCE_URL = "https://data.bls.gov/timeseries/CUUR0000SA0"


def fetch(start: int, end: int) -> tuple[list[dict], dict]:
    if not 1900 <= start <= end <= 2100 or end - start >= 10:
        raise ValueError("Choose a valid range of at most ten years.")
    response = httpx.post(ENDPOINT, json={"seriesid": [SERIES_ID], "startyear": str(start),
                                          "endyear": str(end)}, timeout=30)
    response.raise_for_status()
    body = response.json()
    if body.get("status") != "REQUEST_SUCCEEDED":
        raise ValueError("BLS did not return a successful response.")
    series = body["Results"]["series"][0]
    if series["seriesID"] != SERIES_ID:
        raise ValueError("Unexpected BLS series.")
    rows = ["month,value"]
    for row in series["data"]:
        if row["period"].startswith("M") and row["period"] != "M13":
            month = int(row["period"][1:])
            rows.append(f"{row['year']}-{month:02d},{row['value']}")
    points = parse_series("\n".join(rows))
    provenance = {"source": "U.S. Bureau of Labor Statistics · CPI-U, not seasonally adjusted",
                  "url": SOURCE_URL, "series_code": SERIES_ID,
                  "retrieved_at": datetime.now(timezone.utc).date().isoformat()}
    return points, provenance


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--start", type=int, default=2021)
    parser.add_argument("--end", type=int, default=2024)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    points, provenance = fetch(args.start, args.end)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with args.output.open("w", newline="", encoding="utf-8") as stream:
        writer = csv.DictWriter(stream, fieldnames=["month", "value"])
        writer.writeheader()
        writer.writerows(points)
    args.output.with_suffix(".json").write_text(json.dumps(provenance, indent=2) + "\n", encoding="utf-8")
    print(f"Saved {len(points)} months to {args.output}")


if __name__ == "__main__":
    main()

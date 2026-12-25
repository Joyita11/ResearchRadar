"""Public source connectors. Results are stored as excerpts with provenance."""
from concurrent.futures import ThreadPoolExecutor
from html import unescape
from html.parser import HTMLParser
import os
import time

import httpx


class TextParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.parts = []

    def handle_data(self, data):
        self.parts.append(data)


def plain_text(value: str) -> str:
    parser = TextParser()
    parser.feed(unescape(value or ""))
    return " ".join(" ".join(parser.parts).split())


def request_json(url: str, params: dict) -> dict:
    contact = os.environ.get("MARKET_CONTACT_EMAIL", "").strip()
    agent = "ResearchRadar/1.0 (research workspace)"
    if contact:
        agent += f" mailto:{contact}"
    for attempt in range(2):
        try:
            response = httpx.get(url, params=params, headers={"User-Agent": agent}, timeout=12)
        except httpx.TimeoutException:
            if attempt == 0:
                continue
            raise
        if attempt == 0 and response.status_code in {429, 502, 503, 504}:
            delay = response.headers.get("Retry-After", "1")
            time.sleep(min(float(delay), 2) if delay.isdigit() else 1)
            continue
        break
    response.raise_for_status()
    return response.json()


def openalex(query: str) -> list[dict]:
    body = request_json("https://api.openalex.org/works", {
        "search": query, "per-page": 3,
        "select": "id,display_name,doi,publication_year,abstract_inverted_index",
    })
    results = []
    for work in body.get("results", []):
        title = work.get("display_name")
        reference = work.get("doi") or work.get("id")
        if not title or not reference:
            continue
        index = work.get("abstract_inverted_index") or {}
        tokens = sorted((position, word) for word, positions in index.items() for position in positions)
        abstract = " ".join(word for _, word in tokens[:500])
        year = str(work["publication_year"]) if work.get("publication_year") else None
        results.append({
            "source_type": "OpenAlex abstract" if abstract else "OpenAlex metadata",
            "title": plain_text(title)[:500], "reference": reference,
            "excerpt": abstract[:3500] or f"Bibliographic record only. Publication year: {year or 'not supplied'}.",
            "published": year,
        })
    return results


def crossref(query: str) -> list[dict]:
    body = request_json("https://api.crossref.org/works", {
        "query.bibliographic": query, "rows": 3,
        "select": "title,URL,published,container-title,abstract",
    })
    results = []
    for item in body.get("message", {}).get("items", []):
        titles = item.get("title") or []
        if not titles or not item.get("URL"):
            continue
        dates = item.get("published", {}).get("date-parts") or [[]]
        published = "-".join(str(part) for part in dates[0]) or None
        abstract = plain_text(item.get("abstract") or "")
        venue = ", ".join(item.get("container-title") or [])
        excerpt = abstract or f"Bibliographic record only. Publication venue: {venue or 'not supplied'}. Date: {published or 'not supplied'}."
        results.append({
            "source_type": "Crossref abstract" if abstract else "Crossref metadata",
            "title": plain_text(titles[0])[:500], "reference": item["URL"],
            "excerpt": excerpt[:3500], "published": published,
        })
    return results


def collect_web(queries: list[str]) -> tuple[list[dict], list[str]]:
    def fetch(task):
        provider, query = task
        try:
            return provider(query), None
        except httpx.HTTPStatusError as exc:
            return [], f"{provider.__name__.capitalize()} returned HTTP {exc.response.status_code} for one search."
        except (httpx.HTTPError, ValueError, KeyError, TypeError):
            return [], f"{provider.__name__.capitalize()} could not be queried for one search."

    tasks = [(provider, query) for query in dict.fromkeys(queries) for provider in (openalex, crossref)]
    with ThreadPoolExecutor(max_workers=4) as pool:
        responses = list(pool.map(fetch, tasks))
    records, warnings, seen = [], [], set()
    for items, warning in responses:
        if warning and warning not in warnings:
            warnings.append(warning)
        for item in items:
            if item["reference"] not in seen:
                seen.add(item["reference"])
                records.append(item)
    return records[:20], warnings

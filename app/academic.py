"""Evidence-based academic review using local text analysis and public scholarly metadata."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from functools import lru_cache
from io import BytesIO
import os
import re
from time import monotonic
from urllib.parse import urlparse
from xml.sax.saxutils import escape

import httpx
from fastapi import APIRouter, HTTPException, Response
from pydantic import BaseModel, Field
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics.pairwise import cosine_similarity

from .sources import plain_text

router = APIRouter(prefix="/api/academic", tags=["Academic review"])

METHODS = {
    "YOLO": r"\byolo(?:v?\d+[a-z]?)?\b", "DeepSORT": r"\bdeep\s?sort\b",
    "SORT": r"\bsort\b", "LSTM": r"\blstms?\b", "CNN": r"\bcnns?\b|convolutional neural",
    "Transformer": r"\btransformers?\b", "Random forest": r"\brandom forests?\b",
    "XGBoost": r"\bxgboost\b", "SVM": r"\bsvms?\b|support vector",
    "Regression": r"\b(?:linear |logistic |ridge )?regression\b",
    "Object detection": r"\bobject detection\b", "Object tracking": r"\b(?:object|vehicle|multi.object) tracking\b",
    "Computer vision": r"\bcomputer vision\b", "Time series": r"\btime.series\b",
    "Neural networks": r"\b(?:deep |artificial )?neural networks?\b",
    "Interviews": r"\b(?:semi.structured )?interviews?\b", "Survey": r"\bsurveys?\b",
    "Experiment": r"\b(?:experiments?|experimental evaluation)\b",
    "Simulation": r"\b(?:simulations?|simulated)\b", "Case study": r"\bcase stud(?:y|ies)\b",
    "Qualitative analysis": r"\bqualitative\b", "Statistical analysis": r"\bstatistical (?:analysis|tests?)\b",
    "Ablation": r"\bablation\b", "Reinforcement learning": r"\breinforcement learning\b",
}
TASKS = {
    "Traffic congestion": r"\b(?:traffic|congestion|traffic flow)\b",
    "Clearance prediction": r"\b(?:clearance (?:time|prediction)|congestion clearance)\b",
    "Forecasting": r"\b(?:forecast\w*|predict\w*)\b",
    "Detection": r"\b(?:detect\w*|detection)\b", "Classification": r"\bclassif\w*\b",
    "Healthcare": r"\b(?:clinical|medical|healthcare|patient\w*)\b",
    "Education": r"\b(?:education|students?|learning outcomes)\b",
    "Finance": r"\b(?:financial|finance|stock prices?)\b",
    "Sentiment analysis": r"\bsentiment analysis\b",
    "Recommendation": r"\brecommend(?:er|ation)\w*\b",
    "Segmentation": r"\bsegment(?:ation|ing)\b",
}
DIMENSIONS = {
    "Data and setting": r"\b(?:dataset|data set|data collected|recordings?|camera|city|cities|urban|rural|participants?|samples?|benchmark)\b",
    "Evaluation": r"\b(?:accuracy|precision|recall|f1|mae|rmse|mape|evaluat\w*|validat\w*|baseline|performance)\b",
    "Robustness": r"\b(?:robust\w*|occlusion|weather|lighting|night|noise|adverse|generaliz\w*|generalis\w*)\b",
    "Limitations": r"\b(?:limitation\w*|limited|challenge\w*|future work|future research)\b",
}
HEADINGS = {
    "abstract": r"abstract|summary",
    "introduction": r"introduction|background|problem statement|research objectives?|objectives?|aims?",
    "methods": r"methodology|methods?|proposed (?:method|approach|system)|approach|system design|implementation",
    "results": r"results?(?: and discussion)?|evaluation|experiments?|discussion",
    "conclusion": r"conclusions?|limitations?|scope",
    "future": r"future (?:work|scope|research|directions?)",
    "related": r"(?:related (?:work|research)|literature review|review of literature|prior work|background and related work)",
    "excluded": r"(?:out of scope|outside (?:the )?scope|excluded work|exclusions)",
    "ignore": r"references|bibliography|acknowledg(?:e)?ments?|declaration|certificate|table of contents|contents|dedication",
}
STOP = set("the and for with from this that these those into using use used are was were has have will can our their its project research study paper system approach method methods based proposed analysis analysis model models data results report introduction abstract objectives objective aim aims through between such also were been which about will more than each".split())


class Document(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    text: str = Field(min_length=40, max_length=150_000)
    question: str = Field(default="", max_length=500)


class ReviewRequest(Document):
    queries: list[str] = Field(default_factory=list, max_length=3)


class Paper(BaseModel):
    title: str = Field(min_length=1, max_length=500)
    url: str = Field(default="", max_length=1000)
    doi: str = Field(default="", max_length=300)
    year: int | None = None
    authors: list[str] = Field(default_factory=list, max_length=12)
    abstract: str = Field(default="", max_length=5000)
    full_text: str = Field(default="", max_length=150_000)
    provider: str = Field(default="User supplied", max_length=40)


class CompareRequest(Document):
    papers: list[Paper] = Field(default_factory=list, max_length=20)


class ResearchDocument(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    text: str = Field(min_length=1, max_length=150_000)


class ProjectReviewRequest(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    question: str = Field(default="", max_length=500)
    documents: list[ResearchDocument] = Field(min_length=1, max_length=12)
    papers: list[Paper] = Field(default_factory=list, max_length=12)
    search: bool = True
    queries: list[str] = Field(default_factory=list, max_length=3)


class LiteratureSearchRequest(BaseModel):
    query: str = Field(min_length=4, max_length=200)


def terms(text, patterns):
    return [name for name, pattern in patterns.items() if re.search(pattern, text, re.I)]


TABLE = re.compile(r"^(?:table|figure|fig\.)\s*\d+(?:[.\-]\d+)*\s*[:.\-–]", re.I)
EXCLUDED = re.compile(r"\b(?:out of scope|outside (?:the )?scope|not (?:used|implemented|included|run|performed|tested|evaluated|available)|were not|was not|only as commented|future work|could be (?:used|implemented)|beyond the scope)\b", re.I)
LIMITATION = re.compile(r"\b(?:unproven|limitation(?:s)?|limited to|lack(?:s|ing)?|not (?:yet )?(?:validated|tested|evaluated)|remains? (?:unknown|uncertain)|cannot generalize)\b", re.I)
TABLE_WORDS = re.compile(r"\b(?:in scope|out of scope|attribute definition purpose|item setting|task type primary method|methodology benchmark|endpoint parameters purpose)\b", re.I)
ACTION = re.compile(r"\b(?:we|our|this (?:study|project|work|system|model)|the (?:proposed|developed|implemented|trained|primary) (?:model|system|method|algorithm|pipeline)|(?:model|system|pipeline|classifier|algorithm) (?:uses?|predicts?|trains?|combines?|receives?|takes?|learns?))\b", re.I)
USE = re.compile(r"\b(?:us(?:e|es|ed|ing)|train(?:s|ed|ing)?|implement(?:s|ed|ing)?|deploy(?:s|ed|ing)?|appl(?:y|ies|ied)|combin(?:e|es|ed|ing)|predict(?:s|ed|ing)?|employ(?:s|ed)?|build|built|develop(?:s|ed)?|propos(?:e|es|ed)|evaluat(?:e|es|ed|ing)|reus(?:e|ed)|baseline|benchmark)\b", re.I)
OBJECTIVE = re.compile(r"\b(?:(?:aim|goal|objective|purpose) (?:of (?:this|the) (?:study|project|research) )?(?:is|was|are|to)|(?:this (?:study|research|project|work)|we) (?:aims?|investigates?|examines?|seek))\b", re.I)


def sentences(text):
    """Extract prose with section provenance and suppress common PDF table blocks."""
    section = "document"
    output = []
    pending = ""
    in_table = False
    in_excluded = False

    def flush():
        nonlocal pending
        for sentence in re.split(r"(?<=[.!?])\s+(?=[A-Z])", pending):
            sentence = " ".join(sentence.split())
            if 35 <= len(sentence) <= 650 and not TABLE_WORDS.search(sentence):
                output.append({"text": sentence, "section": section})
        pending = ""

    for line in text.replace("\r", "").split("\n"):
        line = re.sub(r"^\s*(?:(?:chapter|section)\s+\d+[.:]?\s*|\d+(?:\.\d+)*[.)]?\s+|#+\s*)", "", line, flags=re.I).strip()
        if not line:
            flush()
            continue
        heading = next((key for key, pattern in HEADINGS.items()
                        if re.fullmatch(pattern, line.strip(" :.-"), re.I)), None)
        if not heading and (TABLE.match(line) or TABLE_WORDS.search(line)):
            flush()
            in_table = True
            continue
        if not heading and len(line) < 85 and not re.search(r"[.!?]$", line):
            heading = next((key for key, pattern in HEADINGS.items()
                            if re.match(r"^(?:" + pattern + r")\s*[:–-]\s*\S", line, re.I)), None)
            if heading:
                line = re.split(r"[:–-]\s*", line, maxsplit=1)[-1]
                inline = True
            else:
                inline = False
        else:
            inline = False
        if heading:
            flush()
            section = heading
            in_table = False
            in_excluded = heading == "excluded"
            if not inline:
                continue
        if section in {"ignore", "excluded", "related"} or in_excluded:
            continue
        if in_table:
            # Resume only at a clear prose sentence or a recognized heading.
            if not re.match(r"^(?:We\b|Our\b|This (?:study|project|work|system)\b|The (?:proposed|primary|model|system|method|results)\b|Both models\b|For this (?:study|project)\b)", line, re.I):
                continue
            in_table = False
        if EXCLUDED.search(line) and not (LIMITATION.search(line) and not re.search(r"out of scope|outside (?:the )?scope", line, re.I)):
            flush()
            continue
        if pending and (re.search(r"[.!?]$", pending) or len(pending) + len(line) > 750):
            flush()
        pending = (pending + " " + line).strip()
    flush()
    return output[:1200]


def keywords(text, limit=8):
    tokens = re.findall(r"[A-Za-z][A-Za-z0-9-]{2,}", text.lower())
    counts = {}
    for token in tokens:
        if token not in STOP:
            counts[token] = counts.get(token, 0) + 1
    return sorted(counts, key=lambda x: (-counts[x], x))[:limit]


def profile(document):
    rows = sentences(document.text)
    priority = {"abstract": 0, "introduction": 1, "methods": 2, "results": 3, "conclusion": 4, "future": 5, "document": 6}
    rows = sorted(enumerate(rows), key=lambda row: (priority.get(row[1]["section"], 6), row[0]))
    rows = [row for _, row in rows]

    def select(pattern, preferred=(), predicate=lambda row: True):
        matched = [row for row in rows if re.search(pattern, row["text"], re.I) and predicate(row)]
        matched.sort(key=lambda row: (row["section"] not in preferred, priority.get(row["section"], 6)))
        return matched[:4]

    objectives = select(OBJECTIVE.pattern, ("abstract", "introduction"), lambda r: r["section"] not in {"methods", "results", "future"})
    method_rows = [r for r in rows if r["section"] not in {"future", "conclusion"} and not EXCLUDED.search(r["text"]) and not LIMITATION.search(r["text"]) and
                   USE.search(r["text"]) and (ACTION.search(r["text"]) or r["section"] == "methods")]
    method_roles = {}
    method_passages = {}
    for name, pattern in METHODS.items():
        matches = [r for r in method_rows if re.search(pattern, r["text"], re.I)]
        if matches:
            def role(r):
                if re.search(r"\b(?:inherited|baseline|benchmark|existing|reused|unchanged)\b", r["text"], re.I):
                    return "Baseline"
                if re.search(r"\b(?:propose|proposed|plan to|will use|would use)\b", r["text"], re.I):
                    return "Proposed method"
                return "Project method"
            chosen = next((r for r in matches if role(r) == "Project method"), matches[0])
            method_roles[name] = role(chosen)
            method_passages[name] = chosen["text"][:320]
    method_evidence = []
    for r in method_rows:
        if terms(r["text"], METHODS) and r not in method_evidence:
            method_evidence.append(r)
    method_evidence = method_evidence[:4]
    scope = select(r"\b(?:scope|focus(?:es|ed)? on|limited to|dataset|data collected|study area|participants?|recordings?|evaluated on)\b", ("methods", "abstract", "conclusion"))
    contributions = select(r"\b(?:contribution|novel|propos(?:e|es|ed)|we develop|we present|our (?:method|framework|system))\b", ("abstract", "introduction", "conclusion"))
    future_work = [r for r in rows if r["section"] == "future" or
                   re.search(r"\b(?:future (?:work|research|scope)|further (?:study|research|work)|could be extended)\b", r["text"], re.I)][:4]
    limitations = select(LIMITATION.pattern,
                         ("conclusion", "future", "results"))
    # Use the selected research passages to avoid treating bibliography terms as methods.
    relevant_rows = [r for r in rows if r["section"] in {"abstract", "methods", "introduction"}]
    relevant = " ".join([document.title, document.question] + [r["text"] for r in (relevant_rows or rows)[:100]])
    methods = list(method_roles)
    tasks = terms(relevant, TASKS)
    title_query = " ".join(document.title.split())[:180]
    focused = " ".join(dict.fromkeys(tasks[:3] + methods[:3])) or " ".join(keywords(relevant, 6))
    queries = list(dict.fromkeys(q for q in [document.question.strip()[:180], title_query, focused] if len(q) >= 5))[:3]
    return {"title": document.title, "question": document.question, "objectives": objectives,
            "methods": methods, "method_roles": method_roles, "method_passages": method_passages,
            "method_evidence": method_evidence, "scope": scope,
            "contributions": contributions, "future_work": future_work, "limitations": limitations,
            "tasks": tasks, "keywords": keywords(relevant),
            "queries": queries}


def _fetch(provider, query):
    headers = {"User-Agent": "MarketLabAcademic/1.0" + (
        " (mailto:" + os.environ["MARKET_CONTACT_EMAIL"] + ")" if os.environ.get("MARKET_CONTACT_EMAIL") else "")}
    if provider == "Crossref":
        url = "https://api.crossref.org/works"
        params = {"query.bibliographic": query, "rows": 6,
                  "select": "title,DOI,URL,published,author,abstract"}
    else:
        url = "https://api.openalex.org/works"
        params = {"search": query, "per-page": 6,
                  "select": "id,display_name,doi,publication_year,authorships,abstract_inverted_index"}
        if os.environ.get("OPENALEX_API_KEY"):
            params["api_key"] = os.environ["OPENALEX_API_KEY"]
    response = httpx.get(url, params=params, headers=headers, timeout=9, follow_redirects=False)
    response.raise_for_status()
    data = response.json()
    result = []
    if provider == "Crossref":
        for item in data.get("message", {}).get("items", []):
            title = plain_text((item.get("title") or [""])[0])
            if not title:
                continue
            dates = (item.get("published") or {}).get("date-parts") or [[]]
            authors = [" ".join(filter(None, [a.get("given"), a.get("family")])) for a in (item.get("author") or [])[:8]]
            result.append(Paper(title=title[:500], doi=(item.get("DOI") or "")[:300],
                                url=(item.get("URL") or "")[:1000], year=dates[0][0] if dates[0] else None,
                                authors=[a for a in authors if a], abstract=plain_text(item.get("abstract") or "")[:5000],
                                provider=provider).model_dump())
    else:
        for item in data.get("results", []):
            title = plain_text(item.get("display_name") or "")
            if not title:
                continue
            index = item.get("abstract_inverted_index") or {}
            positions = sorted((p, word) for word, indexes in index.items() for p in indexes)
            abstract = " ".join(word for _, word in positions[:700])
            authors = [a.get("author", {}).get("display_name", "") for a in (item.get("authorships") or [])[:8]]
            doi = item.get("doi") or ""
            result.append(Paper(title=title[:500], doi=doi[:300], url=(doi or item.get("id") or "")[:1000],
                                year=item.get("publication_year"), authors=[a for a in authors if a],
                                abstract=abstract[:5000], provider=provider).model_dump())
    return result


def canonical_doi(doi):
    return re.sub(r"^https?://(?:dx\.)?doi\.org/|^doi:\s*", "", doi.strip(), flags=re.I).lower()


def valid_url(url):
    try:
        parsed = urlparse(url)
        return url if parsed.scheme in {"http", "https"} and parsed.netloc else ""
    except ValueError:
        return ""


@lru_cache(maxsize=256)
def _cached_fetch(provider, query, time_bucket):
    # Best-effort per-process cache. Failed requests are never cached.
    return _fetch(provider, query)


def collect(queries):
    def fetch(task):
        provider, query = task
        try:
            return _cached_fetch(provider, query, int(monotonic() // 300)), None
        except (httpx.HTTPError, ValueError, TypeError, KeyError):
            return [], f"{provider} was unavailable for one search. You can retry or add a paper manually."
    queries = list(dict.fromkeys(q.strip() for q in queries if q.strip()))
    tasks = [(provider, query) for query in queries for provider in ("Crossref", "OpenAlex")]
    with ThreadPoolExecutor(max_workers=6) as pool:
        results = list(pool.map(fetch, tasks))
    return [p for papers, _ in results for p in papers], list(dict.fromkeys(w for _, w in results if w))


def compare(document, papers, queries=None, warnings=None, extracted=None):
    extracted = extracted or profile(document)
    document_rows = sentences(document.text)
    document_rows.sort(key=lambda r: r["section"] not in {"methods", "abstract", "results"})

    def project_quote(pattern):
        return next((r["text"] for r in document_rows if re.search(pattern, r["text"], re.I)), "")

    method_quotes = extracted.get("method_passages", {})
    project_dimensions = {name: project_quote(pattern) for name, pattern in DIMENSIONS.items()}
    unique, dois, titles = [], set(), set()
    for raw in papers:
        paper = dict(raw)
        doi = canonical_doi(paper.get("doi", ""))
        title_key = " ".join(re.findall(r"\w+", paper["title"].lower()))
        if (doi and doi in dois) or title_key in titles:
            # Prefer a record with an abstract when duplicate providers disagree.
            for existing in unique:
                if (doi and canonical_doi(existing.get("doi", "")) == doi) or " ".join(re.findall(r"\w+", existing["title"].lower())) == title_key:
                    if not existing.get("abstract") and paper.get("abstract"):
                        existing.update({k: v for k, v in paper.items() if v})
                    break
            continue
        if doi:
            dois.add(doi)
        titles.add(title_key)
        paper["doi"] = doi
        paper["url"] = valid_url(paper.get("url", "")) or ("https://doi.org/" + doi if doi else "")
        unique.append(paper)
    scores = [0.0] * len(unique)
    if unique:
        corpus = [document.title + " " + document.question + " " + " ".join(extracted["keywords"])] + [
            p["title"] + " " + (p.get("abstract", "") or p.get("full_text", "")[:12000]) for p in unique]
        try:
            matrix = TfidfVectorizer(stop_words="english", ngram_range=(1, 2)).fit_transform(corpus)
            scores = cosine_similarity(matrix[0], matrix[1:]).flatten().tolist()
        except ValueError:
            pass
    ranked = sorted(zip(unique, scores), key=lambda pair: (pair[0].get("provider") != "User supplied", -pair[1]))[:12]
    result_papers, comparisons = [], []
    for i, (paper, score) in enumerate(ranked, 1):
        abstract = paper.get("abstract", "")
        full_text = paper.pop("full_text", "")
        body = " ".join(row["text"] for row in sentences(full_text))[:30000] if full_text else ""
        evidence_text = body or abstract
        basis = "Full text" if body else "Abstract" if abstract else "Metadata only"
        paper_methods = terms(evidence_text, METHODS)
        paper_tasks = terms(evidence_text, TASKS)
        shared = sorted(set(extracted["methods"]) & set(paper_methods))
        shared_tasks = sorted(set(extracted["tasks"]) & set(paper_tasks))
        dimension_evidence = {}
        for name, pattern in DIMENSIONS.items():
            match = re.search(pattern, evidence_text, re.I)
            if match:
                dimension_evidence[name] = evidence_text[max(0, match.start()-100):min(len(evidence_text), match.end()+150)]
        paper.update({"id": f"P{i}", "similarity": round(score, 3), "methods": paper_methods,
                      "tasks": paper_tasks, "dimension_evidence": dimension_evidence, "evidence_basis": basis})
        result_papers.append(paper)
        method_comparison = []
        for method in dict.fromkeys(extracted["methods"] + paper_methods):
            match = re.search(METHODS[method], evidence_text, re.I)
            paper_quote = evidence_text[max(0, match.start()-90):min(len(evidence_text), match.end()+130)] if match else ""
            if not evidence_text:
                status = "Abstract unavailable"
            elif method in shared:
                status = "Mentioned in both"
            elif method in extracted["methods"]:
                status = "Unmentioned in paper " + ("text" if body else "abstract")
            else:
                status = "Unmentioned in project profile"
            method_comparison.append({"method": method, "status": status,
                                      "project_role": extracted.get("method_roles", {}).get(method, ""),
                                      "project_evidence": method_quotes.get(method, ""),
                                      "paper_evidence": paper_quote})
        comparisons.append({"paper_id": paper["id"], "shared_methods": shared, "shared_tasks": shared_tasks,
                            "methods_in_abstract": paper_methods, "has_abstract": bool(abstract),
                            "has_evidence": bool(evidence_text), "evidence_basis": basis,
                            "scope_evidence": dimension_evidence, "method_comparison": method_comparison,
                            "project_methods_unmentioned": sorted(set(extracted["methods"]) - set(paper_methods)) if evidence_text else []})
    gaps = []
    for limitation in extracted.get("limitations", [])[:3]:
        gaps.append({"dimension": "Limitation stated in your document",
                     "suggestion": "Investigate the stated limitation and define an experiment or evidence needed to address it.",
                     "project_evidence": limitation["text"], "related_papers": [],
                     "note": "This is a limitation reported by the document. Verify it against the study results."})
    scope_checks = [
        ("Robustness", "Test under varied conditions and report failure cases.", r"robust|occlusion|weather|lighting|generaliz|generalis"),
        ("Evaluation", "Compare against a relevant baseline using clearly defined metrics and held-out data.", r"baseline|accuracy|precision|mae|rmse|evaluat|validat"),
        ("Data and setting", "Describe the data, sampling and setting, then test transfer to a second setting where feasible.", r"dataset|data set|city|cities|sample|participants|benchmark"),
    ]
    clean_document = " ".join(r["text"] for r in document_rows)
    for name, suggestion, pattern in scope_checks:
        if re.search(pattern, clean_document, re.I) or (name == "Robustness" and "Traffic congestion" in extracted["tasks"]):
            mentioned = [p["id"] for p in result_papers if name in p["dimension_evidence"]]
            missing = [p["id"] for p in result_papers if p["evidence_basis"] != "Metadata only" and name not in p["dimension_evidence"]]
            gaps.append({"dimension": name, "suggestion": suggestion, "related_papers": mentioned,
                         "unmentioned_in_abstracts": missing,
                         "project_evidence": project_dimensions.get(name, ""),
                         "assessment": (f"{len(mentioned)} available abstracts mention {name.lower()}; "
                                        f"{len(missing)} do not mention it. Check the full papers for details."),
                         "note": "Check the full papers and your results before treating this as an unresolved gap."})
    if not gaps:
        gaps.append({"dimension": "Evaluation design",
                     "suggestion": "Define how the proposed contribution will be evaluated and which existing work provides a comparison.",
                     "related_papers": [p["id"] for p in result_papers if "Evaluation" in p["dimension_evidence"]],
                     "note": "Verify the evaluation details in the full papers and your own study."})
    shared_count = sum(bool(c["shared_methods"] or c["shared_tasks"]) for c in comparisons)
    novelty = (f"{shared_count} of {len(comparisons)} retrieved papers share a detected task or method in their abstracts. "
               "Compare the proposed combination, data and evaluation against the full papers before claiming originality."
               if comparisons else "No related papers were available for comparison. Originality cannot be assessed from this search.")
    candidates = []
    for method in extracted["methods"]:
        mentioned = [c["paper_id"] for c in comparisons if method in c["methods_in_abstract"]]
        unmentioned = [c["paper_id"] for c in comparisons if c["has_abstract"] and method not in c["methods_in_abstract"]]
        candidates.append({"method": method, "mentioned_in": mentioned, "unmentioned_in": unmentioned})
    if len(extracted["methods"]) >= 2:
        all_methods = set(extracted["methods"])
        joint = [c["paper_id"] for c in comparisons if all_methods <= set(c["methods_in_abstract"])]
        gaps.append({"dimension": "Method combination",
                     "suggestion": "Check whether prior work combines the proposed methods for the same task and setting. Test each component against the combined approach.",
                     "related_papers": joint,
                     "project_evidence": next((r["text"] for r in extracted["contributions"]), ""),
                     "note": "A shared mention does not establish that the methods were combined. An absent mention does not establish novelty."})
    future = [g["suggestion"] for g in gaps]
    if "Traffic congestion" in extracted["tasks"]:
        future.append("Evaluate clearance-time predictions on independently labeled incidents and report errors by traffic conditions.")
        if "Object detection" in extracted["methods"] or "YOLO" in extracted["methods"]:
            future.append("Measure detection and tracking errors under occlusion and low light, then assess their effect on clearance-time predictions.")
    if "Forecasting" in extracted["tasks"]:
        future.append("Compare predictions at multiple time horizons against a simple historical baseline using a time-separated test set.")
    if not future:
        future = ["Specify a measurable evaluation plan and compare it with relevant full papers."]
    return {"profile": extracted, "papers": result_papers, "comparisons": comparisons, "gaps": gaps,
            "novelty": novelty, "contribution_checks": candidates, "future_scope": future, "queries": queries or [], "warnings": warnings or [],
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "method_notes": ["Profile fields are extracted from your text using rules and named terms.",
                             "Paper ranking uses TF-IDF cosine similarity. Scores measure text overlap only.",
                             "Comparisons use available abstracts. An unmentioned method may still appear in the full paper.",
                             "Suggested gaps are research questions to verify. This search cannot establish novelty or exhaustively cover the literature."]}


class ResearchProfileAgent:
    """Extract evidence and propose search terms from the submitted document."""

    def run(self, document):
        return profile(document)


class LiteratureSearchAgent:
    """Retrieve scholarly records, retaining provider failures as warnings."""

    def run(self, queries):
        return collect(queries)


class EvidenceComparisonAgent:
    """Rank papers and produce evidence-limited comparisons and research questions."""

    def run(self, document, papers, queries, warnings, extracted):
        return compare(document, papers, queries, warnings, extracted)


class ResearchReviewCoordinator:
    def __init__(self):
        self.profile_agent = ResearchProfileAgent()
        self.search_agent = LiteratureSearchAgent()
        self.comparison_agent = EvidenceComparisonAgent()

    def run(self, document):
        extracted = self.profile_agent.run(document)
        queries = list(dict.fromkeys(q.strip()[:200] for q in document.queries if q.strip())) or extracted["queries"]
        papers, warnings = self.search_agent.run(queries)
        return self.comparison_agent.run(document, papers, queries, warnings, extracted)


@router.post("/profile")
def make_profile(document: Document):
    return ResearchProfileAgent().run(document)


@router.post("/review")
def review(document: ReviewRequest):
    return ResearchReviewCoordinator().run(document)


@router.post("/compare")
def compare_supplied(document: CompareRequest):
    return compare(document, [p.model_dump() for p in document.papers], warnings=["Comparison uses supplied papers only."])


@router.post("/project-review")
def review_project(request: ProjectReviewRequest):
    combined = "\n\n".join(d.text.strip() for d in request.documents if d.text.strip())
    if not 40 <= len(combined) <= 150_000:
        raise HTTPException(400, "Combined research documents must contain 40 to 150,000 characters.")
    document = Document(title=request.title, question=request.question, text=combined)
    extracted = profile(document)
    queries = list(dict.fromkeys(q.strip()[:200] for q in request.queries if q.strip())) or extracted["queries"]
    found, warnings = collect(queries) if request.search else ([], [])
    supplied = [p.model_copy(update={"provider": "User supplied"}).model_dump() for p in request.papers]
    result = compare(document, supplied + found, queries if request.search else [], warnings, extracted)
    result["source_documents"] = [d.title for d in request.documents]
    return result


@router.post("/search")
def search_literature(request: LiteratureSearchRequest):
    papers, warnings = collect([request.query.strip()])
    document = Document(title=request.query.strip()[:200], text=request.query.strip() + " scholarly research search")
    ranked = compare(document, papers, [request.query.strip()], warnings)
    return {"papers": ranked["papers"], "warnings": warnings}


class AcademicExport(BaseModel):
    report: dict


class ManuscriptSection(BaseModel):
    title: str = Field(max_length=100)
    text: str = Field(max_length=30_000)


class ManuscriptExport(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    sections: list[ManuscriptSection] = Field(max_length=12)
    references: list[str] = Field(default_factory=list, max_length=200)


@router.post("/manuscript/pdf")
def export_manuscript(request: ManuscriptExport):
    if any(len(ref) > 2000 for ref in request.references):
        raise HTTPException(400, "A reference exceeds 2,000 characters.")
    from .academic_pdf import render_manuscript_pdf
    return Response(render_manuscript_pdf(request.model_dump()), media_type="application/pdf",
                    headers={"Content-Disposition": 'attachment; filename="manuscript.pdf"'})


def report_lines(report):
    profile_data = report["profile"]
    lines = [profile_data["title"], "Academic research review", ""]
    if profile_data.get("question"):
        lines.extend(["Research question", profile_data["question"], ""])
    for key, label in [("objectives", "Objectives"), ("method_evidence", "Method evidence"),
                       ("scope", "Scope"), ("contributions", "Proposed contributions"),
                       ("limitations", "Limitations stated in the document"),
                       ("future_work", "Future work stated in your document")]:
        lines.append(label)
        lines.extend(f"- [{row['section']}] {row['text']}" for row in profile_data.get(key, []))
        if not profile_data.get(key):
            lines.append("- No matching passage extracted.")
        lines.append("")
    lines.extend(["Search queries", *[f"- {q}" for q in report["queries"]], "", "Related literature"])
    comparisons = {c["paper_id"]: c for c in report["comparisons"]}
    for paper in report["papers"]:
        comparison = comparisons[paper["id"]]
        lines.extend([f"{paper['id']} | {paper['title']} ({paper.get('year') or 'year unknown'})",
                      f"Authors: {', '.join(paper.get('authors', [])) or 'Not supplied'}",
                      f"Source: {paper.get('url') or paper.get('doi') or 'Not supplied'}",
                      f"Shared methods: {', '.join(comparison['shared_methods']) or 'None detected'}",
                      f"Shared tasks: {', '.join(comparison['shared_tasks']) or 'None detected'}",
                      "Methodology comparison"])
        for row in comparison.get("method_comparison", []):
            lines.append(f"- {row['method']} | {row['status']}")
            if row["project_evidence"]:
                lines.append(f"  Your document: {row['project_evidence']}")
            if row["paper_evidence"]:
                lines.append(f"  {paper['id']} abstract: {row['paper_evidence']}")
        lines.extend([f"Abstract: {paper.get('abstract') or 'Unavailable'}", ""])
    lines.extend(["Assessment of originality", report["novelty"]])
    for check in report.get("contribution_checks", []):
        lines.append(f"- {check['method']} · mentioned in {', '.join(check['mentioned_in']) or 'none'}; "
                     f"unmentioned in available abstracts {', '.join(check['unmentioned_in']) or 'none'}.")
    lines.extend(["", "Questions to investigate"])
    for gap in report["gaps"]:
        lines.append(f"- {gap['dimension']}: {gap['suggestion']} Related abstracts: {', '.join(gap['related_papers']) or 'None detected'}. {gap['note']}")
        if gap.get("assessment"):
            lines.append(f"  Assessment: {gap['assessment']}")
        if gap.get("project_evidence"):
            lines.append(f"  Your document: {gap['project_evidence']}")
    ai = report.get("ai_analysis")
    if isinstance(ai, dict):
        lines.extend(["", "AI-generated synthesis", f"Model: {ai.get('model', 'Browser AI')}",
                      "Verify generated conclusions against the cited sources."])
        for key, label in [("summary", "Research summary"), ("novelty", "Novelty signals"),
                           ("gaps", "Potential gaps"), ("future_scope", "Future research scope")]:
            lines.extend(["", label])
            for item in ai.get("sections", {}).get(key, []):
                if isinstance(item, dict) and isinstance(item.get("text"), str):
                    citations = ", ".join(str(x) for x in item.get("citations", []) if isinstance(x, str))
                    lines.append(f"- [{citations or 'Source check required'}] {item['text']}")
        if ai.get("comparisons"):
            lines.extend(["", "Paper-by-paper AI comparison"])
            for item in ai["comparisons"]:
                if isinstance(item, dict) and isinstance(item.get("text"), str):
                    label = " (extracted evidence)" if item.get("basis") == "evidence" else ""
                    lines.append(f"- [{item.get('paper_id', 'Paper')}]{label} {item['text']}")
    lines.extend(["", "Future scope", *[f"- {s}" for s in report["future_scope"]], "", "Methods and limitations",
                  *[f"- {s}" for s in report["method_notes"]], *[f"- {s}" for s in report["warnings"]]])
    return lines


@router.post("/export/{format_name}")
def export_academic(format_name: str, request: AcademicExport):
    if format_name not in {"pdf", "markdown"}:
        raise HTTPException(404, "Unknown export format.")
    try:
        lines = report_lines(request.report)
    except (KeyError, TypeError, ValueError) as exc:
        raise HTTPException(400, "The academic report is incomplete.") from exc
    headings = {"Objectives", "Method evidence", "Scope", "Proposed contributions", "Limitations stated in the document", "Future work stated in your document", "Search queries",
                "Related literature", "Assessment of originality", "Questions to investigate",
                "Future scope", "Methods and limitations", "Research question", "Methodology comparison",
                "AI-generated synthesis", "Research summary", "Novelty signals", "Potential gaps",
                "Future research scope", "Paper-by-paper AI comparison"}
    if format_name == "markdown":
        markdown = ["# " + lines[0], "", "*Academic research review*", ""]
        for line in lines[3:]:
            if line in headings:
                markdown.extend(["", "## " + line, ""])
            elif re.match(r"^P\d+ \| ", line):
                markdown.extend(["", "### " + line])
            elif line.startswith("Source: ") and valid_url(line[8:]):
                markdown.append("Source: <" + line[8:] + ">")
            else:
                markdown.append(line if not line.startswith("  ") else "  - " + line.strip())
        return Response("\n".join(markdown), media_type="text/markdown",
                        headers={"Content-Disposition": 'attachment; filename="academic-review.md"'})
    from .academic_pdf import render_academic_pdf
    content = render_academic_pdf(request.report)
    return Response(content, media_type="application/pdf",
                    headers={"Content-Disposition": 'attachment; filename="academic-review.pdf"'})

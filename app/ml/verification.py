"""Conservative, traceable checks for explicitly stated quantitative claims."""
from collections import defaultdict
import re


METRICS = (
    ("market share", r"\bmarket share\b|\bshare of (?:the )?market\b", "%"),
    ("sales share", r"\bsales share\b|\bshare of (?:the )?sales\b", "%"),
    ("order share", r"\border share\b|\bshare of (?:the )?orders\b", "%"),
    ("orders", r"\b(?:orders|order volume)\b", "orders"),
    ("revenue", r"\brevenue\b", "currency"),
    ("price", r"\b(?:price|pricing)\b", "currency"),
)
QUANTITY = re.compile(
    r"(?<![\w.])(?P<currency>₹|\$|INR\s*|USD\s*)?"
    r"(?P<value>\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)"
    r"\s*(?P<unit>%|percent\b|orders\b|million\b|billion\b)?", re.I
)


def _mentions(text, name):
    return bool(re.search(r"(?<!\w)" + re.escape(name) + r"(?!\w)", text, re.I))


def extract_claims(evidence, companies):
    claims = []
    for item in evidence:
        text = item["text"]
        entities = [name for name in companies if _mentions(text, name)]
        years = set(re.findall(r"\b(?:19|20)\d{2}\b", text))
        # A share sentence can also contain the word orders. Prefer the explicit share metric.
        matches = [(name, unit) for name, pattern, unit in METRICS if re.search(pattern, text, re.I)]
        if any(name.endswith("share") for name, _ in matches):
            matches = [pair for pair in matches if pair[0] != "orders"]
        if len(entities) != 1 or len(years) != 1 or len(matches) != 1:
            continue
        metric, expected = matches[0]
        quantities = []
        for match in QUANTITY.finditer(text):
            currency, unit = match.group("currency"), (match.group("unit") or "").lower()
            if expected == "%" and unit in ("%", "percent"):
                quantities.append((float(match.group("value").replace(",", "")), "%"))
            elif expected == "orders" and unit == "orders":
                quantities.append((float(match.group("value").replace(",", "")), "orders"))
            elif expected == "currency" and currency and unit in ("", "million", "billion"):
                code = "INR" if currency.strip().upper() in ("₹", "INR") else "USD"
                multiplier = {"": 1, "million": 1_000_000, "billion": 1_000_000_000}[unit]
                quantities.append((float(match.group("value").replace(",", "")) * multiplier, code))
        if len(quantities) != 1:
            continue
        value, unit = quantities[0]
        claims.append({
            "id": f"C{len(claims) + 1}", "company": entities[0], "metric": metric,
            "year": next(iter(years)), "value": value, "unit": unit,
            "evidence_id": item["id"], "reference": item["reference"], "text": text,
        })
    return claims


def assess_claims(claims):
    groups = defaultdict(list)
    for claim in claims:
        key = (claim["company"].casefold(), claim["metric"], claim["year"], claim["unit"])
        groups[key].append(claim)
    for group in groups.values():
        values = {claim["value"] for claim in group}
        for claim in group:
            same = [other for other in group if other["value"] == claim["value"]]
            references = {other["reference"] for other in same}
            claim["status"] = ("potential conflict" if len(values) > 1 else
                               "matching sources" if len(references) > 1 else "single source")
            claim["related_evidence_ids"] = list(dict.fromkeys(other["evidence_id"] for other in group))
            claim["source_count"] = len(references)
    return groups


class VerificationAgent:
    def run(self, evidence, companies):
        claims = extract_claims(evidence, companies)
        groups = assess_claims(claims)
        comparisons = []
        by_metric = defaultdict(list)
        for group in groups.values():
            if len({c["value"] for c in group}) == 1:
                claim = group[0]
                by_metric[(claim["metric"], claim["year"], claim["unit"])].append({
                    "company": claim["company"], "value": claim["value"],
                    "evidence_ids": list(dict.fromkeys(c["evidence_id"] for c in group)),
                })
        for (metric, year, unit), rows in sorted(by_metric.items()):
            if len(rows) > 1:
                comparisons.append({"metric": metric, "year": year, "unit": unit,
                                    "companies": sorted(rows, key=lambda r: (-r["value"], r["company"]))})
        indicators = []
        for comparison in comparisons:
            first, second = comparison["companies"][:2]
            unit = "percentage points" if comparison["unit"] == "%" else comparison["unit"]
            indicators.append({
                "label": f"{first['company']} minus {second['company']} · {comparison['metric']} · {comparison['year']}",
                "value": round(first["value"] - second["value"], 4), "unit": unit,
                "evidence_ids": first["evidence_ids"] + second["evidence_ids"],
            })
        by_company = defaultdict(list)
        for group in groups.values():
            if len({c["value"] for c in group}) == 1:
                claim = group[0]
                by_company[(claim["company"], claim["metric"], claim["unit"])].append(group)
        for (company, metric, unit), periods in sorted(by_company.items()):
            periods.sort(key=lambda group: group[0]["year"])
            for previous, current in zip(periods, periods[1:]):
                before, after = previous[0], current[0]
                if unit == "%":
                    value, change_unit = after["value"] - before["value"], "percentage points"
                elif before["value"] != 0:
                    value, change_unit = (after["value"] / before["value"] - 1) * 100, "% change"
                else:
                    continue
                indicators.append({
                    "label": f"{company} · {metric} · {before['year']} to {after['year']}",
                    "value": round(value, 4), "unit": change_unit,
                    "evidence_ids": list(dict.fromkeys(c["evidence_id"] for c in previous + current)),
                })
        conflicts = [c for c in claims if c["status"] == "potential conflict"]
        actions = []
        if conflicts:
            actions.append("Check conflicting figures against the original sources and confirm their scope.")
        if any(c["status"] == "single source" for c in claims):
            actions.append("Seek another source for single-source figures.")
        if comparisons:
            actions.append("Confirm geography, definitions and sampling before using company comparisons.")
        if not claims:
            actions.append("Add passages naming one company, one metric, a year and a measurable value.")
        return {
            "claims": claims, "comparisons": comparisons, "indicators": indicators, "actions": actions,
            "counts": {status: sum(c["status"] == status for c in claims)
                       for status in ("matching sources", "potential conflict", "single source")},
            "limitations": [
                "Checks cover explicit numeric claims about named companies in retrieved passages.",
                "Different source references can repeat the same underlying data. Matching figures do not establish truth.",
                "Comparisons assume comparable definitions and scope. Conflicts may reflect different samples.",
            ],
        }


def upgrade_report(report):
    intelligence = VerificationAgent().run(
        report["evidence"], [row["name"] for row in report["companies"]]
    )
    return attach_audit(report, intelligence)


def attach_audit(report, intelligence):
    """Check that report references resolve to the saved evidence snapshot."""
    evidence = {item["id"]: item for item in report["evidence"]}
    checks = []
    for ref in report["summary_ids"]:
        checks.append({"item": f"Highlight {ref}", "supported": ref in evidence})
    for claim in intelligence["claims"]:
        item = evidence.get(claim["evidence_id"])
        checks.append({"item": f"Claim {claim['id']}",
                       "supported": bool(item and item["text"] == claim["text"])})
    for comparison in intelligence["comparisons"]:
        for row in comparison["companies"]:
            checks.append({"item": f"Comparison: {row['company']}",
                           "supported": bool(row["evidence_ids"]) and
                           all(ref in evidence for ref in row["evidence_ids"])})
    for indicator in intelligence.get("indicators", []):
        checks.append({"item": f"Indicator: {indicator['label']}",
                       "supported": bool(indicator["evidence_ids"]) and
                       all(ref in evidence for ref in indicator["evidence_ids"])})
    intelligence["citation_audit"] = {
        "checked": len(checks), "supported": sum(c["supported"] for c in checks),
        "unsupported": [c["item"] for c in checks if not c["supported"]],
    }
    return {**report, "intelligence": intelligence}

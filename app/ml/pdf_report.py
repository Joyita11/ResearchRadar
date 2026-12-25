"""Render a self-contained, local PDF from a saved analysis snapshot."""
from io import BytesIO
from pathlib import Path
from xml.sax.saxutils import escape

import reportlab
from reportlab.lib import colors
from reportlab.lib.enums import TA_LEFT
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import inch
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer


def _fonts():
    if "MarketVera" not in pdfmetrics.getRegisteredFontNames():
        directory = Path(reportlab.__file__).parent / "fonts"
        pdfmetrics.registerFont(TTFont("MarketVera", str(directory / "Vera.ttf")))
        pdfmetrics.registerFont(TTFont("MarketVeraBold", str(directory / "VeraBd.ttf")))


def render_pdf(report):
    _fonts()
    output = BytesIO()
    doc = SimpleDocTemplate(output, pagesize=(8.27 * inch, 11.69 * inch),
                            rightMargin=0.75 * inch, leftMargin=0.75 * inch,
                            topMargin=0.8 * inch, bottomMargin=0.8 * inch,
                            title=report["project"]["name"], author="Market Intelligence Workspace")
    styles = {
        "title": ParagraphStyle("title", fontName="MarketVeraBold", fontSize=21, leading=27,
                                textColor=colors.HexColor("#192b46"), spaceAfter=14),
        "heading": ParagraphStyle("heading", fontName="MarketVeraBold", fontSize=13, leading=18,
                                  textColor=colors.HexColor("#305b96"), spaceBefore=15, spaceAfter=7,
                                  keepWithNext=True),
        "body": ParagraphStyle("body", fontName="MarketVera", fontSize=9, leading=14,
                               textColor=colors.HexColor("#28364a"), spaceAfter=7, alignment=TA_LEFT,
                               splitLongWords=True),
        "small": ParagraphStyle("small", fontName="MarketVera", fontSize=8, leading=12,
                                textColor=colors.HexColor("#51647c"), spaceAfter=6, splitLongWords=True),
    }
    story = []

    def add(text, style="body"):
        story.append(Paragraph(escape(str(text)).replace("\n", "<br/>"), styles[style]))

    def heading(text):
        add(text, "heading")

    project = report["project"]
    add("MARKET INTELLIGENCE  /  RESEARCH REPORT", "small")
    add(project["name"], "title")
    add(project["question"])
    add(f"{project['market']} | {project['region']} | {project['time_range']}", "small")
    if report["is_synthetic_demo"]:
        add("Synthetic teaching data. Companies, figures and sources are fictional.", "small")
    evidence = {item["id"]: item for item in report["evidence"]}
    if evidence:
        heading("Evidence highlights")
        for ref in report["summary_ids"]:
            add(f"[{ref}] {evidence[ref]['text']}")
    intel = report.get("intelligence")
    if intel:
        heading("Claim checks")
        audit = intel.get("citation_audit")
        if audit:
            add(f"Citation coverage: {audit['supported']} of {audit['checked']} references checked.", "small")
            if audit["unsupported"]:
                add("Unsupported references: " + ", ".join(audit["unsupported"]), "small")
        for claim in intel["claims"]:
            review = report.get("reviews", {}).get(claim["id"])
            add(f"{claim['id']} | {claim['company']} | {claim['metric']} | {claim['year']} | "
                f"{claim['value']:g} {claim['unit']} | {claim['status']}")
            add(f"Evidence: {', '.join(claim['related_evidence_ids'])}", "small")
            if review:
                add(f"Human review: {review['verdict']} - {review['note']}", "small")
        if not intel["claims"]:
            add("No explicit numeric claims met the extraction rules.")
        heading("Company comparisons")
        for comparison in intel["comparisons"]:
            add(f"{comparison['metric']} | {comparison['year']} | {comparison['unit']}")
            for row in comparison["companies"]:
                add(f"{row['company']}: {row['value']:g} [{', '.join(row['evidence_ids'])}]", "small")
        if not intel["comparisons"]:
            add("No comparable, non-conflicting figures were found.")
        heading("Calculated indicators")
        for row in intel.get("indicators", []):
            add(f"{row['label']}: {row['value']:g} {row['unit']} [{', '.join(row['evidence_ids'])}]")
        if not intel.get("indicators"):
            add("No supported changes or gaps calculated.")
        heading("Suggested research actions")
        for action in intel["actions"]:
            add(f"- {action}")
        for note in intel["limitations"]:
            add(note, "small")
    for series in report.get("forecasts", []):
        heading(f"Forecast: {series['name']}")
        add(f"{series['method']} | {series['unit']}")
        add(f"Backtest MAE {series['model_score']['mae']} | Naive MAE {series['baseline_score']['mae']}")
        for point in series["forecast"]:
            add(f"{point['month']}: {point['prediction']} (band {point['lower']} to {point['upper']})", "small")
        if series.get("source"):
            add(f"Source: {series['source']['name']} | {series['source']['url']}", "small")
        add(series["note"], "small")
    if evidence:
        heading("Evidence register")
        for item in report["evidence"]:
            add(f"[{item['id']}] {item['source_title']}")
            add(item["text"])
            add(f"{item['reference']} | {item['signal']}", "small")
            story.append(Spacer(1, 3))
    heading("Method and limitations")
    for note in report["method_notes"]:
        add(f"- {note}")

    def footer(canvas, document):
        canvas.saveState()
        canvas.setStrokeColor(colors.HexColor("#d6dfea"))
        canvas.line(document.leftMargin, 0.58 * inch, document.pagesize[0] - document.rightMargin, 0.58 * inch)
        canvas.setFont("MarketVera", 8)
        canvas.setFillColor(colors.HexColor("#51647c"))
        canvas.drawString(document.leftMargin, 0.38 * inch, "Market Intelligence Workspace")
        canvas.drawRightString(document.pagesize[0] - document.rightMargin, 0.38 * inch, f"Page {document.page}")
        canvas.restoreState()

    doc.build(story, onFirstPage=footer, onLaterPages=footer)
    return output.getvalue()

"""Readable, evidence-focused academic report export."""
from io import BytesIO
from xml.sax.saxutils import escape, quoteattr

from reportlab.lib import colors
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.pagesizes import A4
from reportlab.platypus import Flowable, Paragraph, SimpleDocTemplate, Spacer, KeepTogether

from .ml.pdf_report import _fonts

INK = colors.HexColor("#192b46")
MUTED = colors.HexColor("#51647c")
ACCENT = colors.HexColor("#5146d8")
GREEN = colors.HexColor("#087b67")
LINE = colors.HexColor("#dce3ef")


class BarChart(Flowable):
    def __init__(self, values, maximum, suffix="", color=ACCENT):
        super().__init__()
        self.values = values
        self.maximum = max(maximum, 1)
        self.suffix = suffix
        self.color = color
        self.height = 22 * len(values) + 8

    def wrap(self, available_width, available_height):
        self.width = available_width
        return self.width, self.height

    def draw(self):
        canvas = self.canv
        label_width = min(125, self.width * .34)
        track_width = self.width - label_width - 42
        canvas.setFont("MarketVera", 8)
        for i, (label, value) in enumerate(self.values):
            y = self.height - 18 - i * 22
            canvas.setFillColor(INK)
            canvas.drawString(0, y + 2, str(label)[:24])
            canvas.setFillColor(LINE)
            canvas.roundRect(label_width, y, track_width, 9, 4, fill=1, stroke=0)
            canvas.setFillColor(self.color)
            width = track_width * min(max(value / self.maximum, 0), 1)
            if width > 0:
                canvas.roundRect(label_width, y, width, 9, min(4, width / 2), fill=1, stroke=0)
            canvas.setFillColor(MUTED)
            canvas.drawRightString(self.width, y + 2, f"{value:g}{self.suffix}")


def render_academic_pdf(report):
    _fonts()
    output = BytesIO()
    profile = report["profile"]
    doc = SimpleDocTemplate(output, pagesize=A4, title=profile["title"], author="ResearchRadar",
                            leftMargin=48, rightMargin=48, topMargin=53, bottomMargin=52)
    base = ParagraphStyle("body", fontName="MarketVera", fontSize=9.5, leading=15,
                          textColor=INK, spaceAfter=7, splitLongWords=True)
    small = ParagraphStyle("small", parent=base, fontSize=8, leading=12, textColor=MUTED)
    title = ParagraphStyle("title", parent=base, fontName="MarketVeraBold", fontSize=22,
                           leading=28, spaceAfter=14)
    heading = ParagraphStyle("heading", parent=base, fontName="MarketVeraBold", fontSize=14,
                             leading=19, textColor=ACCENT, spaceBefore=15, spaceAfter=8, keepWithNext=True)
    sub = ParagraphStyle("sub", parent=base, fontName="MarketVeraBold", fontSize=10.5,
                         leading=15, spaceBefore=8, keepWithNext=True)
    story = []

    def add(value, style=base):
        story.append(Paragraph(escape(str(value)) or "&#160;", style))

    def link(url):
        from .academic import valid_url
        if valid_url(url):
            story.append(Paragraph("<link color='#5146d8' href=" + quoteattr(url) + ">" + escape(url) + "</link>", small))

    add("RESEARCHRADAR  /  ACADEMIC RESEARCH REVIEW", small)
    add(profile["title"], title)
    if profile.get("question"):
        add(profile["question"])
    papers = report["papers"]
    comparisons = report["comparisons"]
    available = sum(bool(c["has_abstract"]) for c in comparisons)
    add(f"{len(papers)} related records  |  {available} available abstracts  |  {len(profile['methods'])} detected methods", small)
    add("Research profile", heading)
    for key, label in [("objectives", "Objectives"), ("scope", "Scope"),
                       ("contributions", "Proposed contributions"), ("limitations", "Limitations stated in the document"),
                       ("future_work", "Future work stated in the document")]:
        add(label, sub)
        for row in (profile.get(key) or [])[:2]:
            add(f"Document · {row['section']} — {row['text']}")
        if not profile.get(key):
            add("No reliable prose passage extracted.", small)
    add("Method evidence", sub)
    passages = {}
    for method in profile["methods"]:
        role = profile.get("method_roles", {}).get(method, "Mentioned")
        passage = profile.get("method_passages", {}).get(method, "")
        if passage:
            passages.setdefault(passage, []).append(f"{method} · {role}")
        else:
            add(f"{method} · {role}", small)
    for passage, labels in passages.items():
        add(" / ".join(labels), sub)
        add(passage, small)
    if not profile["methods"]:
        add("No named methods confidently extracted.", small)
    add("Evidence overview", heading)
    if papers:
        add("Text similarity of top records", sub)
        add("TF-IDF text overlap, shown as a percentage. This is not a quality or novelty score.", small)
        chart = BarChart([(p["id"], round(p["similarity"] * 100)) for p in papers[:6]], 100, "%")
        story[-1].keepWithNext = True
        story.append(chart)
    checks = report.get("contribution_checks", [])
    if checks and available:
        add("Method mentions in available abstracts", sub)
        add(f"Counts are mentions across {available} available abstracts. Full papers may contain additional methods.", small)
        story[-1].keepWithNext = True
        story.append(BarChart([(c["method"], len(c["mentioned_in"])) for c in checks], available, color=GREEN))
    add("Novelty assessment", heading)
    add(report["novelty"])
    add("Potential gaps and future scope", heading)
    for gap in report["gaps"]:
        add(gap["dimension"], sub)
        add(gap["suggestion"])
        if gap.get("assessment"):
            add(gap["assessment"], small)
        add("Related abstracts · " + (", ".join(gap["related_papers"]) or "None detected"), small)
        if gap.get("project_evidence"):
            add("Your document · " + gap["project_evidence"], small)
        add(gap["note"], small)
    for suggestion in report["future_scope"]:
        add("• " + suggestion)
    add("Related literature and comparisons", heading)
    by_id = {c["paper_id"]: c for c in comparisons}
    for paper in papers:
        comparison = by_id[paper["id"]]
        add(f"{paper['id']} · {paper['title']}", sub)
        add(f"{', '.join(paper.get('authors', [])) or 'Authors unavailable'} · {paper.get('year') or 'Year unknown'} · {paper.get('provider', '')}", small)
        link(paper.get("url", ""))
        add("Shared methods · " + (", ".join(comparison["shared_methods"]) or "None detected"))
        add("Shared tasks · " + (", ".join(comparison["shared_tasks"]) or "None detected"))
        if not comparison["has_abstract"]:
            add("Abstract unavailable. Review the source before comparing methods.", small)
        else:
            unmentioned = comparison["project_methods_unmentioned"]
            add("Project methods unmentioned in abstract · " + (", ".join(unmentioned) or "None detected"), small)
            for row in comparison.get("method_comparison", []):
                if row["status"] == "Mentioned in both" and row.get("paper_evidence"):
                    add(f"{row['method']} · Abstract excerpt: {row['paper_evidence']}", small)
        story.append(Spacer(1, 5))
    if not papers:
        add("No related papers were available for comparison.")
    ai = report.get("ai_analysis")
    if isinstance(ai, dict):
        add("AI-generated research synthesis", heading)
        add(f"Model · {ai.get('model', 'Browser AI')} · generated {ai.get('generated_at', '')}", small)
        add("Verify generated conclusions against the cited sources.", small)
        for key, label in [("summary", "Research summary"), ("novelty", "Novelty signals"),
                           ("gaps", "Potential gaps"), ("future_scope", "Future research scope")]:
            rows = ai.get("sections", {}).get(key, [])
            if not rows:
                continue
            add(label, sub)
            for row in rows:
                if isinstance(row, dict) and isinstance(row.get("text"), str):
                    cites = ", ".join(str(x) for x in row.get("citations", []) if isinstance(x, str))
                    add(f"[{cites or 'Source check required'}] {row['text']}")
        if ai.get("comparisons"):
            add("Paper-by-paper AI comparison", sub)
            for row in ai["comparisons"]:
                if isinstance(row, dict) and isinstance(row.get("text"), str):
                    label = " (extracted evidence)" if row.get("basis") == "evidence" else ""
                    add(f"[{row.get('paper_id', 'Paper')}]{label} {row['text']}")
    add("Search record and limitations", heading)
    for query in report["queries"]:
        add("Search · " + query, small)
    for note in report["method_notes"] + report["warnings"]:
        add("• " + note, small)

    def footer(canvas, document):
        width, _ = A4
        canvas.setStrokeColor(LINE)
        canvas.line(48, 38, width - 48, 38)
        canvas.setFont("MarketVera", 8)
        canvas.setFillColor(MUTED)
        canvas.drawString(48, 25, "ResearchRadar Academic Research")
        canvas.drawRightString(width - 48, 25, f"Page {document.page}")

    doc.build(story, onFirstPage=footer, onLaterPages=footer)
    return output.getvalue()


def render_manuscript_pdf(manuscript):
    """Render the author's saved draft and its reference list."""
    _fonts()
    output = BytesIO()
    doc = SimpleDocTemplate(output, pagesize=A4, title=manuscript["title"],
                            leftMargin=55, rightMargin=55, topMargin=50, bottomMargin=48)
    body = ParagraphStyle("manuscript-body", fontName="MarketVera", fontSize=10,
                          leading=16, textColor=INK, spaceAfter=9, splitLongWords=True)
    heading = ParagraphStyle("manuscript-heading", parent=body, fontName="MarketVeraBold",
                             fontSize=14, leading=20, spaceBefore=14, spaceAfter=8, keepWithNext=True)
    title = ParagraphStyle("manuscript-title", parent=heading, fontSize=22, leading=28, spaceAfter=18)
    story = [Paragraph(escape(manuscript["title"]), title)]
    for section in manuscript["sections"]:
        story.append(Paragraph(escape(section["title"]), heading))
        for paragraph in section["text"].split("\n\n"):
            lines = [line.strip() for line in paragraph.splitlines() if line.strip()]
            if lines and lines[0].startswith("|"):
                lines = [" · ".join(cell.strip() for cell in line.strip("|").split("|"))
                         for line in lines if not all(c in "|-: " for c in line)]
            if lines:
                story.append(Paragraph("<br/>".join(escape(line) for line in lines), body))
    story.append(Paragraph("References", heading))
    for reference in manuscript["references"] or ["No references cited."]:
        story.append(Paragraph(escape(reference), body))

    def footer(canvas, document):
        canvas.setFont("MarketVera", 8)
        canvas.setFillColor(MUTED)
        canvas.drawString(55, 26, "ResearchRadar manuscript")
        canvas.drawRightString(A4[0] - 55, 26, str(document.page))

    doc.build(story, onFirstPage=footer, onLaterPages=footer)
    return output.getvalue()

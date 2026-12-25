"""Local task planning for the optional public-source collection workflow."""
from pydantic import BaseModel, Field

from .models import Project


class Plan(BaseModel):
    tasks: list[str] = Field(min_length=2, max_length=6)
    queries: list[str] = Field(min_length=2, max_length=4)


def rule_plan(project: Project) -> Plan:
    market = project.market.strip()
    region = project.region.strip()
    return Plan(
        tasks=[
            f"Define the research scope for {market} in {region}.",
            f"Find background sources on {market} and relevant competitors.",
            f"Collect evidence for the question: {project.question[:225]}",
            f"Record source references, publication dates and evidence gaps for {project.time_range}.",
        ],
        queries=[market[:280], f"{market[:200]} {region[:80]}"],
    )


def make_plan(project: Project, use_ai: bool = False) -> tuple[Plan, str, list[str]]:
    if use_ai:
        raise ValueError("External model planning is unavailable. Use local AI analysis.")
    return rule_plan(project), "rules", []

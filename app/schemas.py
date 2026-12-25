from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field, field_validator


class ProjectCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    question: str = Field(min_length=1, max_length=2000)
    market: str = Field(min_length=1, max_length=120)
    region: str = Field(min_length=1, max_length=120)
    time_range: str = Field(min_length=1, max_length=80)

    @field_validator("*", mode="before")
    @classmethod
    def trim_strings(cls, value):
        return value.strip() if isinstance(value, str) else value


class ProjectRead(ProjectCreate):
    model_config = ConfigDict(from_attributes=True)
    id: int
    is_sample: bool
    created_at: datetime


class StepRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    position: int
    name: str
    status: str
    detail: str | None


class ResearchRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    planner_mode: str
    queries: list[str]
    warnings: list[str]
    use_ai: bool
    include_web: bool


class ResearchOptions(BaseModel):
    use_ai: bool = False
    include_web: bool = True


class LocalOptions(BaseModel):
    companies: list[str] = Field(default_factory=list, max_length=8)
    include_saved_sources: bool = True

    @field_validator("companies")
    @classmethod
    def clean_companies(cls, values):
        cleaned = list(dict.fromkeys(value.strip() for value in values if value.strip()))
        if any(len(value) > 80 for value in cleaned):
            raise ValueError("Company names must be at most 80 characters.")
        return cleaned


class ClaimReviewCreate(BaseModel):
    verdict: str = Field(pattern="^(accepted|rejected|needs_review)$")
    note: str = Field(default="", max_length=2000)


class SeriesCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    unit: str = Field(default="units", min_length=1, max_length=40)
    csv_text: str = Field(min_length=1, max_length=20000)


class SeriesRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    name: str
    unit: str
    points: list[dict]
    created_at: datetime


class LocalAnalysisRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    companies: list[str]
    include_saved_sources: bool
    ready: bool


class DocumentCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    content_base64: str = Field(min_length=1, max_length=7_000_000)


class DocumentRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    name: str
    created_at: datetime


class EvidenceRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    source_type: str
    title: str
    reference: str
    excerpt: str
    published: str | None
    retrieved_at: datetime


class RunRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    project_id: int
    status: str
    created_at: datetime
    finished_at: datetime | None
    plan: list[str] | None
    error: str | None
    steps: list[StepRead]
    research: ResearchRead | None = None
    local_analysis: LocalAnalysisRead | None = None

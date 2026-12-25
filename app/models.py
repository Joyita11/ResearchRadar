from datetime import datetime, timezone

from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, JSON, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .database import Base


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


class Project(Base):
    __tablename__ = "projects"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(120))
    question: Mapped[str] = mapped_column(Text)
    market: Mapped[str] = mapped_column(String(120))
    region: Mapped[str] = mapped_column(String(120))
    time_range: Mapped[str] = mapped_column(String(80))
    is_sample: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    runs: Mapped[list["ResearchRun"]] = relationship(back_populates="project", cascade="all, delete-orphan")
    documents: Mapped[list["ProjectDocument"]] = relationship(back_populates="project", cascade="all, delete-orphan")
    analysis_profile: Mapped["AnalysisProfile | None"] = relationship(back_populates="project", cascade="all, delete-orphan", uselist=False)
    series: Mapped[list["ProjectSeries"]] = relationship(back_populates="project", cascade="all, delete-orphan")


class ResearchRun(Base):
    __tablename__ = "research_runs"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    project_id: Mapped[int] = mapped_column(ForeignKey("projects.id"), index=True)
    status: Mapped[str] = mapped_column(String(20), default="queued")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    plan: Mapped[list | None] = mapped_column(JSON, nullable=True)
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
    project: Mapped[Project] = relationship(back_populates="runs")
    steps: Mapped[list["RunStep"]] = relationship(back_populates="run", cascade="all, delete-orphan", order_by="RunStep.position")
    research: Mapped["ResearchResult | None"] = relationship(back_populates="run", cascade="all, delete-orphan", uselist=False)
    local_analysis: Mapped["LocalAnalysis | None"] = relationship(back_populates="run", cascade="all, delete-orphan", uselist=False)
    claim_reviews: Mapped[list["ClaimReview"]] = relationship(back_populates="run", cascade="all, delete-orphan")
    telemetry: Mapped["RunTelemetry | None"] = relationship(back_populates="run", cascade="all, delete-orphan", uselist=False)


class RunStep(Base):
    __tablename__ = "run_steps"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    run_id: Mapped[int] = mapped_column(ForeignKey("research_runs.id"), index=True)
    position: Mapped[int] = mapped_column(Integer)
    name: Mapped[str] = mapped_column(String(100))
    status: Mapped[str] = mapped_column(String(20), default="pending")
    detail: Mapped[str | None] = mapped_column(Text, nullable=True)
    run: Mapped[ResearchRun] = relationship(back_populates="steps")


class ClaimReview(Base):
    __tablename__ = "claim_reviews"
    run_id: Mapped[int] = mapped_column(ForeignKey("research_runs.id"), primary_key=True)
    claim_id: Mapped[str] = mapped_column(String(20), primary_key=True)
    verdict: Mapped[str] = mapped_column(String(30))
    note: Mapped[str] = mapped_column(Text, default="")
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    run: Mapped[ResearchRun] = relationship(back_populates="claim_reviews")


class RunTelemetry(Base):
    __tablename__ = "run_telemetry"
    run_id: Mapped[int] = mapped_column(ForeignKey("research_runs.id"), primary_key=True)
    elapsed_ms: Mapped[int] = mapped_column(Integer)
    step_times: Mapped[list] = mapped_column(JSON, default=list)
    paid_api_calls: Mapped[int] = mapped_column(Integer, default=0)
    run: Mapped[ResearchRun] = relationship(back_populates="telemetry")


class ProjectDocument(Base):
    __tablename__ = "project_documents"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    project_id: Mapped[int] = mapped_column(ForeignKey("projects.id"), index=True)
    name: Mapped[str] = mapped_column(String(200))
    text: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    project: Mapped[Project] = relationship(back_populates="documents")


class ResearchResult(Base):
    __tablename__ = "research_results"
    run_id: Mapped[int] = mapped_column(ForeignKey("research_runs.id"), primary_key=True)
    use_ai: Mapped[bool] = mapped_column(Boolean, default=False)
    include_web: Mapped[bool] = mapped_column(Boolean, default=True)
    planner_mode: Mapped[str] = mapped_column(String(30), default="pending")
    queries: Mapped[list] = mapped_column(JSON, default=list)
    warnings: Mapped[list] = mapped_column(JSON, default=list)
    run: Mapped[ResearchRun] = relationship(back_populates="research")
    evidence: Mapped[list["Evidence"]] = relationship(cascade="all, delete-orphan", order_by="Evidence.id")


class Evidence(Base):
    __tablename__ = "evidence"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    run_id: Mapped[int] = mapped_column(ForeignKey("research_results.run_id"), index=True)
    source_type: Mapped[str] = mapped_column(String(30))
    title: Mapped[str] = mapped_column(String(500))
    reference: Mapped[str] = mapped_column(Text)
    excerpt: Mapped[str] = mapped_column(Text)
    published: Mapped[str | None] = mapped_column(String(80), nullable=True)
    retrieved_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)


class LocalAnalysis(Base):
    __tablename__ = "local_analyses"
    run_id: Mapped[int] = mapped_column(ForeignKey("research_runs.id"), primary_key=True)
    companies: Mapped[list] = mapped_column(JSON, default=list)
    include_saved_sources: Mapped[bool] = mapped_column(Boolean, default=True)
    report: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    run: Mapped[ResearchRun] = relationship(back_populates="local_analysis")

    @property
    def ready(self) -> bool:
        return self.report is not None


class AnalysisProfile(Base):
    __tablename__ = "analysis_profiles"
    project_id: Mapped[int] = mapped_column(ForeignKey("projects.id"), primary_key=True)
    demo_key: Mapped[str | None] = mapped_column(String(80), unique=True, nullable=True)
    companies: Mapped[list] = mapped_column(JSON, default=list)
    project: Mapped[Project] = relationship(back_populates="analysis_profile")


class ProjectSeries(Base):
    __tablename__ = "project_series"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    project_id: Mapped[int] = mapped_column(ForeignKey("projects.id"), index=True)
    name: Mapped[str] = mapped_column(String(120))
    unit: Mapped[str] = mapped_column(String(40))
    points: Mapped[list] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    project: Mapped[Project] = relationship(back_populates="series")
    provenance: Mapped["SeriesProvenance | None"] = relationship(back_populates="series", cascade="all, delete-orphan", uselist=False)


class SeriesProvenance(Base):
    __tablename__ = "series_provenance"
    series_id: Mapped[int] = mapped_column(ForeignKey("project_series.id"), primary_key=True)
    source: Mapped[str] = mapped_column(String(200))
    url: Mapped[str] = mapped_column(Text)
    retrieved_at: Mapped[str] = mapped_column(String(40))
    series_code: Mapped[str] = mapped_column(String(80))
    series: Mapped[ProjectSeries] = relationship(back_populates="provenance")

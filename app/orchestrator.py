"""Run sample and research workflows with persisted step tracking."""
from .database import SessionLocal
from .models import Project, ResearchResult, ResearchRun, RunStep, utc_now
from .telemetry import track_run

STEP_NAMES = ("Validate request", "Build research plan", "Save plan")


def create_run(db, project_id: int, research_options=None) -> ResearchRun:
    run = ResearchRun(project_id=project_id, status="queued")
    names = STEP_NAMES
    if research_options is not None:
        names = ("Validate request", "Plan research", "Collect sources", "Save evidence")
        run.research = ResearchResult(**research_options.model_dump())
    run.steps = [RunStep(position=i + 1, name=name, status="pending") for i, name in enumerate(names)]
    db.add(run)
    db.commit()
    db.refresh(run)
    return run


def build_plan(project: Project) -> list[str]:
    scope = f"{project.market} in {project.region} ({project.time_range})"
    return [
        f"Define the scope and key terms for {scope}.",
        f"Identify relevant competitors and available sources for {project.market}.",
        f"Collect evidence on market trends for the question: {project.question}",
        f"Compare findings, record source references and note gaps for {scope}.",
    ]


@track_run
def execute_run(run_id: int) -> None:
    with SessionLocal() as db:
        run = db.get(ResearchRun, run_id)
        is_local = run is not None and run.local_analysis is not None
        is_research = run is not None and run.research is not None
    if is_local:
        from .ml.workflow import execute_local
        execute_local(run_id)
        return
    if is_research:
        execute_research(run_id)
        return
    with SessionLocal() as db:
        run = db.get(ResearchRun, run_id)
        if run is None or run.status != "queued":
            return
        run.status = "running"
        db.commit()
        step = None
        try:
            project = db.get(Project, run.project_id)
            for step in run.steps:
                step.status = "running"
                db.commit()
                if step.position == 1:
                    if project is None:
                        raise ValueError("Project is unavailable.")
                    step.detail = "Project scope and research question are available."
                elif step.position == 2:
                    run.plan = build_plan(project)
                    step.detail = f"Prepared {len(run.plan)} research tasks."
                else:
                    if not run.plan:
                        raise ValueError("No research plan was produced.")
                    step.detail = "Research plan saved to the workspace."
                step.status = "completed"
                db.commit()
            run.status = "completed"
            run.finished_at = utc_now()
            db.commit()
        except Exception as exc:
            step_id = step.id if step is not None else None
            db.rollback()
            run = db.get(ResearchRun, run_id)
            if step_id is not None:
                failed_step = db.get(RunStep, step_id)
                if failed_step:
                    failed_step.status = "failed"
                    failed_step.detail = "This step could not be completed."
            run.status = "failed"
            run.error = str(exc)
            run.finished_at = utc_now()
            db.commit()


def execute_research(run_id: int) -> None:
    from sqlalchemy import select
    from .documents import document_evidence
    from .models import Evidence, ProjectDocument
    from .planner import make_plan
    from .sources import collect_web

    with SessionLocal() as db:
        run = db.get(ResearchRun, run_id)
        if run is None or run.status != "queued" or run.research is None:
            return
        run.status = "running"
        db.commit()
        step = None
        try:
            project = db.get(Project, run.project_id)
            if project is None:
                raise ValueError("Project is unavailable.")
            result = run.research
            for step in run.steps:
                step.status = "running"
                db.commit()
                if step.position == 1:
                    step.detail = "Research scope validated."
                elif step.position == 2:
                    plan, mode, warnings = make_plan(project, result.use_ai)
                    run.plan = plan.tasks
                    result.queries = plan.queries
                    result.planner_mode = mode
                    result.warnings = warnings
                    step.detail = f"Prepared {len(plan.tasks)} tasks using {mode} planning."
                elif step.position == 3:
                    documents = db.scalars(select(ProjectDocument).where(ProjectDocument.project_id == project.id)).all()
                    records = document_evidence(documents, f"{project.market} {project.question} {project.region}")
                    if result.include_web:
                        web_records, warnings = collect_web(result.queries)
                        records.extend(web_records)
                        result.warnings = result.warnings + warnings
                    if not records:
                        db.commit()
                        raise ValueError("No relevant evidence was collected. Review the search terms, documents or source availability.")
                    step.detail = f"Collected {len(records)} source records."
                elif step.position == 4:
                    result.evidence = [Evidence(**record) for record in records]
                    step.detail = "Source excerpts and references saved to this run."
                step.status = "completed"
                db.commit()
            run.status = "completed"
            run.finished_at = utc_now()
            db.commit()
        except Exception as exc:
            step_id = step.id if step is not None else None
            db.rollback()
            run = db.get(ResearchRun, run_id)
            if step_id is not None:
                failed_step = db.get(RunStep, step_id)
                if failed_step:
                    failed_step.status = "failed"
                    failed_step.detail = "This step could not be completed."
            run.status = "failed"
            run.error = str(exc)
            run.finished_at = utc_now()
            db.commit()

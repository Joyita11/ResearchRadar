"""Measure local workflow time without requiring an external service."""
from contextvars import ContextVar
from functools import wraps
from time import perf_counter

_active_run = ContextVar("active_run", default=None)


def record_step(name, started):
    active = _active_run.get()
    if active is not None:
        active["steps"].append({"name": name, "elapsed_ms": round((perf_counter() - started) * 1000)})


def track_run(function):
    @wraps(function)
    def measured(run_id):
        active = _active_run.get()
        if active is not None and active["id"] == run_id:
            return function(run_id)
        from .database import SessionLocal
        from .models import ResearchRun, RunTelemetry
        with SessionLocal() as db:
            run = db.get(ResearchRun, run_id)
            if run is None or run.status != "queued":
                return None
        data = {"id": run_id, "steps": []}
        token = _active_run.set(data)
        started = perf_counter()
        try:
            return function(run_id)
        finally:
            elapsed = round((perf_counter() - started) * 1000)
            _active_run.reset(token)
            with SessionLocal() as db:
                if db.get(ResearchRun, run_id) is not None:
                    row = db.get(RunTelemetry, run_id)
                    if row is None:
                        row = RunTelemetry(run_id=run_id)
                        db.add(row)
                    row.elapsed_ms = elapsed
                    row.step_times = data["steps"]
                    row.paid_api_calls = 0
                    db.commit()
    return measured

# Architecture

## Components

```mermaid
flowchart TD
    UI[Browser dashboard] --> API[FastAPI]
    API --> DB[(SQLite)]
    API --> JOB[Background task]
    JOB --> COL[Source collection]
    COL --> RET[TF-IDF retrieval]
    RET --> CLS[Signal classifier]
    RET --> TOP[Topic discovery]
    RET --> VER[Claim verification]
    DB --> FC[Forecast and backtest]
    CLS --> REP[Report assembly]
    TOP --> REP
    VER --> REP
    FC --> REP
    REP --> DB
    DB --> API
```

## Data flow

1. A project stores the research question, scope and uploaded documents or monthly series.
2. An optional research run queries public OpenAlex and Crossref records. Excerpts and source references are saved for later analysis.
3. The local analysis task ranks passages by TF-IDF cosine similarity. Logistic regression predicts signal labels and NMF identifies topics.
4. The forecast agent fits ridge regression to lagged monthly data. Walk-forward backtests compare it with naive and seasonal baselines where possible.
5. The verification agent extracts explicit numeric claims for named companies. It groups claims by metric, year and unit, and flags differing values.
6. The report agent saves a snapshot with evidence references. Review decisions are stored separately and included in exports.

## Persistence and execution

SQLAlchemy maps projects, runs, steps, source evidence, reports and review decisions to SQLite. New tables are created at startup. A background task runs in the application process and commits step state as it progresses. Run telemetry records elapsed time and local step timings.

The application uses a single local process for the documented deployment. A process restart can interrupt active tasks. A production deployment with concurrent workers would need a durable job queue and database migrations.

## Technology choices

- FastAPI serves the JSON API and static dashboard.
- scikit-learn provides the fitted text and forecasting models.
- SQLite stores local projects and report snapshots.
- ReportLab generates downloadable PDFs. Markdown exports use the same saved report.

## Boundaries

Public research requests require internet access and send search terms to the selected providers. Local analysis and the bundled demos work offline after installation. Claim checks compare extracted statements and references. A human must check source independence, definitions and real-world accuracy.

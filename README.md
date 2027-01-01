# ResearchRadar

ResearchRadar is a research workspace for market analysis and academic literature review. It analyzes source documents, compares named competitors, forecasts monthly series and searches scholarly indexes for related research. It includes a fictional market example and an interactive model evaluation page.

## Start in VS Code

Open the project folder in VS Code. In Git Bash, create a virtual environment if you do not already have one.

```bash
python -m venv .venv
./.venv/Scripts/python.exe -m pip install -r requirements.txt
./.venv/Scripts/python.exe -m uvicorn app.web:app --reload
```

Open [http://127.0.0.1:8000](http://127.0.0.1:8000). If the environment already exists, skip the first command. On macOS or Linux, use `./.venv/bin/python`.

The older `app.main:app` entrypoint also serves the current workspace. The older database-backed interface remains available at `/legacy`. Use the command above for the public workspace.

## Use the workspace

1. With account sync configured, create an account or sign in. A personal workspace is created automatically. Use the profile menu to switch spaces, create another personal or group workspace, join by invite code or copy a group invite. All group members can edit the shared research. Choose **Continue in this browser without an account** for local-only use.
2. Open **Workspace** and select **New project**. Choose **Research project** and enter a title and research question.
3. Open the project. Upload multiple text based PDFs, TXT or Markdown files, and add individual findings such as a result, limitation or method detail. Every item marked **Included** is analyzed together.
4. Select **Open research desk**. Search Crossref and OpenAlex, save papers to the library, or add known papers and their available full text. Search history is saved with the project.
5. In **Novelty review**, add specific contributions or import them from the latest review. Inspect suggested passages, link evidence and record your assessment. Suggestions use shared words and require verification.
6. In **Evaluation**, record the study protocol, baselines, metrics and measured results. In **Manuscript**, draft each section, insert reference keys, and export PDF or Markdown. The library also exports BibTeX and the review matrix exports Markdown.
7. Select up to 12 saved papers and choose **Compare selected papers** for a fast evidence report without downloading a model or repeating a search. **Search and compare evidence** in project settings searches public indexes. Optional browser AI synthesis can take several minutes on first use.
8. Review the report's **Related papers**, **Method comparison** and **Gaps & scope** sections. Use **Delete** on a project to remove it and its saved reports from the current workspace. In a shared workspace, this affects every member.

The research desk saves with the project. Manuscript edits are saved automatically after a short pause, and the save button can be used explicitly. Other forms have their own save buttons. Review suggestions and draft outlines do not establish novelty or create experimental results. Full-text access, exhaustive prior-art searches, citation-style formatting and journal submission requirements still need independent verification.

For market analysis, choose **Market analysis** when creating the project. Add company names, source documents, public abstracts and optional CSV series, then run the market analysis. **Model insights** shows the signal classifier's evaluation.

With accounts configured, each account gets a personal workspace. A member can create a shared workspace and give its invite code to other account holders. Everyone in a shared workspace can view and edit the same projects, research documents, papers and reports; there are no role levels. Select workspaces, create one, join by invite code, share an invite or sign out from the profile menu. Shared changes sync while the workspace is open.

Workspace data is stored in Supabase Postgres and protected by row-level security. The browser also keeps a local cache in IndexedDB. If account sync is not configured, the public homepage still works and **Continue in this browser** opens the existing local-only workflow. Local-only data stays in that browser; export a backup before clearing browser storage.

## Browser AI and evidence

The research project workflow uses the open Qwen2.5-1.5B Instruct model through WebLLM. It runs in the visitor's browser with WebGPU; it does not call a paid generative AI API. The browser downloads the model on first use, so the first report can take longer and requires a compatible GPU browser such as current Chrome or Edge. The selected model needs roughly 1.6 GB of GPU memory. A project also has an evidence report option that skips generative AI.

The AI receives a compact profile of the user's research, extracted evidence passages and retrieved paper abstracts or comparison evidence. Generated statements must cite the supplied document (`D1`) or paper IDs. The report shows its model name and cautions users to verify conclusions. The model can still misread a source or miss context; citations do not prove that an originality claim is correct.

The app sends research text to its own FastAPI endpoint for extraction and comparison. Search terms go to Crossref and OpenAlex. During generative writing, the synthesis runs in the browser. Scanned PDFs need OCR before upload. Each file is limited to 2.8 MB and combined project research text to 150,000 characters; projects support up to 12 research documents/findings and 12 papers.

The profile uses text extraction rules and named terms. Literature ranking uses TF-IDF cosine similarity. Comparisons rely on available abstracts, which can omit important details. Suggested gaps and differences are hypotheses to verify against full papers. A limited search cannot establish research novelty or replace a systematic literature review.

The extraction filters common table blocks, reference sections and explicit out-of-scope statements. It labels detected methods as project methods, proposed methods or baselines when the text provides a signal. Complex PDF layouts can still require manual checking. Charts show text overlap and abstract mentions, and do not score research quality or prove novelty.

The academic coordinator runs a research profile component, a literature search component and an evidence comparison component. The browser model adds generative synthesis to that pipeline. Crossref and OpenAlex searches require no paid API. An optional `OPENALEX_API_KEY` environment variable can be set if your OpenAlex account requires one. `MARKET_CONTACT_EMAIL` is optional for identifying requests to the providers.

## Deploy to Vercel

1. Create a free Supabase project. In its **SQL Editor**, run the full contents of [`supabase/schema.sql`](supabase/schema.sql). This creates account workspace tables, membership checks, shared invite codes and revision-safe saves.
2. In Supabase **Project Settings → API Keys**, copy the **Project URL** and **publishable** key. The app needs only these browser-safe values; never put a secret or `service_role` key in the browser or Vercel variables. The legacy public `anon` key is also accepted.
3. For local development in PowerShell, set the values in the terminal you use to start Uvicorn:

   ```powershell
   $env:SUPABASE_URL = "https://your-project.supabase.co"
   $env:SUPABASE_PUBLISHABLE_KEY = "sb_publishable_your-public-key"
   .\.venv\Scripts\python.exe -m uvicorn app.web:app --reload
   ```

   `.env.example` is a template only. The app reads these variables from the process environment; it does not load `.env` automatically.
4. In Supabase **Authentication → URL Configuration**, set the Site URL to your Vercel URL and add `http://127.0.0.1:8000` to the allowed redirect URLs for local sign-up confirmation.
5. Push the project folder to a Git repository. In Vercel, select **Add New → Project** and import it. Select the FastAPI framework preset if prompted, use the repository root and default build settings; `pyproject.toml` points to `app.web:app`.
6. Before deploying, add `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` under **Project → Settings → Environment Variables** in Vercel. Select Production and Preview as needed, save, then redeploy so the functions receive them.
7. Open the deployment URL, create an account, confirm the email if Supabase requests it, then sign in. Check that a personal workspace appears. Create a group workspace, copy its invite code from the profile menu and join it from a second account to check collaboration.
8. Also check the example study, a report export and **Model insights**. AI report generation needs WebGPU support in each visitor's browser and an internet connection for the first model download.

The model and Supabase free tiers do not require a paid model API; Supabase's current limits and account rules still apply. Vercel hosting and function usage are subject to the limits and pricing of your chosen plan. The default function request limit is 4.5 MB. The UI limits document uploads to 2.8 MB, academic projects to 12 research documents and 12 papers, market projects to 12 sources and two series, and one academic request to 3.8 MB. Larger workspaces can be backed up and reduced before analysis.

Vercel runs the API as a Python function. Research data lives in Supabase rather than the function filesystem, so it persists across visitors and deployments. Browser-only guest workspaces remain local. PDF and Markdown exports can be shared with others.

The optimized browser AI loader is committed in `app/product/ai-engine.js`, so the Vercel deployment does not need a Node build step. To rebuild it after changing the WebLLM loader, run `npm --prefix app/browser-ai install` and `npm --prefix app/browser-ai run build`.

Official references

- [Deploy FastAPI on Vercel](https://vercel.com/docs/frameworks/backend/fastapi)
- [Python runtime and entrypoints](https://vercel.com/docs/functions/runtimes/python)
- [Function limits](https://vercel.com/docs/functions/limitations)

### Optional CLI deployment

```bash
npx vercel
```

Follow the prompts to link the project and inspect the preview. To publish the tested version to production, run `npx vercel --prod`. Vercel prints the resulting URL.

## Import an earlier workspace

For projects saved by the previous SQLite version, export the existing database to a new file.

```bash
./.venv/Scripts/python.exe -m app.migrate_workspace --database data/market.db --output data/marketlab-workspace.json
```

Then choose **Workspace → Import workspace** and select that JSON file. The original database is left in place. The export includes projects, source text, series, completed analysis reports and saved claim reviews. Earlier planning-only runs are not converted into reports.

## Technology

| Area | Implementation |
| --- | --- |
| Interface | HTML, CSS, JavaScript, SVG, IndexedDB local cache |
| Authentication and sync | Supabase Auth, PostgreSQL, Row Level Security, workspace RPCs |
| API | Python, FastAPI, Pydantic, Uvicorn |
| Text retrieval | TF-IDF and cosine similarity |
| Academic review | Section-aware extraction, scholarly search, abstract comparison and TF-IDF ranking |
| Generative research synthesis | Qwen2.5-1.5B Instruct through WebLLM in the browser, with source ID constrained citations |
| Signal classification | Class-balanced logistic regression over word and character TF-IDF features; 250 constructed teaching examples |
| Topic discovery | Nonnegative matrix factorization |
| Forecasting | Ridge regression with walk-forward backtests |
| Claim checks | Explicit numeric extraction, reference matching and conflict rules |
| Reports | ReportLab PDF and Markdown |
| Public research | OpenAlex and Crossref |
| Hosting | Vercel Python Functions or Docker Compose |

The market classifier and the generative research model are separate components. The classifier uses 250 constructed teaching examples and is scored on a stratified holdout plus cross-validation. Its score does not establish accuracy on independent market data. Claim checks require human confirmation of source quality, definitions and scope. The generative model runs on the user's GPU through WebGPU; users need a compatible browser and about 1.6 GB of available GPU memory.

## Test and develop

The research desk has focused smoke and local browser checks. The browser check starts a temporary server on port 8765 and requires Node 22+ and Chrome.

```bash
node tests/research_desk_smoke.cjs
node tests/research_desk_browser.cjs
```

Set `PYTHON_PATH` or `CHROME_PATH` if the executables are in different locations.

```bash
./.venv/Scripts/python.exe -m pip install -r requirements-dev.txt
./.venv/Scripts/python.exe -m unittest discover -s tests -v
./.venv/Scripts/python.exe -m app.evaluate --runs 3 --output data/evaluation-local.json
```

For responsive browser checks, start the app on port 8000 and run `node tests/responsive_browser.cjs` from the project root. The test requires Node 22+ and Chrome. Set `CHROME_PATH` to the Chrome executable if needed. Set `APP_URL` to use another local port. The checks cover phone, tablet and desktop widths, navigation, populated reports, and both themes.

Docker is also available with `docker compose up --build`. The previous SQLite API remains in `app/main.py` for existing integrations. The public application entrypoint is `app/web.py`.

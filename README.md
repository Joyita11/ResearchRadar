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

1. Open **Workspace** and select **New project**. Choose **Research project** and enter a title and research question.
2. Open the project. Upload multiple text based PDFs, TXT or Markdown files, and add individual findings such as a result, limitation or method detail. Every item marked **Included** is analyzed together.
3. In **Research papers**, search a topic in Crossref and OpenAlex, or enter papers yourself. Add abstracts and, when available, full paper text for deeper comparison.
4. Select **Search, compare and write AI report**. The app extracts a research profile, searches public scholarly indexes, compares the papers and asks the browser AI to write a cited synthesis.
5. Read the **AI synthesis**, **Related papers**, **Method comparison** and **Gaps & scope** sections. The overview has similarity and method coverage charts. Export the report as PDF or Markdown.
6. Workspace cards show document and paper counts. Use **Delete** to remove a project and its saved reports from this browser.

For market analysis, choose **Market analysis** when creating the project. Add company names, source documents, public abstracts and optional CSV series, then run the market analysis. **Model insights** shows the signal classifier's evaluation.

Projects, extracted source text and reports are saved in the current browser using IndexedDB. They do not sync between devices or users. Use **Workspace → Export workspace** to back up the data and **Import workspace** to restore it. Clearing browser data can remove the workspace. Analysis requests send the selected source text to the application server.

## Browser AI and evidence

The research project workflow uses the open Qwen2.5-1.5B Instruct model through WebLLM. It runs in the visitor's browser with WebGPU; it does not call a paid generative AI API. The browser downloads the model on first use, so the first report can take longer and requires a compatible GPU browser such as current Chrome or Edge. The selected model needs roughly 1.6 GB of GPU memory. A project also has an evidence report option that skips generative AI.

The AI receives a compact profile of the user's research, extracted evidence passages and retrieved paper abstracts or comparison evidence. Generated statements must cite the supplied document (`D1`) or paper IDs. The report shows its model name and cautions users to verify conclusions. The model can still misread a source or miss context; citations do not prove that an originality claim is correct.

The app sends research text to its own FastAPI endpoint for extraction and comparison. Search terms go to Crossref and OpenAlex. During generative writing, the synthesis runs in the browser. Scanned PDFs need OCR before upload. Each file is limited to 2.8 MB and combined project research text to 150,000 characters; projects support up to 12 research documents/findings and 12 papers.

The profile uses text extraction rules and named terms. Literature ranking uses TF-IDF cosine similarity. Comparisons rely on available abstracts, which can omit important details. Suggested gaps and differences are hypotheses to verify against full papers. A limited search cannot establish research novelty or replace a systematic literature review.

The extraction filters common table blocks, reference sections and explicit out-of-scope statements. It labels detected methods as project methods, proposed methods or baselines when the text provides a signal. Complex PDF layouts can still require manual checking. Charts show text overlap and abstract mentions, and do not score research quality or prove novelty.

The academic coordinator runs a research profile component, a literature search component and an evidence comparison component. The browser model adds generative synthesis to that pipeline. Crossref and OpenAlex searches require no paid API. An optional `OPENALEX_API_KEY` environment variable can be set if your OpenAlex account requires one. `MARKET_CONTACT_EMAIL` is optional for identifying requests to the providers.

## Deploy to Vercel

1. Push the project folder to a Git repository.
2. In Vercel, select **Add New → Project** and import the repository.
3. Select the FastAPI framework preset if prompted. Use the repository root and the default build settings. The `pyproject.toml` entrypoint points to `app.web:app`.
4. Select **Deploy**. Open the deployment URL shown by Vercel.
5. Check the Home page, **Explore example**, a report export and **Model insights** on the deployed URL. AI report generation needs WebGPU support in each visitor's browser and an internet connection for the first model download.

The application requires no paid model API or database credentials. Vercel hosting and function usage are subject to the limits and pricing of your chosen plan. The default function request limit is 4.5 MB. The UI limits document uploads to 2.8 MB, academic projects to 12 research documents and 12 papers, market projects to 12 sources and two series, and one academic request to 3.8 MB. Larger workspaces can be backed up in the browser and reduced before analysis.

Vercel runs the API as a Python function. The application sends analysis results back to the browser and does not depend on a persistent server filesystem. Browser-only workspaces have no account sync or shared report URLs. PDF and Markdown exports can be shared with others.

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
| Interface | HTML, CSS, JavaScript, SVG, IndexedDB |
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

```bash
./.venv/Scripts/python.exe -m pip install -r requirements-dev.txt
./.venv/Scripts/python.exe -m unittest discover -s tests -v
./.venv/Scripts/python.exe -m app.evaluate --runs 3 --output data/evaluation-local.json
```

For responsive browser checks, start the app on port 8000 and run `node tests/responsive_browser.cjs` from the project root. The test requires Node 22+ and Chrome. Set `CHROME_PATH` to the Chrome executable if needed. Set `APP_URL` to use another local port. The checks cover phone, tablet and desktop widths, navigation, populated reports, and both themes.

Docker is also available with `docker compose up --build`. The previous SQLite API remains in `app/main.py` for existing integrations. The public application entrypoint is `app/web.py`.

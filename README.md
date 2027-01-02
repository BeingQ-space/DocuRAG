# DocuRAG

[![CI](https://github.com/BeingQ-space/DocuRAG/actions/workflows/ci.yml/badge.svg)](https://github.com/BeingQ-space/DocuRAG/actions/workflows/ci.yml)
![Python 3.14](https://img.shields.io/badge/python-3.14-4C8760)
![License: Apache 2.0](https://img.shields.io/badge/license-Apache%202.0-4C8760)

A private, locally-run web application that answers questions about your own collection of PDF documents (of any domain) and backs every answer with inline citations to the exact source passages it used.

> [!NOTE]
> DocuRAG is a personal project under active development and isn't intended for professional use. See the [disclaimer](#disclaimer).

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/media/app-dark.png">
    <img src="docs/media/app-light.png" alt="DocuRAG answering a question with numbered citations, the retrieved passages in the right panel, and chats in the sidebar" width="900">
  </picture>
  <br><sub>The cited answer is from Claude Sonnet 5; the greeting above it, from a local Llama 3.2. See <a href="#known-limitations">known limitations</a> for how local models compare.</sub>
</p>

## Why DocuRAG
Language models don't know what's in your private documents, and when they don't know, they can still answer with confidence. DocuRAG uses retrieval-augmented generation (RAG) to close both gaps: it finds the relevant passages in your own PDFs, has the model answer only from them, and cites each claim so it can be checked against the source. With a local model, none of it leaves your machine.

## A look around

<table>
  <tr>
    <td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/app-dark-terminal.png"><img src="docs/media/app-light-terminal.png" alt="Terminal view: the conversation as a command-line log with model, tokens, and timing under each answer"></picture><br><sub><b>Terminal.</b> The same chat as a command-line log, with the model, tokens, and timing of every answer.</sub></td>
    <td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/app-dark-documents.png"><img src="docs/media/app-light-documents.png" alt="Documents page with the upload area and the library: PDFs and images, OCR and Protected badges, and index status"></picture><br><sub><b>Documents.</b> Drop in PDFs and images, and see what's indexed, read with OCR, or password-protected.</sub></td>
  </tr>
  <tr>
    <td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/app-dark-database.png"><img src="docs/media/app-light-database.png" alt="Database page: chunks per document, and stored passages with their source and page"></picture><br><sub><b>Database.</b> Browse every chunk by document, or test what retrieval finds for any question.</sub></td>
    <td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/app-dark-insights.png"><img src="docs/media/app-light-insights.png" alt="Insights dashboard: document index, usage per model, library chart, and answer health"></picture><br><sub><b>Insights.</b> Your index, usage per model, library, and answer health, refreshed live.</sub></td>
  </tr>
  <tr>
    <td colspan="2" align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/app-dark-documents-protect.png"><img src="docs/media/app-light-documents-protect.png" alt="Protecting a file from the library: download an encrypted copy, or protect the stored file itself" width="70%"></picture><br><sub><b>Protect.</b> Password-protect any file: download an encrypted copy, or protect the stored file. The password is never stored.</sub></td>
  </tr>
</table>

## Features
- **Grounded answers with verifiable citations.** Inline `[n]` markers map to the retrieved passages. Click any marker or source chip to open that passage, highlighted, even for earlier answers, then **view the page itself**: the PDF page as it looks, with the passage marked on it (or the text around it, for text, Markdown, web, and Word files).
- **Answers you can read as they're written.** Words appear as the model writes them, with the live steps above them, and **Stop** ends the work on the server, not only in the browser. Turn it off in Settings > Answers to wait for the finished answer instead.
- **A citation check on every answer.** Claims whose cited passage shares few of their key words are flagged, and so are factual statements with no citation at all, unless the citation right next to them, in the same paragraph, covers them too (models often cite two sentences at once), or the list they're in is introduced by a cited line ending in a colon.
- **Small talk stays small.** A quick routing step answers greetings and questions about the conversation without searching your documents. Small local models get a constrained output format so they route reliably too, and if a reply without a search states facts anyway, it's set aside and your documents are searched instead. Follow-up questions are rewritten into a search query the same careful way, and a rewrite that comes back as an answer is thrown out.
- **Two ways to answer.** Single-pass retrieves a fixed number of passages. Agentic mode lets the model decide whether, what, and how often to search, with every step in a trace.
- **Sourced or Freeform, per chat.** Sourced answers come only from your files, with citations. Switch a chat to Freeform to ask the model directly, from its own knowledge; Freeform answers are clearly labeled, never cited, and never passed off as coming from your files.
- **Read aloud, and see how any answer was made.** A speaker button under each answer reads it with a voice that runs on your computer (chosen in Settings > Answers, with a speed), skipping citation numbers, link addresses, and code. Click any question or answer to open its Trace in the Activity panel; click it again, or anywhere empty, to go back to the latest.
- **Copy what you need.** Copy an answer alone, with its sources, or with its details (the model as reported, tokens, time, mode, and the documents asked within), as chosen in Settings > Answers, and copy any answer's Trace as Markdown.
- **Conversations with memory.** Follow-up questions understand earlier turns. Edit a question or retry an answer to get a new version (arrows flip between them), search across all chats, sort and filter the chat list (newest, recently active, oldest, A to Z; by mode, model, or added files), and delete them all from the sidebar after a confirmation.
- **Bring your own files.** Upload or drag and drop PDFs (on the Documents page, or into the chat, where files are only attached until you send: remove a wrong one and nothing was stored; a file that's already in your library, by name or by contents, asks first: use the one there, replace it, or keep both; once added, each becomes a chip you can click to view, marked when it was already in your library, and the question can be answered from those files alone; later questions still know which file "this file" means), images (PNG, JPG, TIFF, WebP, BMP), text or Markdown files (cited by line and section), web pages, and Word files (cited by section and paragraph). Scanned pages and images are read with OCR that runs entirely offline, two-column pages in reading order. Copy-protected PDFs open normally; password-protected ones unlock with their password, which is used once and never stored. Password-protect any file yourself: download an encrypted copy, or protect the stored file (images become PDFs). A SHA-256 manifest skips unchanged files, and re-indexing a changed file replaces its old passages instead of duplicating them. Filter and sort your library by type, status, OCR, protection, size, or date. Optionally remove metadata as files are added (author, software, and dates; a photo's camera, date taken, and GPS location), with each upload saying what was removed.
- **Ask within chosen documents.** Group documents into collections on the Documents page, then point a chat at one of them (or at files you tick) from the button beside the message box. Searches, the agent's tool, and the document list the model sees are all limited to that choice; everything else in your library is left out.
- **Look inside the index.** Browse stored chunks and test retrieval with distance scores.
- **Insights at a glance.** Live CPU and memory, and charts of your library, model usage, answer health, and how answers were made. Filter the chat-based cards by time, model, mode, or chat; sort the tables; and hide cards you don't need; the two columns balance themselves by height.
- **Measured, not guessed.** A question set with page-level answer keys scores retrieval (hit@k, MRR) and answers (expected facts, citations, declines, routing), so changes can be compared with numbers.
- **Any model, switched mid-conversation.** Local (Ollama) or cloud (Anthropic and others), with the provider-reported model shown under each answer. Hover the model in the header to see its status: whether a local model is awake (loaded, with its memory and GPU share) or asleep, put it to sleep to free the memory, wake it ahead of a question, or keep it awake longer. Settings > Models & keys manages local models (wake, sleep, remove, download one sized for your Mac or from a link, or drop in a GGUF file you already have) and cloud API keys, kept in the macOS Keychain, with show, copy, check, replace, and remove; new chats can start with a model of your choice.
- **Private by design.** With a local model nothing leaves your machine. Chats are saved in your browser, and API keys live in `.env`, which is gitignored. Its files are readable only by your account, and the API answers only requests carrying DocuRAG's access key. An Internet access switch turns off every outside connection, and a live Network tab shows each one that happens, down to exactly what was sent: destinations grouped by parent domain (like Little Snitch), rules to allow or block any destination (or block everything you haven't allowed), filters for connections, cloud requests, blocked attempts, and refused incoming requests, search, a map, and the operating system's own view. What's stored, what can leave your machine and when, and how to check: [PRIVACY.md](PRIVACY.md). The Online or Offline button in the header summarizes it at a glance.
- **Settings that matter.** Theme (or match your system), text size, motion, Chat or Terminal view, how new chats start, memory length, which notes appear, index status with a rebuild button, chat backups, and keyboard shortcuts, with a menu to jump between sections and cards you can collapse. Your own instructions to the model (tone, length, language, audience), added to DocuRAG's or replacing them for Sourced answers.
- **Privacy you control.** Anything that reveals when or how you use DocuRAG is a switch in Settings: file dates (off by default), an activity chart (off by default), system details, message times, and document names in charts. Settings > Date & time decides how every date, time, and number is written: how long ago, the date, or ISO 8601; the time zone; the region's conventions; a 12- or 24-hour clock; whether the time of day shows at all (off by default); and whether copies and exports carry times (off by default). A cache view shows what DocuRAG keeps, with sizes, and clears what you pick (or all of it); your files, index, and chats are never part of it.

## How it works

<p align="center">
  <img src="docs/media/pipeline.svg" alt="Adding documents: fingerprint, chunk, embed, store. Answering: route, retrieve, answer with citations, check" width="900">
</p>

Every answer can be traced back through this flow: the Trace panel shows each stage as a timeline, with how long it took, the search query, and the retrieved passages with their distances (in agentic mode, every search the model chose to run).

## Architecture

<p align="center">
  <img src="docs/media/architecture.svg" alt="The web app talks to the engine through the API server; the engine uses Chroma, your PDFs, local embeddings, and a local or optional cloud model" width="900">
</p>

The engine (`docurag/core`) has no web code: the FastAPI server is a thin layer over its functions, and the web app talks to that.

## In the terminal

<p align="center">
  <img src="docs/media/terminal-demo.gif" alt="Terminal: checking health, a small-talk question answered without search, a cited answer, and ranked retrieval results" width="900">
</p>

The same engine over HTTP, recorded with Claude Sonnet 5 (each answer names its model). The demo is a [VHS](https://github.com/charmbracelet/vhs) script; re-record it with `vhs docs/demo.tape` while the API is running.

## Evaluation
`evals/questions.jsonl` holds 36 questions: 30 with known answers and every page that states them (6 of them hinge on exact terms like form numbers, where keyword search matters), 3 the documents can't answer, and 3 small-talk messages. One command scores DocuRAG against them and writes a report to `evals/results/latest.md`.

```zsh
uv run python -m docurag.evaluation                      # retrieval only: no model calls, about a minute
uv run python -m docurag.evaluation --answers            # also score answers with the default model
uv run python -m docurag.evaluation --answers --provider ollama --model qwen3.5:9b
```

| Measures | |
|---|---|
| Retrieval | An expected page is in the top 1, 3, or 5 passages, and the stricter test: the passages retrieved from it contain every expected fact. MRR: how high each first happens. |
| Answers | Every expected fact present, cites an expected page, declines when the documents can't answer, cited sentences supported, routing. |

Latest results (Claude Sonnet 5, single-pass, top 5 passages; full report in [evals/results/latest.md](evals/results/latest.md)):

| Measure | Result |
|---|---|
| Answer retrieved within the top 5 passages | 22 of 24 (92%) |
| Correct answers (every expected fact present) | 22 of 24 (92%) |
| Said "I don't know" although the answer is in the documents | 0 of 24 |
| Declined questions the documents can't answer | 3 of 3 |
| Cited sentences supported by their passages | 55 of 55 |
| Routing (small talk skips search) | 30 of 30 |
| Average time per answer | 2.4 s |

Local models through Ollama, with the same retrieval (meaning and keywords, reranked with bge-reranker-base; reports in [evals/results](evals/results)):

| | Llama 3.2 (3B) | Qwen3.5 9B |
|---|---|---|
| Correct (every expected fact) | 30 of 30 | 30 of 30 |
| Cites an expected page | 16 of 30 (53%) | 27 of 30 (90%) |
| Declines what the documents can't answer | 2 of 3 | 3 of 3 |
| Cited sentences supported | 23 of 23 | 74 of 75 (99%) |
| Time per answer | 4.7 s | 9.7 s |

Both get the facts; Qwen grounds them, pointing to the right page and declining instead of guessing, at about twice the time and a 7.6 GB download. Qwen3.5 can think before answering, which made answers about 24 times slower in a test, so DocuRAG turns thinking off by default (`OLLAMA_THINK`).

Sentence-aware chunking, picked by the chunking sweep ([evals/results/sweep-latest.md](evals/results/sweep-latest.md)), raised answer retrieval from 83% to 92% and correct answers from 88% to 92%, and removed all three wrong "I don't know" answers. The two remaining misses are incomplete rather than wrong: each answer left out a fact from a neighboring passage that wasn't retrieved.

To compare chunking settings before changing them, `uv run python -m docurag.evaluation.sweep` builds a temporary index per setting from your PDFs, scores retrieval for each (no model calls), and writes a table to `evals/results/sweep-latest.md`. Your real index isn't touched.

Search by meaning and keywords became the default after the retrieval comparison (MiniLM embeddings, 30 answerable questions):

| Search | Answer in top 5 | Answer MRR@10 | Exact-term questions in top 5 | Time per question |
|---|---|---|---|---|
| Meaning only | 24 of 30 | 0.682 | 2 of 6 | 11 ms |
| Meaning and keywords (default) | 24 of 30 | 0.772 | 3 of 6 | 20 ms |
| + jina-reranker-v1-tiny-en | 25 of 30 | 0.745 | 5 of 6 | 221 ms |
| + bge-reranker-base | 28 of 30 | 0.802 | 6 of 6 | 1,772 ms |

Keyword search ranks answers higher at almost no cost. The larger reranker finds the most answers, but adds about 1.8 s per question on a laptop CPU and needs about 1.1 GB, so it stays optional (`RERANKER` in `.env`).

To compare embedding models and search modes the same way, `uv run python -m docurag.evaluation.compare` builds a temporary index per embedding model and scores search by meaning, by meaning and keywords, and with each reranker, including the questions that hinge on exact terms, in `evals/results/compare-latest.md`. The first run downloads the models (about 3 GB in all, so check your free space); a model that won't fit is skipped and the report covers whatever finished. Settings > Storage & cache can remove the ones you don't keep. Models whose weights sit in a separate file, like EmbeddingGemma, load too: the download cache links those files into different folders, which onnxruntime refuses, so DocuRAG turns the links into hard links in the model's own folder the first time (no extra disk space).

Questions whose documents aren't indexed are skipped and reported. See [evals/README.md](evals/README.md) to add questions.

## Getting started

### You'll need
- **[uv](https://docs.astral.sh/uv/)**, which installs Python 3.14 for you (pinned in `.python-version`; onnxruntime has no 3.15 build yet)
- **Node.js 22** for the web app
- **[Ollama](https://ollama.com)** for fully local answers (`ollama pull qwen3.5:9b`, about 7.6 GB, best with 16 GB of memory; `llama3.2` on 8 GB machines), or an Anthropic API key
- *Optional:* Docker

Tested on macOS with VSCodium.

### Set it up once
```zsh
git clone https://github.com/BeingQ-space/DocuRAG.git
cd DocuRAG
cp .env.example .env        # optional: ANTHROPIC_API_KEY here, or later in Settings > Models & keys
uv sync
(cd frontend && npm ci)
```

### Run it

Pick **one** of these two ways. Each starts everything DocuRAG needs (the API on port 8000 and the web app on port 3000), so don't combine them or start anything else yourself.

**Everyday use: one command.**

```zsh
./scripts/serve.sh
```

This builds the web app (about a minute), then starts the API and the web app together, and opens DocuRAG in your browser with its access key in the link (it's printed too; your browser remembers the key, so after that plain **http://localhost:3000** works). Ctrl+C stops both. You don't need to start `uvicorn` yourself. If port 8000 or 3000 is already taken (for example by a DocuRAG started in another terminal), the script says which program holds it and stops, so stop that one first.

**Working on DocuRAG's code: two terminals**, with changes reloading as you save.

```zsh
# terminal 1: the API
uv run uvicorn docurag.api:app --reload --host 127.0.0.1 --port 8000

# terminal 2: the web app
cd frontend && npm run dev
```

Open the link `uv run python -m docurag.core.access` prints (once per browser). Both ways listen on this machine only (`127.0.0.1`), so other devices on your network can't reach DocuRAG, and the API answers only requests carrying DocuRAG's access key, so other programs and accounts on this machine can't either.

Then add PDFs or images on the Documents page, or put them in `pdf_db/` and click **Index new files** in Settings.

### Other ways to run it
| | Command | Opens |
|---|---|---|
| Docker (API) | `docker compose up --build` | :8000 |
| One question from the CLI | `QUERY="What is PHI?" uv run python -m docurag.core.pipeline` | prints retrieval and a cited answer |
| The engine as the desktop app runs it (the app is in progress) | `uv run python -m docurag.desktop` (`--import-from .` first copies this folder's library) | a free port, printed on one line with the key; data in your per-user app folder |

With Docker running, the web app from `npm run dev` works against it as usual; get the link with `docker compose exec api python -m docurag.core.access`.


## Configuration
Everything is optional except a model: either an API key or Ollama.

| Variable | What it does |
|---|---|
| `ANTHROPIC_API_KEY` | Enables Claude (the default provider). Or save it in Settings > Models & keys, which keeps it in the macOS Keychain and uses it instead of this one |
| `ANTHROPIC_MODEL` | Overrides the default Claude model |
| `USE_OLLAMA=1` | Makes the local Ollama model the default |
| `OLLAMA_MODEL` | Default local model: `qwen3.5:9b`; `llama3.2` for machines with 8 GB of memory |
| `OLLAMA_THINK` | `off` (default) or `on`: whether Ollama models that can think (such as Qwen3.5) reason before answering. Off answers directly, about 24 times faster in a test; on keeps the reasoning out of the answer. Other models are unaffected. Settings > Models & keys > Let thinking models think overrides it from the app. |
| `INTERNET` | `on` (default) or `off`: whether DocuRAG may connect outside this machine, until you choose in Settings > Privacy (your choice is saved and takes precedence) |
| `OPENAI_API_KEY`, `GOOGLE_API_KEY`, `MISTRAL_API_KEY`, `GROQ_API_KEY` | Other providers (supported, not personally tested; need their `langchain-*` package) |
| `DOCURAG_HOME` | Desktop engine only: where your documents, index, and settings live (default: `~/Library/Application Support/DocuRAG` on macOS, `%APPDATA%\DocuRAG` on Windows, `~/.local/share/DocuRAG` on Linux) |
| `EMBEDDING_BACKEND` | `onnx` (default, no PyTorch) or `torch` (run `uv sync --group torch` first) |
| `FASTEMBED_CACHE_PATH` | Where downloaded embedding and reranker models are kept (default `~/.cache/docurag/models`; not the system temp folder, which macOS clears). Models an earlier version left in the temp folder are moved there once. |
| `EMBEDDING_MODEL` | Embedding model, default `sentence-transformers/all-MiniLM-L6-v2`; larger options include `google/embeddinggemma-300m` and `Qwen/Qwen3-Embedding-0.6B-Q`. Changing it rebuilds the index automatically. |
| `RETRIEVAL`, `RERANKER`, `RETRIEVAL_CANDIDATES` | Search: `hybrid` (meaning and keywords, merged by rank fusion; the default) or `dense` (meaning only); an optional local reranker, `BAAI/bge-reranker-base` for the best ranking or `jinaai/jina-reranker-v1-tiny-en` for speed; candidates gathered before merging or reranking (default 20). |
| `CHUNK_STRATEGY`, `CHUNK_SIZE`, `CHUNK_OVERLAP`, `CHUNK_HEADERS` | How PDFs are split: `lines` or `sentences`, characters per chunk, overlap, and `1` to start each chunk with its document and page. Defaults: `sentences`, 500, 50, off (the best setting in the chunking sweep). Changing them rebuilds the index automatically. |
| `OCR`, `OCR_MIN_CHARS` | `auto` (default) reads images, and PDF pages with fewer than `OCR_MIN_CHARS` (40) characters of text, with offline OCR; `off` skips them. Rebuild the index after changing. |
| `NEXT_PUBLIC_API_URL` | Web app only: API address, default `http://localhost:8000` |

See `.env.example` for the full annotated list, including telemetry switches.

## API
Interactive docs at **http://localhost:8000/docs** while the API runs. Every request except `/health` needs DocuRAG's access key in an `X-DocuRAG-Key` header (in the docs page: Authorize). It lives in `.docurag/api-key`, readable by your account only:

```zsh
curl -s localhost:8000/documents -H "X-DocuRAG-Key: $(cat .docurag/api-key)"
```

`uv run python -m docurag.core.access --new` makes a new key (every browser then needs the new link); Settings > Privacy has the same button.

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/health` | Up, and whether anything is indexed (the only one without the key) |
| `GET` | `/models` | Providers and models available right now |
| `POST` | `/ask` | Answer a question: from the documents (single-pass or agentic, with memory and routing) or in Freeform mode (the model's own knowledge); `"sources": [...]` asks within those documents only |
| `GET` | `/collections` | The named sets of documents a chat can ask within |
| `PUT` | `/collections/{name}` | Create a collection, change what's in it, or rename it |
| `DELETE` | `/collections/{name}` | Remove a collection (the documents stay) |
| `POST` | `/ask/stream` | The same answer, with each stage and each piece of the answer reported as it happens (server-sent events); `"stream_text": false` waits for the finished answer |
| `GET` | `/documents` | Every file with its index status (`?with_dates=true` adds added, indexed, and modified times) |
| `POST` | `/documents` | Upload PDFs or images and index them |
| `POST` | `/documents/{name}/unlock` | Index a password-protected PDF (the password isn't stored) |
| `POST` | `/documents/{name}/protected-copy` | Download a password-protected PDF copy of a file |
| `POST` | `/documents/{name}/protect` | Password-protect the stored file itself (an image becomes a PDF) |
| `DELETE` | `/documents/{name}` | Remove a file, its passages, and its manifest entry |
| `POST` | `/index/rebuild` | Re-read every file and rebuild the index |
| `POST` | `/ingest` | Index new or changed PDFs in `pdf_db/` |
| `GET` | `/database` | Collection summary |
| `GET` | `/chunks` | Browse stored passages, filtered by document or text |
| `GET` | `/search` | Test retrieval: ranked passages with distances |
| `GET` | `/stats` | System, model, and index statistics |
| `GET` | `/cache` | What DocuRAG caches (model files, models in memory, old reports), with sizes |
| `POST` | `/cache/clear` | Clear the chosen caches |
| `POST` | `/documents/{name}/view` | Where a cited passage came from: a PDF page as a picture with the passage marked, or the text around it |
| `PUT`, `DELETE` | `/network/rules/{destination}` | Allow or block a destination and everything under it, or remove its rule |
| `GET` | `/network/local` | This machine's addresses and DNS servers, read locally |
| `POST` | `/network/public-ip` | Your public address, from api.ipify.org, only when asked |
| `POST` | `/access/key` | A new access key |
| `GET`, `POST` | `/access/files` | DocuRAG's files other accounts can read; limit them to yours |
| `PUT` | `/network/policy` | What happens to destinations without a rule: `allow` (default) or `block` |
| `POST` | `/export/pdf` | A chat as a PDF (selectable text; dates only if the browser sends them, as Settings > Date & time allows; none in the file's metadata) |

## Project structure
```
DocuRAG/
├── docurag/                    Python package
│   ├── core/                   the engine, no web code
│   │   ├── pipeline.py         ingest, retrieve, route, answer, clean up
│   │   ├── agent.py            tool-calling agent for agentic mode
│   │   ├── library.py          documents (list, upload, delete) and index explorer
│   │   ├── network.py          Internet access switch, connection guard and log
│   │   ├── cache.py, export.py, protect.py   caches, chat PDF export, password protection
│   │   └── stats.py            system, model, and index statistics
│   ├── api/
│   │   └── server.py           FastAPI server (runs as docurag.api:app)
│   ├── evaluation/             scores retrieval and answers; compares chunking (sweep), embeddings and search (compare)
├── frontend/                   Next.js web app
│   └── src/
│       ├── app/                pages: chat, documents, database, insights, settings
│       └── components/         UI, chat state, citation check, API helpers
├── scripts/serve.sh            starts the API and the web app with one command
├── evals/                      question set with answer keys, and the latest report
├── docs/
│   ├── media/                  diagrams, screenshots, demo GIFs
│   └── demo.tape               VHS script for the terminal demo
├── demo_docs/                  sample PDFs for DEMO_MODE, credited in SOURCES.md
├── Dockerfile                  one image: the API
├── docker-compose.yml          runs both, with persistent volumes
├── pyproject.toml, uv.lock     dependencies (uv)
├── PRIVACY.md                  what's stored, what can leave your machine, how to check
├── SECURITY.md                 security model and how to report a problem
├── requirements.txt            exported from uv.lock, used by Docker
└── .github/workflows/ci.yml    lint and checks on every pull request
```
`pdf_db/` and `chroma_db/` are created on first run and stay out of Git.

## Development
```zsh
uv run ruff check .                                   # backend lint
cd frontend && npm run lint && npx tsc --noEmit        # frontend lint and types
```
CI runs both, and validates the evaluation set, on every pull request to `main`, cached to stay under two minutes. After changing Python dependencies, refresh the Docker requirements:
```zsh
uv lock && uv export --no-dev --no-group torch --no-hashes --format requirements-txt -o requirements.txt
```

## Tech stack
<table>
  <tr>
    <td><b>Engine</b></td>
    <td><img alt="Python" src="https://img.shields.io/badge/Python-3776AB?style=flat-square&logo=python&logoColor=white"> <img alt="LangChain" src="https://img.shields.io/badge/LangChain-1C3C3C?style=flat-square&logo=langchain&logoColor=white"> <img alt="ChromaDB" src="https://img.shields.io/badge/ChromaDB-4C8760?style=flat-square"> <img alt="RapidOCR" src="https://img.shields.io/badge/RapidOCR-4C8760?style=flat-square"> <img alt="ONNX" src="https://img.shields.io/badge/ONNX-005CED?style=flat-square&logo=onnx&logoColor=white"> <img alt="pypdf" src="https://img.shields.io/badge/pypdf-4C8760?style=flat-square"></td>
  </tr>
  <tr>
    <td><b>Interfaces</b></td>
    <td><img alt="Next.js" src="https://img.shields.io/badge/Next.js-000000?style=flat-square&logo=nextdotjs&logoColor=white"> <img alt="React" src="https://img.shields.io/badge/React-087EA4?style=flat-square&logo=react&logoColor=white"> <img alt="Tailwind CSS" src="https://img.shields.io/badge/Tailwind%20CSS-06B6D4?style=flat-square&logo=tailwindcss&logoColor=white"> <img alt="FastAPI" src="https://img.shields.io/badge/FastAPI-009688?style=flat-square&logo=fastapi&logoColor=white"></td>
  </tr>
  <tr>
    <td><b>Models</b></td>
    <td><img alt="Claude" src="https://img.shields.io/badge/Claude-191919?style=flat-square&logo=anthropic&logoColor=white"> <img alt="Ollama" src="https://img.shields.io/badge/Ollama-000000?style=flat-square&logo=ollama&logoColor=white"> <img alt="OpenAI, Google, Mistral, Groq" src="https://img.shields.io/badge/OpenAI,%20Google,%20Mistral,%20Groq-5C6D64?style=flat-square"></td>
  </tr>
  <tr>
    <td><b>Tooling</b></td>
    <td><img alt="uv" src="https://img.shields.io/badge/uv-DE5FE9?style=flat-square&logo=uv&logoColor=white"> <img alt="Ruff" src="https://img.shields.io/badge/Ruff-D7FF64?style=flat-square&logo=ruff&logoColor=black"> <img alt="Docker" src="https://img.shields.io/badge/Docker-2496ED?style=flat-square&logo=docker&logoColor=white"> <img alt="GitHub Actions" src="https://img.shields.io/badge/GitHub%20Actions-2088FF?style=flat-square&logo=githubactions&logoColor=white"> <img alt="VHS" src="https://img.shields.io/badge/VHS-4C8760?style=flat-square"></td>
  </tr>
</table>

## Known limitations
- **Fixed-size chunks.** Chunks end at sentence boundaries but hold about 500 characters, so a long answer can still span two chunks and a table can be separated from its header.
- **The evaluation set is small.** 30 answerable questions from three documents, scored by matching expected facts: it catches regressions and big differences, not fine-grained ones.
- **The citation check is word overlap, not understanding.** Heavily paraphrased claims can be flagged, and a claim that passes isn't proven correct.
- **Local model reliability.** Small local models follow citation instructions less reliably than frontier models, and more capable local models demand significant storage and RAM. In the evaluation, both Llama 3.2 (3B) and Qwen3.5 9B stated every expected fact, but Llama cited the expected page for only 16 of 30 questions (Qwen: 27) and answered a question the documents can't answer. For example, on an identical query with identical retrieval, Claude Sonnet ran two searches, refining the query after reviewing the first set of results, and supported every claim with a retrieved passage. Llama 3.2 (3B) searched only once, asked for twice as many passages, and still made three claims with no citation to any retrieved passage. Both models followed the required tool-calling format, but only Claude followed the grounding requirement. The same model needed a constrained output format before it could route small talk reliably.
- **Chats live in one browser.** They're saved in the browser's local storage (about 5 MB) and aren't synced; use Settings to export a backup or move them to another browser.
- **Stop needs streaming to be immediate.** With answers streamed (the default), Stop ends the work on the server at the next piece of text. With streaming turned off, the request is dropped in the browser and the server finishes that answer in the background.
- **Uploads index inside the request.** Large PDFs can take a while, with no progress bar.
- **Docker covers the API, not the web app,** and using an Ollama server on the host from inside a container needs network setup that hasn't been tested yet.
- **PDFs and images only.** Other formats (DOCX, HTML, plain text) aren't ingested. OCR reads printed text well but can stumble on handwriting, poor scans, and complex tables, and it's slow on large scanned documents.
- **Password-protected PDFs need their password again after a rebuild,** because the password is never stored.
- **Protecting a stored file protects the file, not the index.** Text that was already indexed stays searchable and unencrypted in the index, and DocuRAG keeps no unprotected copy of the file, so keep your own original if you might forget the password.

## Disclaimer
DocuRAG is a personal project built for learning and experimentation, and it still has a long way to go. It isn't intended for professional, clinical, legal, financial, or other high-stakes use.

- **Answers can be wrong, even when they cite a source.** Citations and the citation check help you verify claims; they don't guarantee them. Check anything important against the original document. Freeform answers come from the model alone and can't be checked against a source at all.
- **Nothing here is professional advice.** The sample documents cover health, privacy law, taxes, and estate planning, but DocuRAG's answers are not medical, legal, tax, or financial advice.
- **Cloud models see what you send.** With a local model, nothing leaves your machine. With a cloud provider, your question and the retrieved passages go to that provider under its terms; in Freeform mode, your question and the conversation so far, without passages from your files. Details in [PRIVACY.md](PRIVACY.md); security model and reporting in [SECURITY.md](SECURITY.md).
- **No warranty.** The software is provided "as is", as stated in the license below.

## License
Licensed under the Apache License 2.0. See [LICENSE](LICENSE).

# Privacy

DocuRAG answers questions from your own documents on your own machine. This page describes, as exactly as possible, what it stores, what can leave your machine and when, and how to check for yourself. It's a description of how the software behaves, not a legal agreement.

## In short

- **Your documents, their index, and your chats stay on your machine.**
- **With a local model (Ollama), nothing you ask leaves your machine.**
- **With a cloud model, your question goes to that provider**, along with the passages and recent conversation needed to answer it.
- **Models are downloaded once**, the first time they're used; after that DocuRAG loads them from disk without contacting anyone.
- **No usage telemetry.** DocuRAG turns off the telemetry that some of its libraries send by default.
- **Nothing on the internet can connect to DocuRAG.** It listens on this machine only.

## What DocuRAG stores, and where

| What | Where | Notes |
|---|---|---|
| Your documents | `pdf_db/` in the project folder | The files you add, as they are |
| The search index | `chroma_db/` | The text of every passage and its embedding. Treat it like the documents themselves: text can be recovered from it |
| The manifest | `pdf_db/manifest.json` | File names, fingerprints, and when each was added and indexed; dates are shown only if you turn them on in Settings > Privacy |
| Chats and settings | Your browser's storage, in this browser only | Never sent to the API except the conversation needed for the question you're asking; clearing the browser's site data removes them |
| API keys | `.env` in the project folder | Ignored by Git, so it's never committed |
| Downloaded models | fastembed's folder in your system's temporary folder; Ollama's in `~/.ollama` | Settings > Storage & cache shows and removes DocuRAG's |
| Evaluation reports | `evals/results/` | Questions, scores, and the commit; no dates |
| Exports you make | Where you save them | Chat transcripts and PDFs carry no dates, in their text or their file metadata |

**Password-protected files.** A password you type to open a file is used once to read it and is never stored. Protecting a file in your library encrypts the file itself; its passages remain readable in the index, which the Protect screen points out.

## When DocuRAG connects to the internet

**1. A cloud model, when you choose one.** Each question sends the provider:

- your question;
- the recent conversation, if memory is on: up to the number of earlier turns set in Settings > Answers, with long earlier answers shortened;
- in **Sourced** mode, the retrieved passages (five by default), with their file names and page numbers;
- in **Freeform** mode, no passages.

Routing a message and rewriting a follow-up question into a search query are separate requests to the same provider, with the same conversation. What the provider does with this is governed by its own terms. With a local model through Ollama, none of this leaves your machine.

**2. Downloading a model, the first time it's needed.** The embedding model, and the reranker if you turn one on, come from Hugging Face. A download tells Hugging Face your IP address, which model you asked for, and your software versions. Once a model is on disk, DocuRAG loads it without going online (without this, the library it uses would contact Hugging Face on every start). The comparison tool downloads the models it compares, after checking there's room for them.

**3. Installing and updating.** Setting up the project (`uv sync`, `npm ci`) downloads packages from PyPI and npm, as any software install does. This is outside the running app.

**Outside DocuRAG.** Ollama is a separate app with its own behavior; for example, it checks for its own updates. Your browser is separate too.

## Telemetry

DocuRAG sends no usage statistics. It also turns off the ones its libraries would send by default: Chroma (`ANONYMIZED_TELEMETRY`), Hugging Face (`HF_HUB_DISABLE_TELEMETRY`), and Gradio (`GRADIO_ANALYTICS_ENABLED`) when the app starts, and Next.js (`NEXT_TELEMETRY_DISABLED`) in the web app's scripts. A value you set yourself in the environment is respected. LangSmith tracing runs only if you configure it with your own API key.

## Who can connect to DocuRAG

- The API, the web app, and the Gradio UI listen on `127.0.0.1`, so only programs on this machine can reach them. Docker publishes its ports to `127.0.0.1` as well.
- The API answers only requests addressed to `localhost`, `127.0.0.1`, or `::1`, which stops web pages from reaching it through a look-alike domain (DNS rebinding). Only the web app may call it from a browser.
- See [SECURITY.md](SECURITY.md) for the security model and how to report a problem.

## Check it yourself

You don't have to take this page's word for it:

- **See DocuRAG's connections.** While it runs, this lists every network connection of the API and the web app, with where each one goes:

  ```zsh
  lsof -i -P -n | grep -iE "python|node"
  ```

  Connections to `127.0.0.1` are DocuRAG talking to itself or to Ollama. Listening entries should show `127.0.0.1:8000` and `127.0.0.1:3000`, never `*:8000`.
- **Watch live.** `nettop -P` in Terminal shows network traffic per app as it happens (press `q` to quit).
- **Use a firewall.** [LuLu](https://objective-see.org/products/lulu.html), free and open source, asks before any app connects to the internet and can block DocuRAG entirely. With a local model and your models downloaded, DocuRAG should keep working with every connection blocked; if something stops working, that's a bug worth reporting.

## Coming next

An **Internet access** switch in Settings > Privacy, which blocks every outside connection from DocuRAG's API at the network level, and a **Network** view that shows each connection live: where it went, why, how much was sent, and what.

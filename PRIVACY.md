# Privacy

DocuRAG answers questions from your own documents on your own machine. This page describes, as exactly as possible, what it stores, what can leave your machine and when, and how to check for yourself. It's a description of how the software behaves, not a legal agreement.

## In short

- **Your documents, their index, and your chats stay on your machine.**
- **With a local model (Ollama), nothing you ask leaves your machine.**
- **With a cloud model, your question goes to that provider**, along with the passages and recent conversation needed to answer it.
- **Models are downloaded once**, the first time they're used; after that DocuRAG loads them from disk without contacting anyone.
- **No usage telemetry.** DocuRAG turns off the telemetry that some of its libraries send by default.
- **Nothing on the internet can connect to DocuRAG.** It listens on this machine only.
- **One switch turns off every outside connection**, and the Network tab shows each one that does happen, including exactly what was sent.

## What DocuRAG stores, and where

| What | Where | Notes |
|---|---|---|
| Your documents | `pdf_db/` in the project folder | The files you add, as they are |
| The search index | `chroma_db/` | The text of every passage and its embedding. Treat it like the documents themselves: text can be recovered from it |
| Your collections | `pdf_db/collections.json` | The names you gave them and which documents are in each; no dates, and nothing about your chats |
| The manifest | `pdf_db/manifest.json` | File names, fingerprints, and when each was added and indexed; dates are shown only if you turn them on in Settings > Privacy, written as Settings > Date & time says |
| Chats and settings (including your own instructions) | Your browser's storage, in this browser only | Never sent to the API except the conversation needed for the question you're asking; clearing the browser's site data removes them |
| API keys | The macOS Keychain, if saved in Settings > Models & keys; otherwise `.env` in the project folder | Shown as the last four characters; the whole key only when you ask to see or copy it (it hides again after 30 seconds, and is never logged). Remove a key there, from the Keychain or from `.env` (its line is deleted, not commented out). `.env` is ignored by Git, so it's never committed |
| Your Internet access choice | `.docurag/network.json` | Just the on or off setting; the connection log is kept in memory only |
| Models you add from a file | Ollama's folder (`~/.ollama/models`) | A file you drop or choose goes only to DocuRAG's own server on this Mac (browsers can't share a file's location), is written briefly next to Ollama's models, and is deleted once Ollama has its copy. Nothing leaves your Mac |
| Downloaded models | `~/.cache/docurag/models` (or `FASTEMBED_CACHE_PATH`) for embedding and reranker models; Ollama's in `~/.ollama` | Settings > Storage & cache shows and removes DocuRAG's |
| Evaluation reports | `evals/results/` | Questions, scores, and the commit; no dates |
| Exports you make | Where you save them | Chat transcripts, PDFs, copied answers and Traces, and the network log carry no dates unless you turn on Settings > Date & time > Times in copies and exports; PDF metadata never carries one |

**Password-protected files.** A password you type to open a file is used once to read it and is never stored. Protecting a file in your library encrypts the file itself; its passages remain readable in the index, which the Protect screen points out.

## When DocuRAG connects to the internet

**1. A cloud model, when you choose one.** Each question sends the provider:

- your question;
- the recent conversation, if memory is on: up to the number of earlier turns set in Settings > Answers, with long earlier answers shortened;
- in **Sourced** mode, the retrieved passages (five by default), with their file names and page numbers;
- in **Freeform** mode, no passages;
- your own instructions from Settings > Answers, if you've set any (the Network tab labels them).

Routing a message and rewriting a follow-up question into a search query are separate requests to the same provider, with the same conversation. What the provider does with this is governed by its own terms. With a local model through Ollama, none of this leaves your machine.

**2. Downloading a model, the first time it's needed.** The embedding model, and the reranker if you turn one on, come from Hugging Face. A download tells Hugging Face your IP address, which model you asked for, and your software versions. Once a model is on disk, DocuRAG loads it without going online (without this, the library it uses would contact Hugging Face on every start). The comparison tool downloads the models it compares, after checking there's room for them.

**3. Downloading a model through Ollama, when you ask.** In Settings > Models & keys, choosing a model to download asks Ollama to fetch it from its own library or from Hugging Face. Ollama does the downloading itself, so those sites see your IP address and which model you chose. DocuRAG records the request in the Network tab, and doesn't ask at all while internet access is off; Ollama, as a separate program, isn't covered by DocuRAG's switch otherwise. Pasting a link works a little differently: looking up a Hugging Face page, or downloading a `.gguf` file from another site, is done by DocuRAG itself, so it goes through the Internet access switch and shows in the Network tab. Only secure (https) links to public sites are accepted.

**4. Installing and updating.** Setting up the project (`uv sync`, `npm ci`) downloads packages from PyPI and npm, as any software install does. This is outside the running app.

**Outside DocuRAG.** Ollama is a separate app with its own behavior; for example, it checks for its own updates. Your browser is separate too.

## Telemetry

DocuRAG sends no usage statistics. It also turns off the ones its libraries would send by default: Chroma (`ANONYMIZED_TELEMETRY`) and Hugging Face (`HF_HUB_DISABLE_TELEMETRY`) when the app starts, and Next.js (`NEXT_TELEMETRY_DISABLED`) in the web app's scripts. A value you set yourself in the environment is respected. LangSmith tracing runs only if you configure it with your own API key.

## Who can connect to DocuRAG

- The API and the web app listen on `127.0.0.1`, so only programs on this machine can reach them. Docker publishes its ports to `127.0.0.1` as well.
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

## Metadata in the files you add

Files often carry details about their author and origin: a PDF's or Word file's author, software, and dates, and a photo's camera, date taken, and GPS location. With **Settings > Documents & index > Remove metadata when adding files** on, DocuRAG removes these before a file is stored and indexed, and each upload says what was removed. Page contents are never changed; JPEG photos keep their picture data byte for byte (a photo stored sideways is turned upright and saved once, since its orientation tag goes too); password-protected PDFs are left as they are. Text, Markdown, and web pages are stored unchanged. The switch is off by default.

## Who else can reach your data

- **Other devices on your network can't:** the API and the web app listen on this machine only (`127.0.0.1`), and the API refuses requests addressed to it under any other name.
- **Other websites in your browser can't read anything:** the API's answers are only readable by the web app's own address.
- **Other programs and other accounts on this machine can't:** every request to the API except `/health` must carry DocuRAG's access key. The key is random, kept in `.docurag/api-key` (readable by your account only) until you make a new one, and handed to your browser by the launcher's link; the browser keeps it. Refused requests show in the Network tab under Incoming refused. Make a new key in Settings > Privacy, or with `uv run python -m docurag.core.access --new`.
- **Other accounts can't read your files:** at start, DocuRAG limits `pdf_db/`, `chroma_db/`, `.docurag/`, and `.env` to your account (folders 700, files 600) and makes new files that way. Settings > Privacy says if anything is still readable by others, with a button to fix it.
- **What no app can promise:** a program running as *your own* account can read what you can, the key file included. The operating system's account boundary is where this protection ends.

## This Mac's details

The Network tab's **This Mac** card shows this machine's addresses on each network and the DNS servers it uses. They're read on this machine: nothing is asked of anyone, and they're hidden until you click the eye. Your **public address** (what websites see) can only be learned from an outside service, so DocuRAG asks `api.ipify.org` only when you click **Check my public address**; that goes through the switch and your rules like any connection, shows in the log, and the answer isn't kept. Connection addresses in the Network tab have their own eye (shown by default); hidden addresses are left out of the log's download too.

## The Internet access switch and the Network tab

**Settings > Privacy > Internet access** decides whether DocuRAG may connect outside this machine at all. Turned off, DocuRAG's server refuses every outside connection and every outside name lookup (so not even your DNS server hears where it would have gone), and Hugging Face downloads switch to offline. Cloud models and model downloads then stop working, with a message saying why; a local model through Ollama and everything else keep working. The choice is saved in `.docurag/network.json` and applies to everything DocuRAG runs: the API and the evaluation tools. `INTERNET=off` in `.env` sets the starting value before you've chosen.

The **Network** tab shows, live (filter by connections, cloud requests, blocked, or incoming refused, or search by name, address, or purpose):

- every outside destination DocuRAG's server reached, grouped by parent domain (`storage.googleapis.com` under `googleapis.com`, using the public suffix list bundled with the app, so nothing is looked up online), with each address it used, how often, and why ("Anthropic (cloud model)", "Downloading a model from Hugging Face");
- for each request to a cloud model, **exactly what was sent**: the instructions, your question, the passages, and the earlier conversation, with the number of characters;
- every attempt the switch blocked, and every request refused because it wasn't addressed to this machine;
- what the **operating system** reports for DocuRAG's server right now: the addresses it listens on (marked "this machine only" when they are) and any open connection outside, flagged if the guard's log doesn't account for it.

**Rules** in the Network tab allow or block one destination and everything under it: a rule for `googleapis.com` covers `storage.googleapis.com`, and the most specific rule wins. Destinations without a rule are allowed by default; switch the default to block, and only destinations you allow may connect. A blocked name is refused before any lookup, so your DNS server doesn't hear it either, and the log says which rule did it. Internet access off still beats every rule. Rules are saved with the switch in `.docurag/network.json` and apply to everything DocuRAG runs. DocuRAG also checks them before it starts something that would fail: a cloud model, checking an API key, looking up or downloading a model from a link, or asking Ollama to download a model (Ollama does that downloading itself, so a rule stops DocuRAG from asking, not Ollama). One thing to know: when Hugging Face is refused, model downloads fall back to Google's storage (`storage.googleapis.com`), so block `googleapis.com` too if you mean to stop them; the Network tab says so when it applies.

The **header** shows Online or Offline at a glance, with this session's outside activity, and links to the Network tab. When a cloud model is selected and access is off, its badge turns amber and says why.

The log lives in the server's memory for the current session only: it's never written to disk, and restarting DocuRAG clears it. You can also clear it yourself (the trash icon in the Network tab), or download it as text or data; the download leaves out times unless you turn on Settings > Date & time > Times in copies and exports. In the activity list, DocuRAG's own instructions to the model are boxed and closed by default, since they're the same for every request; the download includes them in full.

**What this covers, and what it doesn't.** The switch works inside DocuRAG's server process, where all of DocuRAG's own network traffic happens. Ollama and your browser are separate programs, with their own behavior. Code with its own network stack isn't stopped by a guard like this; with access off nothing in DocuRAG should start such code, and the operating system's view in the Network tab would show its connection anyway. For an independent check, use the tools under "Check it yourself".

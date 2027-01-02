# Security

## Reporting a vulnerability

Please report security problems privately, not in a public issue: on GitHub, open this repository's **Security** tab and choose **Report a vulnerability**. Include what you found, how to reproduce it, and what an attacker could do with it. You'll get a reply as soon as possible, and credit in the fix if you'd like it.

Fixes go to the `main` branch; there are no separately maintained older versions.

## How DocuRAG is meant to run

DocuRAG is a single-user app for your own machine. Its security rests on staying local:

- **Reachable from this machine only.** The API (port 8000) and the web app (3000) listen on `127.0.0.1`. Docker publishes its ports to `127.0.0.1` too. Other devices on your network can't connect.
- **An off switch for the internet.** Settings > Privacy > Internet access makes the server refuse every outside connection; Insights > Network lists each connection that does happen. See [PRIVACY.md](PRIVACY.md).
- **No look-alike host names.** The API answers only requests addressed to `localhost`, `127.0.0.1`, or `::1`, so a web page can't reach it by pointing a domain name at your machine (DNS rebinding). Only the web app's own address may call it from a browser (CORS).
- **An access key on every request.** Apart from `/health`, the API refuses any request without DocuRAG's access key (`X-DocuRAG-Key`), so other programs and other accounts on the same machine can't read your documents or activity. The key is random, stored in `.docurag/api-key` readable by your account only, handed to your browser by the launcher's link, and replaceable in Settings > Privacy. It isn't a login system for a network: don't expose the API (for example with `--host 0.0.0.0` or a tunnel) without real access control in front of it.
- **Files for your account only.** At start, DocuRAG limits its data folders and `.env` to your account (700 and 600) and creates new files that way.
- **Your files stay yours.** Documents, the index, and chats never leave your machine unless you choose a cloud model, which then receives the passages needed to answer. [PRIVACY.md](PRIVACY.md) covers exactly what goes where.
- **Untrusted documents.** Text inside a document could try to steer the model (prompt injection). DocuRAG treats passages as material to quote, and it has no tools that change files or send anything, which limits what such text can do; review answers from documents you don't trust.

## In scope

Anything in this repository: the API, the web app, the evaluation tools, and the Docker setup. Problems in dependencies (Chroma, fastembed, Ollama, model providers) are welcome too; they'll be passed on upstream.

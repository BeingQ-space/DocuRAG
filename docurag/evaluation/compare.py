# Copyright 2026 BeingQ-space
#
# Licensed under the Apache License, Version 2.0 (the "License");
# you may not use this file except in compliance with the License.
# You may obtain a copy of the License at
#
#     http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.


"""
Compares embedding models and search modes on your own PDFs: builds a temporary
index for each embedding model, then scores every search mode on it with the
evaluation set (no answer-model calls). Your real index and manifest are never
touched.

    uv run python -m docurag.evaluation.compare
    uv run python -m docurag.evaluation.compare --embeddings google/embeddinggemma-300m --retrieval dense,hybrid

A search mode is "dense" (meaning only) or "hybrid" (meaning and keywords),
optionally followed by "+" and a reranker, e.g. hybrid+jinaai/jina-reranker-v1-tiny-en.
The first run downloads each model once (EmbeddingGemma and bge-reranker-base
about 1.1 GB each). A model that won't fit in the free disk space is skipped, and
the report covers whatever finished.

P.S. File contains 2 sections and 6 functions.
"""


import argparse
import contextlib
import io
import shutil
import sys
import tempfile
import time
from pathlib import Path

from ..core import pipeline as rag
from . import runner

DEFAULT_EMBEDDINGS = "sentence-transformers/all-MiniLM-L6-v2,google/embeddinggemma-300m,Qwen/Qwen3-Embedding-0.6B-Q"
DEFAULT_RETRIEVAL = "dense,hybrid,hybrid+jinaai/jina-reranker-v1-tiny-en,hybrid+BAAI/bge-reranker-base"
OVERRIDDEN = ("CHROMA_PATH", "MANIFEST_PATH", "EMBEDDING_MODEL", "RETRIEVAL", "RERANKER")
# Approximate download sizes, to check free space before a download (unknown models: 1.5 GB)
APPROX_BYTES = {"embeddinggemma": 1.25e9, "qwen3-embedding-0.6b-q": 0.7e9, "qwen3-embedding": 1.25e9,
                "bge-reranker-base": 1.15e9, "jina-reranker-v1-tiny": 0.15e9, "jina-reranker-v1-turbo": 0.16e9,
                "jina-reranker-v2": 1.15e9, "ms-marco-minilm": 0.1e9, "all-minilm": 0.1e9}
MARGIN = 0.5e9                                              # left free after a download


########################################################################
# ___ SECTION 1: ONE EMBEDDING MODEL ___
# FUNCTION 1
def parse_mode(text):
    """
    Reads a search mode like "hybrid+BAAI/bge-reranker-base".

    Returns:
        A dict with retrieval ("dense" or "hybrid") and reranker ("" when off).

    Raises:
        ValueError: If the mode isn't dense or hybrid.
    """

    retrieval, _, reranker = text.strip().partition("+")
    if retrieval not in ("dense", "hybrid"):
        raise ValueError(f"Unknown search mode {text!r}: use dense or hybrid, optionally +reranker")

    return {"retrieval": retrieval, "reranker": reranker.strip()}


# FUNCTION 2
def mode_label(mode):
    """A short name for a search mode: "meaning", "meaning + keywords", "... + rerank (model)"."""

    name = "meaning" if mode["retrieval"] == "dense" else "meaning + keywords"
    return name + (f" + rerank ({mode['reranker'].split('/')[-1]})" if mode["reranker"] else "")


# FUNCTION 3
def room_for(model):
    """
    Whether a model is already downloaded, or fits in the free disk space with a
    margin left over.

    Returns:
        (True, "") when it's fine; (False, reason) when it would not fit.
    """

    from ..core import cache
    root = cache._fastembed_root()
    if root.is_dir() and any(cache._matches(d, model) for d in root.iterdir() if d.is_dir()):
        return True, ""
    name = model.split("/")[-1].lower()
    size = next((v for k, v in APPROX_BYTES.items() if k in name), 1.5e9)
    probe = root if root.exists() else root.parent
    free = shutil.disk_usage(probe).free
    if free >= size + MARGIN:
        return True, ""

    return False, f"needs about {(size + MARGIN) / 1e9:.1f} GB free to download, {free / 1e9:.1f} GB free"


# FUNCTION 4
def evaluate_embedding(model, modes, questions, exact_ids):
    """
    Builds a temporary index with one embedding model from the PDFs in PDF_PATH,
    scores each search mode on it, then deletes the temporary index.

    Args:
        model: The embedding model's name.
        modes: Dicts from parse_mode.
        questions: The question file's path.
        exact_ids: Ids of the questions tagged exact-term.

    Returns:
        A dict with the model, chunk count, indexing seconds, and one result per mode.
    """

    saved = {name: getattr(rag, name) for name in OVERRIDDEN}
    workdir = Path(tempfile.mkdtemp(prefix="docurag-compare-"))
    try:
        rag.CHROMA_PATH, rag.MANIFEST_PATH = workdir / "chroma", workdir / "manifest.json"
        rag.EMBEDDING_MODEL = model
        start = time.perf_counter()
        with contextlib.redirect_stdout(io.StringIO()):                  # ingestion logs are noisy
            chunks = rag.add_new_pdfs_if_needed()
        index_seconds = round(time.perf_counter() - start)
        results = []
        for mode in modes:
            if mode["reranker"]:
                fits, why = room_for(mode["reranker"])
                if not fits:
                    results.append({"mode": mode, "skipped": why})
                    continue
            rag.RETRIEVAL, rag.RERANKER = mode["retrieval"], mode["reranker"]
            t0 = time.perf_counter()
            _settings, rows, summary = runner.run(questions, progress=lambda line: None)
            per_q = (time.perf_counter() - t0) * 1000 / max(1, len(rows))
            ranks = {r["id"]: r.get("answer_rank") for r in rows if "rank" in r}
            exact = [ranks.get(i) for i in exact_ids if i in ranks]
            results.append({"mode": mode, "summary": summary, "ranks": ranks, "ms": round(per_q),
                            "exact": (sum(1 for r in exact if r and r <= 5), len(exact))})
        return {"model": model, "chunks": chunks, "seconds": index_seconds, "results": results}
    finally:
        for name, value in saved.items():
            setattr(rag, name, value)
        try:
            from chromadb.api.client import SharedSystemClient
            SharedSystemClient.clear_system_cache()                    # release the temporary database
        except Exception:
            pass
        shutil.rmtree(workdir, ignore_errors=True)


########################################################################
# ___ SECTION 2: COMPARISON ___
# FUNCTION 5
def render_markdown(runs):
    """
    Formats the comparison: one row per embedding model and search mode, then
    the questions whose answer rank differs.

    Args:
        runs: Results from evaluate_embedding, in order.

    Returns:
        The report text.
    """

    def frac(pair):
        c, t = pair
        return f"{c} of {t} ({round(100 * c / t)}%)" if t else "n/a"

    current_model, current_mode = rag.EMBEDDING_MODEL, {"retrieval": rag.RETRIEVAL, "reranker": rag.RERANKER}
    out = ["# Retrieval comparison", "",
           "Retrieval only (no answer-model calls). Each embedding model was built in a temporary index from the same PDFs; "
           "your real index wasn't changed. Exact-term questions hinge on a form number or name.", "",
           "| Embedding model | Search | Page in top 5 | Answer in top 1 | Answer in top 3 | Answer in top 5 | Answer MRR@10 | Exact-term in top 5 | Time per question |",
           "|---|---|---|---|---|---|---|---|---|"]
    done = [run for run in runs if "results" in run]
    for run in done:
        for r in run["results"]:
            if "skipped" in r:
                continue
            s = r["summary"]["retrieval"]
            now = " (current)" if run["model"] == current_model and r["mode"] == current_mode else ""
            out.append(f"| {run['model'].split('/')[-1]} | {mode_label(r['mode'])}{now} | {frac(s['hit@5'])} | {frac(s['answer@1'])} "
                       f"| {frac(s['answer@3'])} | {frac(s['answer@5'])} | {s['answer_mrr@10']} | {frac(r['exact'])} | {r['ms']} ms |")
    out += ["", "## Index builds", "", "| Embedding model | Chunks | Seconds to index |", "|---|---|---|"]
    out += [f"| {run['model'].split('/')[-1]} | {run['chunks']:,} | {run['seconds']} |" for run in done]
    missed = [(run["model"], "", run.get("skipped") or run.get("error")) for run in runs if "results" not in run]
    missed += [(run["model"], mode_label(r["mode"]), r["skipped"]) for run in done for r in run["results"] if "skipped" in r]
    if missed:
        out += ["", "## Skipped or failed", ""]
        out += [f"- {m.split('/')[-1]}{(', ' + md) if md else ''}: {why}" for m, md, why in missed]

    cols = [(f"{run['model'].split('/')[-1]}, {mode_label(r['mode'])}", r["ranks"])
            for run in done for r in run["results"] if "skipped" not in r]
    ids = list(cols[0][1]) if cols else []
    differing = [i for i in ids if len({c[1].get(i) for c in cols}) > 1]
    out += ["", "## Where they disagree", "",
            "Rank at which each question's answer was retrieved (miss = not in the top 10)."
            + ("" if differing else " Every combination ranked every question the same."), ""]
    if differing:
        out += ["| Question | " + " | ".join(c[0] for c in cols) + " |", "|---|" + "---|" * len(cols)]
        for i in differing:
            out.append(f"| {i} | " + " | ".join(str(c[1].get(i) or "miss") for c in cols) + " |")

    return "\n".join(out) + "\n"


# FUNCTION 6
def main(argv=None):
    """
    Runs every combination and writes evals/results/compare-<number>.md and compare-latest.md.

    Returns:
        A process exit code (0 on success).
    """

    p = argparse.ArgumentParser(prog="python -m docurag.evaluation.compare",
                                description="Compare embedding models and search modes by retrieval quality on your own PDFs.")
    p.add_argument("--embeddings", default=DEFAULT_EMBEDDINGS, help="comma-separated fastembed model names")
    p.add_argument("--retrieval", default=DEFAULT_RETRIEVAL, help="comma-separated dense|hybrid[+reranker]")
    p.add_argument("--questions", default="evals/questions.jsonl")
    p.add_argument("--out", default="evals/results")
    args = p.parse_args(argv)

    try:
        modes = [parse_mode(m) for m in args.retrieval.split(",") if m.strip()]
    except ValueError as e:
        print(e, file=sys.stderr)
        return 1
    models = [m.strip() for m in args.embeddings.split(",") if m.strip()]
    items, errors = runner.load_questions(args.questions)
    if errors:
        print("The question file has problems:\n  " + "\n  ".join(errors), file=sys.stderr)
        return 1
    if not rag.document_files():
        print(f"No PDFs in {rag.PDF_PATH.resolve()}; add some first.", file=sys.stderr)
        return 1
    exact_ids = [q["id"] for q in items if "exact-term" in (q.get("tags") or [])]

    print(f"Comparing {len(models)} embedding models x {len(modes)} search modes; "
          "each model re-embeds your PDFs in a temporary index (first use downloads it).")
    runs = []
    for n, model in enumerate(models, start=1):
        fits, why = room_for(model)
        if not fits:
            print(f"[{n}/{len(models)}] {model}: skipped, {why}", flush=True)
            runs.append({"model": model, "skipped": why})
            continue
        print(f"[{n}/{len(models)}] {model}: building a temporary index and scoring...", flush=True)
        try:
            run = evaluate_embedding(model, modes, args.questions, exact_ids)
        except Exception as e:
            reason = str(e).strip().splitlines()[-1][:200] if str(e).strip() else type(e).__name__
            print(f"[{n}/{len(models)}] {model}: failed ({reason})", flush=True)
            runs.append({"model": model, "error": reason})
            if "no space left" in str(e).lower():
                print("Out of disk space: stopping here. Free some space, then run the remaining models with --embeddings.", flush=True)
                break
            continue
        for r in run["results"]:
            if "skipped" in r:
                print(f"    {mode_label(r['mode'])}: skipped, {r['skipped']}", flush=True)
                continue
            s = r["summary"]["retrieval"]
            print(f"    {mode_label(r['mode'])}: answer in top 5 {s['answer@5'][0]}/{s['answer@5'][1]}, "
                  f"MRR {s['answer_mrr@10']}, exact-term {r['exact'][0]}/{r['exact'][1]}, {r['ms']} ms per question", flush=True)
        print(f"    ({run['chunks']:,} chunks, indexed in {run['seconds']} s)", flush=True)
        runs.append(run)

    if not any("results" in run for run in runs):
        print("Nothing finished, so there's no report.", file=sys.stderr)
        return 1
    report = render_markdown(runs)
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    path = out / f"compare-{runner.next_number(out, 'compare'):03d}.md"
    path.write_text(report, encoding="utf-8")
    (out / "compare-latest.md").write_text(report, encoding="utf-8")
    print(f"\nReport: {path} (also {out / 'compare-latest.md'})")

    return 0


if __name__ == "__main__":
    sys.exit(main())

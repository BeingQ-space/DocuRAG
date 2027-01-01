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
Compares chunking settings on your own PDFs: builds a temporary index for each
setting, scores retrieval with the evaluation set (no model calls), and writes a
comparison table. Your real index and manifest are never touched.

    uv run python -m docurag.evaluation.sweep
    uv run python -m docurag.evaluation.sweep --configs lines:500:50,sentences:800:120:headers

A setting is strategy:size:overlap, with ":headers" to start each chunk with its
document and page. Each one re-embeds every PDF, so expect a minute or two each.

P.S. File contains 2 sections and 5 functions.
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

DEFAULT_CONFIGS = ("lines:500:50,lines:800:100,sentences:500:50,sentences:800:120,"
                   "sentences:800:120:headers,sentences:1000:150:headers")
OVERRIDDEN = ("CHROMA_PATH", "MANIFEST_PATH", "CHUNK_STRATEGY", "CHUNK_SIZE", "CHUNK_OVERLAP", "CHUNK_HEADERS")


########################################################################
# ___ SECTION 1: ONE SETTING ___
# FUNCTION 1
def parse_config(text):
    """
    Reads one setting like "sentences:800:120:headers".

    Args:
        text: strategy:size:overlap, optionally followed by :headers.

    Returns:
        A dict with strategy, size, overlap, and headers.

    Raises:
        ValueError: If the setting is malformed.
    """

    parts = text.strip().split(":")
    if len(parts) not in (3, 4) or parts[0] not in ("lines", "sentences") or (len(parts) == 4 and parts[3] != "headers"):
        raise ValueError(f"'{text}': expected strategy:size:overlap[:headers], strategy 'lines' or 'sentences'")
    try:
        size, overlap = int(parts[1]), int(parts[2])
    except ValueError:
        raise ValueError(f"'{text}': size and overlap must be whole numbers")
    if not (100 <= size <= 2000) or not (0 <= overlap < size):
        raise ValueError(f"'{text}': size must be 100-2000 and overlap smaller than size")

    return {"strategy": parts[0], "size": size, "overlap": overlap, "headers": len(parts) == 4}


# FUNCTION 2
def label(config):
    """A short readable name, e.g. "sentences 800/120 + headers"."""

    return f"{config['strategy']} {config['size']}/{config['overlap']}" + (" + headers" if config["headers"] else "")


# FUNCTION 3
def evaluate_config(config, questions):
    """
    Builds a temporary index with one chunking setting from the PDFs in
    PDF_PATH, scores retrieval, then deletes the temporary index.

    Args:
        config: A dict from parse_config.
        questions: The question file's path.

    Returns:
        A dict with the setting, chunk count, seconds taken, summary, and each
        question's answer rank.
    """

    saved = {name: getattr(rag, name) for name in OVERRIDDEN}
    workdir = Path(tempfile.mkdtemp(prefix="docurag-sweep-"))
    start = time.perf_counter()
    try:
        rag.CHROMA_PATH, rag.MANIFEST_PATH = workdir / "chroma", workdir / "manifest.json"
        rag.CHUNK_STRATEGY, rag.CHUNK_SIZE = config["strategy"], config["size"]
        rag.CHUNK_OVERLAP, rag.CHUNK_HEADERS = config["overlap"], config["headers"]
        with contextlib.redirect_stdout(io.StringIO()):                  # ingestion logs are noisy
            chunks = rag.add_new_pdfs_if_needed()
        _settings, results, summary = runner.run(questions, progress=lambda line: None)
        return {"config": config, "chunks": chunks, "seconds": round(time.perf_counter() - start),
                "summary": summary, "ranks": {r["id"]: r.get("answer_rank") for r in results if "rank" in r}}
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
# FUNCTION 4
def render_markdown(runs, current):
    """
    Formats the comparison: one row per setting, then the questions whose
    answer rank differs between settings.

    Args:
        runs: Results from evaluate_config, in order.
        current: The chunking settings in effect (marked in the table).

    Returns:
        The report text.
    """

    def frac(pair):
        c, t = pair
        return f"{c} of {t} ({round(100 * c / t)}%)" if t else "n/a"

    out = ["# Chunking sweep", "",
           "Retrieval only (no model calls). Each setting was built in a temporary index from the same PDFs; "
           "your real index wasn't changed.", "",
           "| Chunking | Chunks | Page in top 5 | Answer in top 1 | Answer in top 3 | Answer in top 5 | Answer MRR@10 |",
           "|---|---|---|---|---|---|---|"]
    for r in runs:
        s = r["summary"]["retrieval"]
        same = all(r["config"].get(f) == current.get(f) for f in ("strategy", "size", "overlap", "headers"))
        name = label(r["config"]) + (" (current)" if same else "")
        out.append(f"| {name} | {r['chunks']:,} | {frac(s['hit@5'])} | {frac(s['answer@1'])} | {frac(s['answer@3'])} "
                   f"| {frac(s['answer@5'])} | {s['answer_mrr@10']} |")

    ids = list(runs[0]["ranks"]) if runs else []
    differing = [i for i in ids if len({r["ranks"].get(i) for r in runs}) > 1]
    out += ["", "## Where the settings disagree", "",
            "Rank at which each question's answer was retrieved (miss = not in the top 10)."
            + ("" if differing else " Every setting ranked every question the same."), ""]
    if differing:
        out += ["| Question | " + " | ".join(label(r["config"]) for r in runs) + " |",
                "|---|" + "---|" * len(runs)]
        for i in differing:
            out.append(f"| {i} | " + " | ".join(str(r["ranks"].get(i) or "miss") for r in runs) + " |")

    return "\n".join(out) + "\n"


# FUNCTION 5
def main(argv=None):
    """
    Runs every setting and writes evals/results/sweep-<number>.md and sweep-latest.md.

    Returns:
        A process exit code (0 on success).
    """

    p = argparse.ArgumentParser(prog="python -m docurag.evaluation.sweep",
                                description="Compare chunking settings by retrieval quality on your own PDFs.")
    p.add_argument("--configs", default=DEFAULT_CONFIGS, help="comma-separated strategy:size:overlap[:headers]")
    p.add_argument("--questions", default="evals/questions.jsonl")
    p.add_argument("--out", default="evals/results")
    args = p.parse_args(argv)

    try:
        configs = [parse_config(c) for c in args.configs.split(",") if c.strip()]
    except ValueError as e:
        print(e, file=sys.stderr)
        return 1
    _items, errors = runner.load_questions(args.questions)
    if errors:
        print("The question file has problems:\n  " + "\n  ".join(errors), file=sys.stderr)
        return 1
    if not rag.document_files():
        print(f"No PDFs in {rag.PDF_PATH.resolve()}; add some first.", file=sys.stderr)
        return 1

    print(f"Comparing {len(configs)} chunking settings; each re-embeds your PDFs in a temporary index.")
    runs = []
    for n, config in enumerate(configs, start=1):
        print(f"[{n}/{len(configs)}] {label(config)}: building a temporary index and scoring...", flush=True)
        r = evaluate_config(config, args.questions)
        s = r["summary"]["retrieval"]
        print(f"[{n}/{len(configs)}] {label(config)}: answer in top 5 {s['answer@5'][0]}/{s['answer@5'][1]}, "
              f"MRR {s['answer_mrr@10']} ({r['chunks']:,} chunks, {r['seconds']} s)", flush=True)
        runs.append(r)

    report = render_markdown(runs, rag.chunking_settings())
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    path = out / f"sweep-{runner.next_number(out, 'sweep'):03d}.md"
    path.write_text(report, encoding="utf-8")
    (out / "sweep-latest.md").write_text(report, encoding="utf-8")
    print(f"\nReport: {path} (also {out / 'sweep-latest.md'})")

    return 0


if __name__ == "__main__":
    sys.exit(main())

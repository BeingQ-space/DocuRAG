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
Runs the evaluation set against the live index (and, with answers on, a model),
then writes a JSON record and a Markdown report.

P.S. File contains 3 sections and 11 functions.
"""


import json
import re
import subprocess
import time
from pathlib import Path

from ..core import agent, library
from ..core import pipeline as rag
from . import metrics as m

TYPES = ("answerable", "unanswerable", "small_talk")
K_MAX = 10 # retrieval depth behind hit@k and MRR


########################################################################
# ___ SECTION 1: DATASET ___
# FUNCTION 1
def validate_questions(items):
    """
    Checks the shape of every item, so a typo fails loudly instead of skewing scores.

    Args:
        items: Parsed question dicts.

    Returns:
        A list of problems (empty when the set is valid).
    """

    errors, seen = [], set()
    for it in items:
        label = it.get("id") or "?"
        if not isinstance(it.get("id"), str) or not it["id"]:
            errors.append(f"{label}: missing id")
        elif it["id"] in seen:
            errors.append(f"{label}: duplicate id")
        seen.add(it.get("id"))
        if it.get("type") not in TYPES:
            errors.append(f"{label}: type must be one of {', '.join(TYPES)}")
        if not isinstance(it.get("question"), str) or not it["question"].strip():
            errors.append(f"{label}: missing question")
        if it.get("type") != "answerable":
            continue
        gold = it.get("gold")
        if not (isinstance(gold, list) and gold and all(
                isinstance(g, dict) and isinstance(g.get("source"), str) and isinstance(g.get("pages"), list)
                and g["pages"] and all(isinstance(p, int) and p >= 1 for p in g["pages"]) for g in gold)):
            errors.append(f"{label}: gold must list sources with 1-based page numbers")
        facts = it.get("facts")
        if not (isinstance(facts, list) and facts and all(
                isinstance(f, list) and f and all(isinstance(x, str) and x.strip() for x in f) for f in facts)):
            errors.append(f"{label}: facts must be lists of acceptable wordings")

    return errors


# FUNCTION 2
def load_questions(path):
    """
    Reads a JSON Lines question file (one item per line).

    Args:
        path: The file's path.

    Returns:
        A tuple (items, problems).
    """

    items, errors = [], []
    for n, line in enumerate(Path(path).read_text(encoding="utf-8").splitlines(), start=1):
        if not line.strip():
            continue
        try:
            items.append(json.loads(line))
        except json.JSONDecodeError as e:
            errors.append(f"line {n}: not valid JSON ({e.msg})")

    return items, errors + validate_questions(items)


########################################################################
# ___ SECTION 2: SCORING ONE QUESTION ___
# FUNCTION 3
def score_retrieval(item):
    """
    Retrieves the top K_MAX passages for an answerable question and finds two
    ranks: the first passage from an expected page, and the point where the
    expected pages' passages so far contain every expected fact. Pages hold
    several chunks, so the first can come well before (or without) the second.

    Args:
        item: An answerable question.

    Returns:
        A dict with rank and answer_rank (None if missed) and the top 3 retrieved locations.
    """

    docs = rag.retrieve_top_k(item["question"], K_MAX)
    retrieved = [(str(d.metadata.get("source", "unknown")), rag.display_page(d.metadata)) for d in docs]
    answer_rank, pool = None, []
    for rank, (d, (source, page)) in enumerate(zip(docs, retrieved), start=1):
        if m.gold_match(source, page, item["gold"]):
            pool.append(d.page_content or "")
            if all(m.fact_found(" ".join(pool), f) for f in item["facts"]):
                answer_rank = rank
                break

    return {"rank": m.first_gold_rank(retrieved, item["gold"]), "answer_rank": answer_rank,
            "retrieved": [f"{s} p.{p}" for s, p in retrieved[:3]]}


# FUNCTION 4
def score_answer(item, mode, top_k, llm_kwargs, route):
    """
    Asks the question the way the app does and scores the answer.

    Args:
        item: Any question.
        mode: "single_pass" or "agentic".
        top_k: Passages per search.
        llm_kwargs: Provider/model override, or None for the app's default.
        route: Single-pass routing on or off.

    Returns:
        A dict with the answer, timing, tokens, abstention, citations, and, for
        answerable questions, facts found and whether it cites an expected page.
    """

    start = time.perf_counter()
    if mode == "agentic":
        answer, _citations, docs, _trace, meta = agent.answer_with_agent(
            item["question"], top_k, llm_kwargs, with_meta=True)
    else:
        answer, _citations, docs, meta = rag.answer_with_citations(
            item["question"], top_k, llm_kwargs, with_meta=True, route=route)
    seconds = time.perf_counter() - start

    passages = {i: d.page_content or "" for i, d in enumerate(docs, start=1)}
    where = {i: (str(d.metadata.get("source", "unknown")), rag.display_page(d.metadata))
             for i, d in enumerate(docs, start=1)}
    used = m.cited_indexes(answer)
    checks = m.check_citations(answer, passages)
    out = {"answer": answer, "route": meta.get("route") if mode == "single_pass" else None,
           "model": meta.get("reported_model"), "seconds": round(seconds, 2),
           "tokens": (meta.get("input_tokens") or 0) + (meta.get("output_tokens") or 0),
           "abstained": m.abstained(answer), "citations": used,
           "invalid_citations": [n for n in used if n not in passages],
           "supported": sum(c["supported"] for c in checks), "checked": len(checks)}
    if item["type"] == "answerable":
        found = [m.fact_found(answer, f) for f in item["facts"]]
        out.update(facts_found=sum(found), facts_total=len(found), correct=all(found),
                   cites_gold=any(n in where and m.gold_match(*where[n], item["gold"]) for n in used))

    return out


########################################################################
# ___ SECTION 3: RUN, SUMMARIZE, REPORT ___
# FUNCTION 5
def run(path, answers=False, mode="single_pass", top_k=5, llm_kwargs=None, route=True,
        ids=None, limit=None, progress=print):
    """
    Runs the evaluation set. Answerable questions whose documents aren't indexed
    are skipped (and reported), so a partial library still gives honest scores.

    Args:
        path: The question file.
        answers: Also ask the model (costs tokens); otherwise retrieval only.
        mode, top_k, llm_kwargs, route: How answers are produced (see score_answer).
        ids: Only these question ids (optional).
        limit: Only the first N questions (optional).
        progress: Called with one line of text per question.

    Returns:
        A tuple (settings, results, summary).

    Raises:
        ValueError: If the question file has problems or nothing is indexed.
    """

    items, errors = load_questions(path)
    if errors:
        raise ValueError("The question file has problems:\n  " + "\n  ".join(errors))
    if not rag.chroma_collection_is_nonempty():
        raise ValueError("Nothing is indexed yet. Add PDFs (the app's Documents page) and index them first.")
    if ids:
        items = [it for it in items if it["id"] in ids]
    if limit:
        items = items[:limit]

    counts = library.chunk_counts()
    indexed = {m.normalize_source(s) for s in counts}
    results = []
    for n, it in enumerate(items, start=1):
        r = {"id": it["id"], "type": it["type"], "question": it["question"]}
        missing = [g["source"] for g in it.get("gold", []) if m.normalize_source(g["source"]) not in indexed]
        if missing:
            r["skipped"] = "not indexed: " + ", ".join(missing)
        else:
            if it["type"] == "answerable":
                r.update(score_retrieval(it))
            if answers:
                try:
                    r.update(score_answer(it, mode, top_k, llm_kwargs, route))
                except Exception as e:
                    r["error"] = f"{type(e).__name__}: {e}"
        results.append(r)
        progress(_progress_line(n, len(items), r))

    if answers:
        provider, model = rag.describe_active_model(llm_kwargs)
    settings = {
        "commit": _git_commit(), "questions_file": str(path), "questions": len(items),
        "answers": answers, "mode": mode if answers else None, "top_k": top_k if answers else None,
        "routing": route if answers and mode == "single_pass" else None,
        "provider": provider if answers else None, "model": model if answers else None,
        "embedding": f"{rag.EMBEDDING_MODEL} ({rag.EMBEDDING_BACKEND})",
        "chunking": f"{rag.CHUNK_STRATEGY}, {rag.CHUNK_SIZE} characters, {rag.CHUNK_OVERLAP} overlap"
                    + (", with headers" if rag.CHUNK_HEADERS else ""),
        "indexed": f"{len(counts)} documents, {sum(counts.values()):,} chunks",
    }

    return settings, results, summarize(results, answers)


# FUNCTION 6
def summarize(results, answers):
    """
    Aggregates per-question results into headline numbers, each as [count, total]
    (so reports can show "21 of 24"), plus MRR and averages.

    Args:
        results: Per-question result dicts.
        answers: Whether answers were scored.

    Returns:
        A summary dict.
    """

    ret = [r for r in results if "rank" in r]
    def at(key, k):
        return [sum(1 for r in ret if r.get(key) and r[key] <= k), len(ret)]
    def mrr(key):
        return round(sum(1 / r[key] for r in ret if r.get(key)) / len(ret), 3) if ret else None
    s = {"questions": len(results), "skipped": sum("skipped" in r for r in results),
         "retrieval": {"hit@1": at("rank", 1), "hit@3": at("rank", 3), "hit@5": at("rank", 5), "mrr@10": mrr("rank"),
                       "answer@1": at("answer_rank", 1), "answer@3": at("answer_rank", 3),
                       "answer@5": at("answer_rank", 5), "answer_mrr@10": mrr("answer_rank")}}
    if not answers:
        return s

    ans = [r for r in results if "correct" in r]
    unanswerable = [r for r in results if r["type"] == "unanswerable" and "abstained" in r]
    routed = [r for r in results if r.get("route") is not None]
    timed = [r for r in results if "seconds" in r]
    s["answers"] = {
        "correct": [sum(r["correct"] for r in ans), len(ans)],
        "facts_found": [sum(r["facts_found"] for r in ans), sum(r["facts_total"] for r in ans)],
        "cites_expected_page": [sum(r["cites_gold"] for r in ans), len(ans)],
        "wrongly_declined": [sum(r["abstained"] and not r["correct"] for r in ans), len(ans)],
        "declined_unanswerable": [sum(r["abstained"] for r in unanswerable), len(unanswerable)],
        "supported_citations": [sum(r["supported"] for r in timed), sum(r["checked"] for r in timed)],
        "invalid_citations": [sum(bool(r["invalid_citations"]) for r in timed), len(timed)],
        "routing": [sum((r["route"] == "chat") == (r["type"] == "small_talk") for r in routed), len(routed)],
        "errors": sum("error" in r for r in results),
        "avg_seconds": round(sum(r["seconds"] for r in timed) / len(timed), 1) if timed else None,
        "avg_tokens": round(sum(r["tokens"] for r in timed) / len(timed)) if timed else None,
    }

    return s


# FUNCTION 7
def render_markdown(settings, summary, results):
    """
    Formats a run as a Markdown report: settings, headline tables, and one row
    per question.

    Args:
        settings, summary, results: As returned by run().

    Returns:
        The report text.
    """

    def frac(pair):
        c, t = pair
        return f"{c} of {t} ({round(100 * c / t)}%)" if t else "n/a"

    rows = ([("Commit", settings["commit"])] if settings.get("commit") else []) + [
            ("Questions", f"{settings['questions']} ({summary['skipped']} skipped: document not indexed)")]
    if settings["answers"]:
        rows += [("Model", f"{settings['model']} ({settings['provider']})"),
                 ("Mode", f"{settings['mode'].replace('_', '-')}, top {settings['top_k']} passages"
                  + (f", routing {'on' if settings['routing'] else 'off'}" if settings["routing"] is not None else ""))]
    else:
        rows += [("Mode", "retrieval only (no model calls)")]
    rows += [("Embeddings", settings["embedding"]), ("Chunking", settings["chunking"]), ("Index", settings["indexed"])]
    out = ["# DocuRAG evaluation", "", "| Setting | Value |", "|---|---|"] + [f"| {k} | {v} |" for k, v in rows]

    r = summary["retrieval"]
    na = lambda v: v if v is not None else "n/a"  # noqa: E731
    out += ["", "## Retrieval", "",
            "Pages hold several chunks, so two questions: did a passage from an expected page come back, and did the "
            "passages from expected pages contain every expected fact? (MRR: average of 1/rank, 0 if not in the top 10.)", "",
            "| Within the top | 1 | 3 | 5 | MRR@10 |", "|---|---|---|---|---|",
            f"| Expected page retrieved | {frac(r['hit@1'])} | {frac(r['hit@3'])} | {frac(r['hit@5'])} | {na(r['mrr@10'])} |",
            f"| Answer retrieved | {frac(r['answer@1'])} | {frac(r['answer@3'])} | {frac(r['answer@5'])} | {na(r['answer_mrr@10'])} |"]

    if "answers" in summary:
        a = summary["answers"]
        out += ["", "## Answers", "", "| Measure | Result |", "|---|---|",
                f"| Correct (every expected fact present) | {frac(a['correct'])} |",
                f"| Expected facts found | {frac(a['facts_found'])} |",
                f"| Cites an expected page | {frac(a['cites_expected_page'])} |",
                f"| Declined although the answer is in the documents | {frac(a['wrongly_declined'])} |",
                f"| Declined questions the documents can't answer | {frac(a['declined_unanswerable'])} |",
                f"| Cited sentences supported by their passages | {frac(a['supported_citations'])} |",
                f"| Answers citing a passage that wasn't retrieved | {frac(a['invalid_citations'])} |",
                f"| Routing (small talk skips search, the rest searches) | {frac(a['routing'])} |",
                f"| Errors | {a['errors']} |",
                f"| Average time per answer | {a['avg_seconds']} s |" if a["avg_seconds"] is not None else "| Average time per answer | n/a |",
                f"| Average tokens per answer | {a['avg_tokens']:,} |" if a["avg_tokens"] is not None else "| Average tokens per answer | n/a |"]

    out += ["", "## Per question", "",
            "| ID | Type | Page rank | Answer rank | Facts | Cites expected page | Route | Notes |",
            "|---|---|---|---|---|---|---|---|"]
    for x in results:
        rank = "-" if "rank" not in x else (str(x["rank"]) if x["rank"] else "miss")
        answer_rank = "-" if "answer_rank" not in x else (str(x["answer_rank"]) if x["answer_rank"] else "miss")
        facts = f"{x['facts_found']}/{x['facts_total']}" if "facts_total" in x else "-"
        cites = "-" if "cites_gold" not in x else ("yes" if x["cites_gold"] else "no")
        notes = x.get("skipped") or x.get("error") or ""
        if not notes and x.get("abstained"):
            if x.get("correct"):
                notes = "notes a gap"
            elif "answer_rank" in x:
                within = x["answer_rank"] and x["answer_rank"] <= (settings["top_k"] or 5)
                notes = "declined; answer was in the passages" if within else "declined; answer wasn't in the passages"
            else:
                notes = "declined"
        if not settings["answers"] and x["type"] != "answerable" and not notes:
            notes = "scored with --answers"
        if x.get("rank") is None and "retrieved" in x:
            notes = (notes + "; " if notes else "") + "top hit: " + x["retrieved"][0] if x["retrieved"] else notes
        out.append(f"| {x['id']} | {x['type'].replace('_', ' ')} | {rank} | {answer_rank} | {facts} | {cites} "
                   f"| {x.get('route') or '-'} | {notes} |")

    return "\n".join(out) + "\n"


# FUNCTION 8
def write_reports(settings, summary, results, out_dir):
    """
    Saves the run as JSON (for comparing runs) and Markdown (for reading), named
    by model and a run number (no dates or times), and refreshes latest.md.

    Args:
        settings, summary, results: As returned by run().
        out_dir: Folder for the reports.

    Returns:
        A tuple (json_path, markdown_path).
    """

    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    label = re.sub(r"[^A-Za-z0-9.-]+", "-", settings["model"] or "retrieval").strip("-")
    stem = f"{label}-{next_number(out, label):03d}"
    json_path, md_path = out / f"{stem}.json", out / f"{stem}.md"
    json_path.write_text(json.dumps({"settings": settings, "summary": summary, "results": results},
                                    indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    report = render_markdown(settings, summary, results)
    md_path.write_text(report, encoding="utf-8")
    (out / "latest.md").write_text(report, encoding="utf-8")

    return json_path, md_path


# FUNCTION 9
def next_number(folder, prefix):
    """
    The next free run number for files named <prefix>-<number>.<extension>.

    Args:
        folder: The reports folder.
        prefix: The file-name prefix, e.g. "claude-sonnet-5" or "sweep".

    Returns:
        One more than the highest number in use (1 if none).
    """

    pattern = re.compile(re.escape(prefix) + r"-(\d+)\.\w+")
    numbers = [int(m.group(1)) for p in Path(folder).glob(f"{prefix}-*") if (m := pattern.fullmatch(p.name))]

    return max(numbers, default=0) + 1


# FUNCTION 10
def _git_commit():
    """The current commit's short hash, or None outside a Git checkout."""

    try:
        return subprocess.run(["git", "rev-parse", "--short", "HEAD"], capture_output=True,
                              text=True, timeout=5, check=True).stdout.strip() or None
    except Exception:
        return None


# FUNCTION 11
def _progress_line(n, total, r):
    """One readable line per finished question."""

    head = f"[{n:>2}/{total}] {r['id']:<22}"
    if "skipped" in r:
        return f"{head} skipped ({r['skipped']})"
    parts = []
    if "rank" in r:
        parts.append(f"rank {r['rank'] or 'miss'} (answer {r['answer_rank'] or 'miss'})")
    if "facts_total" in r:
        parts.append(f"facts {r['facts_found']}/{r['facts_total']}")
    if r.get("route"):
        parts.append(f"route {r['route']}")
    if r.get("abstained"):
        parts.append("declined")
    if "error" in r:
        parts.append("error: " + r["error"][:80])

    return f"{head} " + ("  ".join(parts) or "done")

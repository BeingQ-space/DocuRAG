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
Command line for the evaluation set.

    uv run python -m docurag.evaluation                 # retrieval only: no model calls, free
    uv run python -m docurag.evaluation --answers       # also ask the model and score answers
    uv run python -m docurag.evaluation --check         # validate the question file only

P.S. File contains 1 section and 2 functions.
"""


import argparse
import sys
from pathlib import Path

from . import runner


########################################################################
# ___ SECTION 1: COMMAND LINE ___
# FUNCTION 1
def parse_args(argv=None):
    """
    Reads the command-line options.

    Args:
        argv: Arguments (default: sys.argv).

    Returns:
        The parsed options.
    """

    p = argparse.ArgumentParser(prog="python -m docurag.evaluation",
                                description="Score DocuRAG's retrieval and answers against a fixed question set.")
    p.add_argument("--questions", default="evals/questions.jsonl", help="question file (JSON Lines)")
    p.add_argument("--out", default="evals/results", help="folder for the reports")
    p.add_argument("--check", action="store_true", help="only validate the question file, then exit")
    p.add_argument("--answers", action="store_true", help="also ask the model and score answers (uses tokens)")
    p.add_argument("--mode", choices=["single_pass", "agentic"], default="single_pass")
    p.add_argument("--top-k", type=int, default=5, help="passages per search when answering (default 5)")
    p.add_argument("--provider", help="e.g. anthropic or ollama (default: the app's default)")
    p.add_argument("--model", help="e.g. claude-sonnet-5 or llama3.2:latest")
    p.add_argument("--no-route", action="store_true", help="turn off small-talk routing (single-pass)")
    p.add_argument("--ids", help="comma-separated question ids to run")
    p.add_argument("--limit", type=int, help="run only the first N questions")

    return p.parse_args(argv)


# FUNCTION 2
def main(argv=None):
    """
    Validates the question file, or runs the evaluation and writes the reports.

    Returns:
        A process exit code (0 on success).
    """

    args = parse_args(argv)
    items, errors = runner.load_questions(args.questions)
    if errors:
        print("The question file has problems:\n  " + "\n  ".join(errors), file=sys.stderr)
        return 1
    if args.check:
        counts = {t: sum(it["type"] == t for it in items) for t in runner.TYPES}
        print(f"{args.questions}: {len(items)} questions, valid "
              f"({counts['answerable']} answerable, {counts['unanswerable']} unanswerable, {counts['small_talk']} small talk)")
        return 0

    llm_kwargs = {k: v for k, v in (("provider", args.provider), ("model", args.model)) if v} or None
    try:
        settings, results, summary = runner.run(
            args.questions, answers=args.answers, mode=args.mode, top_k=args.top_k, llm_kwargs=llm_kwargs,
            route=not args.no_route, ids=set(args.ids.split(",")) if args.ids else None, limit=args.limit)
    except ValueError as e:
        print(e, file=sys.stderr)
        return 1

    json_path, md_path = runner.write_reports(settings, summary, results, args.out)
    r = summary["retrieval"]
    pct = lambda pair: f"{round(100 * pair[0] / pair[1])}%" if pair[1] else "n/a"  # noqa: E731
    print(f"\nRetrieval: expected page in top 5 {pct(r['hit@5'])}, answer in top 5 {pct(r['answer@5'])}, MRR {r['mrr@10']}")
    if "answers" in summary:
        a = summary["answers"]
        print(f"Answers: {pct(a['correct'])} correct, {pct(a['declined_unanswerable'])} declined when they should, "
              f"routing {pct(a['routing'])}")
    print(f"Reports: {md_path} (also {Path(args.out) / 'latest.md'}) and {json_path}")

    return 0


if __name__ == "__main__":
    sys.exit(main())

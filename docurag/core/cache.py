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
What DocuRAG caches, and clearing it: the downloaded embedding model, models
loaded in memory, old evaluation runs, and folders a crashed sweep left behind.
Your documents, the index, and chats are not caches and are never touched here.

P.S. File contains 2 sections and 7 functions.
"""


import os
import re
import shutil
import tempfile
from pathlib import Path

from . import pipeline as rag

EVAL_RESULTS = Path("evals/results")
KEEP_REPORTS = {"latest.md", "sweep-latest.md"}


########################################################################
# ___ SECTION 1: FINDING THEM ___
# FUNCTION 1
def _size(path: Path) -> int:
    """Bytes in a file or a whole folder (0 if it's gone)."""

    if path.is_file():
        return path.stat().st_size
    total = 0
    for root, _dirs, files in os.walk(path):
        for name in files:
            try:
                total += os.path.getsize(os.path.join(root, name))
            except OSError:
                pass

    return total


# FUNCTION 2
def _short(path: Path) -> str:
    """A path with the home folder shown as ~, so screenshots don't reveal the user name."""

    home = str(Path.home())
    p = str(path)

    return "~" + p[len(home):] if p.startswith(home) else p


# FUNCTION 3
def _embedding_dirs():
    """
    This model's downloaded files: fastembed's cache (system temp folder, or
    FASTEMBED_CACHE_PATH) and, for the torch backend, the Hugging Face cache.
    Only folders for DocuRAG's embedding model; other models are left alone.

    Returns:
        A list of folder Paths that exist.
    """

    short = rag.EMBEDDING_MODEL.split("/")[-1].lower()
    roots = [Path(os.getenv("FASTEMBED_CACHE_PATH", Path(tempfile.gettempdir()) / "fastembed_cache"))]
    hf = os.getenv("HF_HUB_CACHE") or (Path(os.getenv("HF_HOME", Path.home() / ".cache" / "huggingface")) / "hub")
    roots.append(Path(hf))
    found = []
    for root in roots:
        if root.is_dir():
            found += [d for d in root.iterdir() if d.is_dir() and short in d.name.lower()]

    return found


# FUNCTION 4
def _eval_runs():
    """Numbered evaluation and sweep reports (latest.md and sweep-latest.md are kept)."""

    if not EVAL_RESULTS.is_dir():
        return []

    return [p for p in EVAL_RESULTS.iterdir()
            if p.is_file() and p.name not in KEEP_REPORTS and re.search(r"-\d{3}\.(md|json)$", p.name)]


# FUNCTION 5
def _sweep_leftovers():
    """Temporary sweep indexes a crash left behind (a normal sweep deletes its own)."""

    return [p for p in Path(tempfile.gettempdir()).glob("docurag-sweep-*") if p.is_dir()]


########################################################################
# ___ SECTION 2: LISTING AND CLEARING ___
# FUNCTION 6
def list_cache():
    """
    Every cache DocuRAG keeps, with its size and what clearing it means.

    Returns:
        A list of dicts (key, label, detail, bytes, count, note).
    """

    model_dirs, runs, leftovers = _embedding_dirs(), _eval_runs(), _sweep_leftovers()
    loaded = len(rag._EMBEDDING_CACHE) + (1 if rag._OCR_ENGINE is not None else 0)

    return [
        {"key": "embedding_model", "label": "Downloaded embedding model",
         "detail": ", ".join(_short(d) for d in model_dirs) or "not downloaded",
         "bytes": sum(_size(d) for d in model_dirs), "count": len(model_dirs),
         "note": "Downloaded again on next use, which needs an internet connection."},
        {"key": "memory", "label": "Models loaded in memory",
         "detail": "embedding model and OCR engine", "bytes": None, "count": loaded,
         "note": "Frees memory now; they load again on next use, which takes a few seconds."},
        {"key": "eval_runs", "label": "Old evaluation runs",
         "detail": f"{_short(EVAL_RESULTS.resolve())} (latest.md and sweep-latest.md are kept)",
         "bytes": sum(_size(p) for p in runs), "count": len(runs),
         "note": "Numbered reports from earlier runs."},
        {"key": "sweep_leftovers", "label": "Leftover sweep folders",
         "detail": "temporary indexes from a sweep that didn't finish",
         "bytes": sum(_size(p) for p in leftovers), "count": len(leftovers),
         "note": "Safe to delete."},
    ]


# FUNCTION 7
def clear_cache(keys):
    """
    Clears the named caches.

    Args:
        keys: Any of embedding_model, memory, eval_runs, sweep_leftovers.

    Returns:
        A dict of key -> bytes freed (None for memory).

    Raises:
        ValueError: For an unknown key.
    """

    known = {"embedding_model", "memory", "eval_runs", "sweep_leftovers"}
    unknown = set(keys) - known
    if unknown:
        raise ValueError(f"Unknown cache: {', '.join(sorted(unknown))}")

    freed = {}
    if "embedding_model" in keys:
        dirs = _embedding_dirs()
        freed["embedding_model"] = sum(_size(d) for d in dirs)
        for d in dirs:
            shutil.rmtree(d, ignore_errors=True)
    if "memory" in keys:
        rag._EMBEDDING_CACHE.clear()
        rag._OCR_ENGINE = None
        freed["memory"] = None
    if "eval_runs" in keys:
        runs = _eval_runs()
        freed["eval_runs"] = sum(_size(p) for p in runs)
        for p in runs:
            p.unlink(missing_ok=True)
    if "sweep_leftovers" in keys:
        left = _sweep_leftovers()
        freed["sweep_leftovers"] = sum(_size(p) for p in left)
        for p in left:
            shutil.rmtree(p, ignore_errors=True)

    return freed

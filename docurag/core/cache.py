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

P.S. File contains 2 sections and 16 functions.
"""


import os
import re
import shutil
import tempfile
from pathlib import Path

from . import pipeline as rag

EVAL_RESULTS = Path("evals/results")
KEEP_REPORTS = {"latest.md", "sweep-latest.md", "compare-latest.md"}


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
def _fastembed_root():
    """The folder DocuRAG downloads embedding and reranker models into (see rag.models_dir)."""

    return rag.MODELS_PATH


# FUNCTION 4
def _matches(folder, model):
    """
    Whether a download folder belongs to a model. Names are compared without
    punctuation or "-Q"/"-onnx" endings, since folders are named after the
    repository the files came from (e.g. "...Qwen3-Embedding-0.6B-onnx-Q").
    """

    short = model.split("/")[-1]
    while re.search(r"-(q|onnx)$", short, flags=re.IGNORECASE):
        short = re.sub(r"-(q|onnx)$", "", short, flags=re.IGNORECASE)
    key = re.sub(r"[^a-z0-9]", "", short.lower())

    return bool(key) and key in re.sub(r"[^a-z0-9]", "", folder.name.lower())


# FUNCTION 5
def _model_folders():
    """Download folders in fastembed's folder (models--org--name, or older fast-name), never blobs or locks."""

    root = _fastembed_root()
    if not root.is_dir():
        return []

    return [d for d in root.iterdir() if d.is_dir() and (d.name.startswith("models--") or d.name.startswith("fast-"))]


# FUNCTION 6
def _model_files(folder):
    """
    The real files a model holds, each once. Hugging Face downloads link a
    model's snapshot to blob files, kept inside the model's folder or in a
    blobs store shared by all models.
    """

    files = set()
    for root, _dirs, names in os.walk(folder):
        for name in names:
            try:
                files.add(Path(root, name).resolve(strict=True))
            except OSError:
                pass                                                   # a broken link

    return files


# FUNCTION 7
def _inode(f):
    """A file's identity on disk: two names for the same file (a hard link) share it."""

    try:
        st = f.stat()
        return (st.st_dev, st.st_ino)
    except OSError:
        return None


# FUNCTION 8
def _files_size(files):
    """Bytes in a set of files, counting a file with several names (hard links) once."""

    total, seen = 0, set()
    for f in files:
        key = _inode(f)
        if key is None or key in seen:
            continue
        seen.add(key)
        total += f.stat().st_size

    return total


# FUNCTION 9
def _orphan_blobs():
    """Files in the shared blobs store that no model uses, such as an unfinished download."""

    store = _fastembed_root() / "blobs"
    if not store.is_dir():
        return set()
    used = set()
    for d in _model_folders():
        used |= {_inode(f) for f in _model_files(d)}                  # by identity: hard links count as use

    return {f.resolve() for f in store.rglob("*") if f.is_file() and _inode(f) not in used}


# FUNCTION 10
def _delete_models(folders):
    """
    Deletes model folders and the files they link to, keeping any file that a
    remaining model still uses. Only files inside fastembed's folder or the
    models' own folders are deleted.

    Returns:
        Bytes freed.
    """

    folders = list(folders)
    going = set()
    for d in folders:
        going |= _model_files(d)
    keep = set()
    for d in _model_folders():
        if d not in folders:
            keep |= _model_files(d)
    keep_ids = {_inode(f) for f in keep}
    going_ids = {_inode(f) for f in going} - keep_ids
    store = _fastembed_root() / "blobs"
    if store.is_dir():                                                  # blobs a model holds by hard link, not by link
        going |= {f.resolve() for f in store.rglob("*") if f.is_file() and _inode(f) in going_ids}
    allowed = [_fastembed_root().resolve()] + [d.parent.resolve() for d in folders]
    doomed = {f for f in going if f not in keep and _inode(f) not in keep_ids and any(f.is_relative_to(a) for a in allowed)}
    freed = _files_size(doomed)
    for f in doomed:
        f.unlink(missing_ok=True)
    for d in folders:
        shutil.rmtree(d, ignore_errors=True)

    return freed


# FUNCTION 11
def _other_model_dirs():
    """
    Models in fastembed's folder that DocuRAG isn't using now: ones a comparison
    downloaded, or an earlier embedding model or reranker. The embedding model
    and reranker in use are never included, nor the shared "blobs" store.

    Returns:
        A list of folder Paths.
    """

    in_use = [rag.EMBEDDING_MODEL] + ([rag.RERANKER] if rag.RERANKER else [])

    return [d for d in _model_folders() if not any(_matches(d, m) for m in in_use)]


# FUNCTION 12
def _embedding_dirs():
    """
    This model's downloaded files: DocuRAG's model folder (rag.MODELS_PATH) and,
    for the torch backend, the Hugging Face cache.
    Only folders for DocuRAG's embedding model; other models are left alone.

    Returns:
        A list of folder Paths that exist.
    """

    roots = [_fastembed_root()]
    hf = os.getenv("HF_HUB_CACHE") or (Path(os.getenv("HF_HOME", Path.home() / ".cache" / "huggingface")) / "hub")
    roots.append(Path(hf))
    found = []
    for root in roots:
        if root.is_dir():
            found += [d for d in root.iterdir() if d.is_dir() and _matches(d, rag.EMBEDDING_MODEL)]

    return found


# FUNCTION 13
def _eval_runs():
    """Numbered evaluation, sweep, and comparison reports (the three latest ones are kept)."""

    if not EVAL_RESULTS.is_dir():
        return []

    return [p for p in EVAL_RESULTS.iterdir()
            if p.is_file() and p.name not in KEEP_REPORTS and re.search(r"-\d{3}\.(md|json)$", p.name)]


# FUNCTION 14
def _sweep_leftovers():
    """Temporary sweep indexes a crash left behind (a normal sweep deletes its own)."""

    tmp = Path(tempfile.gettempdir())
    return [p for pattern in ("docurag-sweep-*", "docurag-compare-*") for p in tmp.glob(pattern) if p.is_dir()]


########################################################################
# ___ SECTION 2: LISTING AND CLEARING ___
# FUNCTION 15
def list_cache():
    """
    Every cache DocuRAG keeps, with its size and what clearing it means.

    Returns:
        A list of dicts (key, label, detail, bytes, count, note).
    """

    model_dirs, runs, leftovers, others = _embedding_dirs(), _eval_runs(), _sweep_leftovers(), _other_model_dirs()
    in_use = set()
    for d in model_dirs:
        in_use |= _model_files(d)
    other_files = set()
    for d in others:
        other_files |= _model_files(d)
    other_files -= in_use                                              # files shared with the model in use stay
    orphans = _orphan_blobs()
    other_names = [_short(d) for d in others] + (["unfinished downloads"] if orphans else [])
    loaded = len(rag._EMBEDDING_CACHE) + len(rag._RERANKERS) + (1 if rag._OCR_ENGINE is not None else 0)

    return [
        {"key": "embedding_model", "label": "Downloaded embedding model",
         "detail": ", ".join(_short(d) for d in model_dirs) or "not downloaded",
         "bytes": _files_size(in_use), "count": len(model_dirs),
         "note": "Downloaded again on next use, which needs an internet connection."},
        {"key": "other_models", "label": "Other downloaded models",
         "detail": ", ".join(other_names) or "none",
         "bytes": _files_size(other_files | orphans), "count": len(others) + (1 if orphans else 0),
         "note": "Models not in use now, from a comparison or an earlier setting. Downloaded again if you switch to one."},
        {"key": "memory", "label": "Models loaded in memory",
         "detail": "embedding model, reranker, and OCR engine", "bytes": None, "count": loaded,
         "note": "Frees memory now; they load again on next use, which takes a few seconds."},
        {"key": "eval_runs", "label": "Old evaluation runs",
         "detail": f"{_short(EVAL_RESULTS.resolve())} (the latest evaluation, sweep, and comparison reports are kept)",
         "bytes": sum(_size(p) for p in runs), "count": len(runs),
         "note": "Numbered reports from earlier runs."},
        {"key": "sweep_leftovers", "label": "Leftover sweep and comparison folders",
         "detail": "temporary indexes from a sweep or comparison that didn't finish",
         "bytes": sum(_size(p) for p in leftovers), "count": len(leftovers),
         "note": "Safe to delete."},
    ]


# FUNCTION 16
def clear_cache(keys):
    """
    Clears the named caches.

    Args:
        keys: Any of embedding_model, other_models, memory, eval_runs, sweep_leftovers.

    Returns:
        A dict of key -> bytes freed (None for memory).

    Raises:
        ValueError: For an unknown key.
    """

    known = {"embedding_model", "other_models", "memory", "eval_runs", "sweep_leftovers"}
    unknown = set(keys) - known
    if unknown:
        raise ValueError(f"Unknown cache: {', '.join(sorted(unknown))}")

    freed = {}
    if "embedding_model" in keys:
        freed["embedding_model"] = _delete_models(_embedding_dirs())
    if "other_models" in keys:
        orphans = _orphan_blobs()
        freed["other_models"] = _delete_models(_other_model_dirs()) + _files_size(orphans)
        for f in orphans:
            f.unlink(missing_ok=True)
    if "memory" in keys:
        rag._EMBEDDING_CACHE.clear()
        rag._RERANKERS.clear()
        rag._KEYWORD_INDEX.update(key=None, index=None)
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

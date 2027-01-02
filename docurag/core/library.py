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
Document library and index explorer: what's in the PDF folder and the Chroma
collection, uploading and removing PDFs, collections (named sets of documents
to ask within), browsing chunks, and testing retrieval.

P.S. File contains 4 sections and 19 functions.
"""


import datetime
import json
from collections import Counter
from pathlib import Path

import chromadb

from . import pipeline as rag

MAX_UPLOAD_BYTES = 100 * 1024 * 1024 # per file
MAX_COLLECTION_NAME = 60 # characters


########################################################################
# ___ SECTION 1: HELPERS ___
# FUNCTION 1
def _collection():
    """
    Opens the Chroma collection directly (no embedding model needed).

    Returns:
        The collection, or None if the index doesn't exist yet.
    """

    if not rag.CHROMA_PATH.exists():
        return None
    client = chromadb.PersistentClient(path=str(rag.CHROMA_PATH))
    try:
        return client.get_collection(rag.COLLECTION_NAME)
    except Exception:
        return None


# FUNCTION 2
def safe_document_name(filename):
    """
    Turns an uploaded file's name into a safe name inside the documents folder.

    Args:
        filename: The name the browser sent (may include a path).

    Returns:
        The bare file name if it's a usable PDF or image name, else None.
    """

    name = Path(filename or "").name.strip()
    if not name or name.startswith(".") or not name.lower().endswith(rag.DOC_EXTENSIONS):
        return None

    return name


# FUNCTION 3
def chunk_counts(with_ocr=False):
    """
    Counts chunks per source document in the index.

    Args:
        with_ocr: Also return which documents have chunks read with OCR.

    Returns:
        A dict of file name -> chunk count (empty if there's no index), or with
        with_ocr a tuple (counts, set of file names with OCR'd chunks).
    """

    col = _collection()
    metas = (col.get(include=["metadatas"]).get("metadatas") or []) if col is not None else []
    counts = dict(Counter(str((m or {}).get("source", "unknown")) for m in metas))
    if not with_ocr:
        return counts

    return counts, {str((m or {}).get("source")) for m in metas if (m or {}).get("ocr")}


########################################################################
# ___ SECTION 2: DOCUMENTS ___
# FUNCTION 4
def list_documents(with_dates=False):
    """
    Every document known to the folder, the manifest, or the index, with its
    status: "indexed", "changed" (edited since indexing), "not_indexed",
    "locked" (a PDF that needs its password), or "missing" (the file is gone
    but its chunks are still searchable). No file dates are returned.

    Args:
        with_dates: Also return added_at, indexed_at (from the manifest) and
            modified_at (the file's), as UTC ISO strings. Off by default.

    Returns:
        A list of dicts (name, status, chunks, size, kind, ocr,
        password_protected, and the dates when asked), sorted by name.
    """

    rag.ensure_paths()
    manifest = rag.load_manifest()
    counts, ocr_sources = chunk_counts(with_ocr=True)
    files = {p.name: p for p in rag.document_files()}

    out = []
    for name in sorted(set(files) | set(manifest) | set(counts), key=str.lower):
        path = files.get(name)
        chunks = counts.get(name, 0)
        entry = manifest.get(name)
        if path is None:
            status = "missing"
        elif not entry or chunks == 0:
            status = "locked" if not rag.is_image(path) and _locked(path) else "not_indexed"
        elif entry.get("sha256") != rag.sha256_file(path):
            status = "changed"
        else:
            status = "indexed"
        out.append({
            "name": name,
            "status": status,
            "chunks": chunks,
            "size": path.stat().st_size if path else None,
            "kind": _kind(name),
            "ocr": name in ocr_sources,
            "password_protected": bool((entry or {}).get("password_protected")) or status == "locked",
        })
        if with_dates:
            mtime = path.stat().st_mtime if path else None
            out[-1].update(
                added_at=(entry or {}).get("added_at"),
                indexed_at=(entry or {}).get("indexed_at") if chunks else None,
                modified_at=datetime.datetime.fromtimestamp(mtime, datetime.timezone.utc).isoformat(timespec="seconds") if mtime else None,
            )

    return out


# FUNCTION 5
def _locked(path):
    """Whether a PDF needs a password to open (unreadable files count as not locked)."""

    try:
        return rag.pdf_lock_state(path) == "locked"
    except Exception:
        return False


# FUNCTION 6
def save_document(name, data):
    """
    Writes an uploaded PDF or image into the documents folder (replacing a file
    of the same name), after checking the bytes really are that type.

    Args:
        name: A name from safe_document_name.
        data: The file's bytes.

    Returns:
        None if saved, else the reason it was rejected.
    """

    if len(data) > MAX_UPLOAD_BYTES:
        return f"Larger than {MAX_UPLOAD_BYTES // (1024 * 1024)} MB"
    if not _looks_like(name, data):
        return "Not a valid " + {"pdf": "PDF", "text": "text file", "web": "web page", "word": "Word file (.docx)"}.get(_kind(name), "image of that type")
    rag.ensure_paths()
    (rag.PDF_PATH / name).write_bytes(data)

    return None


# FUNCTION 7
def _kind(name):
    """A document's kind, for the Documents page: pdf, image, text, web, or word."""

    ext = Path(name).suffix.lower()
    if rag.is_image(name):
        return "image"

    return "text" if ext in rag.TEXT_EXTENSIONS else "web" if ext in rag.HTML_EXTENSIONS else "word" if ext in rag.WORD_EXTENSIONS else "pdf"


# FUNCTION 8
def _looks_like(name, data):
    """Whether a file's first bytes match its extension (a renamed file doesn't pass)."""

    ext = Path(name).suffix.lower()
    if ext == ".pdf":
        return data.startswith(b"%PDF-")
    if ext in rag.WORD_EXTENSIONS:                           # a Word file: a ZIP holding word/document.xml
        if not data.startswith(b"PK\x03\x04"):
            return False
        import io
        import zipfile
        try:
            with zipfile.ZipFile(io.BytesIO(data)) as z:
                return "word/document.xml" in z.namelist()
        except zipfile.BadZipFile:
            return False
    if ext in rag.HTML_EXTENSIONS:                           # a web page: text with markup
        head = data[:4096].lstrip(b"\xef\xbb\xbf \t\r\n")
        return b"\x00" not in data[:8192] and head.startswith(b"<")
    if ext in rag.TEXT_EXTENSIONS:                           # text: no binary bytes (UTF-16 has its mark)
        return data.startswith((b"\xff\xfe", b"\xfe\xff")) or b"\x00" not in data[:8192]
    if ext == ".png":
        return data.startswith(b"\x89PNG\r\n\x1a\n")
    if ext in (".jpg", ".jpeg"):
        return data.startswith(b"\xff\xd8\xff")
    if ext in (".tif", ".tiff"):
        return data[:4] in (b"II*\x00", b"MM\x00*")
    if ext == ".webp":
        return data[:4] == b"RIFF" and data[8:12] == b"WEBP"
    if ext == ".bmp":
        return data.startswith(b"BM")

    return False


# FUNCTION 9
def delete_document(name):
    """
    Removes a PDF everywhere: its chunks, its manifest entry, and the file.

    Args:
        name: The PDF's file name.

    Returns:
        A dict with chunks_removed and file_deleted.
    """

    removed = rag.remove_chunks(name)
    manifest = rag.load_manifest()
    if manifest.pop(name, None) is not None:
        rag.save_manifest(manifest)
    path = rag.PDF_PATH / name
    existed = path.is_file()
    if existed:
        path.unlink()
    forget_document(name)                                    # and out of every collection

    return {"chunks_removed": removed, "file_deleted": existed}


########################################################################
# ___ SECTION 3: EXPLORER ___
# FUNCTION 10
def overview():
    """
    A summary of the Chroma collection for the Database page.

    Returns:
        Collection name, chunk count, chunks per source, embedding dimension,
        and the distance metric used for similarity.
    """

    col = _collection()
    out = {"collection": rag.COLLECTION_NAME, "chunks": 0, "sources": [],
           "dimension": None, "distance": "l2",
           "embedding_model": rag.EMBEDDING_MODEL, "embedding_backend": rag.EMBEDDING_BACKEND}
    if col is None:
        return out

    out["chunks"] = col.count()
    out["sources"] = [{"name": k, "chunks": v} for k, v in sorted(chunk_counts().items(), key=lambda kv: kv[0].lower())]
    sample = col.get(limit=1, include=["embeddings"]).get("embeddings")
    if sample is not None and len(sample) > 0:
        out["dimension"] = len(sample[0])
    space = (col.metadata or {}).get("hnsw:space")
    if space:
        out["distance"] = space

    return out


# FUNCTION 11
def browse_chunks(source=None, contains=None, offset=0, limit=20):
    """
    Lists stored chunks in reading order (by source, then page), optionally
    filtered by source PDF and by text (case-insensitive).

    Args:
        source: Only chunks from this PDF (None for all).
        contains: Only chunks whose text contains this (None for all).
        offset: How many matching chunks to skip.
        limit: How many to return.

    Returns:
        A dict with total (matches before paging) and the page of chunks.
    """

    col = _collection()
    if col is None:
        return {"total": 0, "chunks": []}

    data = col.get(where={"source": source} if source else None, include=["documents", "metadatas"])
    rows = list(zip(data.get("ids") or [], data.get("documents") or [], data.get("metadatas") or []))
    if contains:
        needle = contains.lower()
        rows = [r for r in rows if needle in (r[1] or "").lower()]

    def order(r):
        meta = r[2] or {}
        page = meta.get("page")
        return (str(meta.get("source", "")).lower(), page if isinstance(page, int) else 10**9, r[0])

    rows.sort(key=order)
    chunks = [
        {"id": cid, "source": str((meta or {}).get("source", "unknown")),
         "page": rag.display_page(meta or {}), "location": rag.display_location(meta or {}), "text": text or "", "chars": len(text or "")}
        for cid, text, meta in rows[offset:offset + limit]
    ]

    return {"total": len(rows), "chunks": chunks}


# FUNCTION 12
def search_chunks(query, k=5):
    """
    Runs the same similarity search single-pass chat uses, but returns the
    distance scores too (lower = closer), to see why a passage was picked.

    Args:
        query: The search text.
        k: No. of chunks to return.

    Returns:
        A list of ranked chunks with source, page, text, and distance.
    """

    db = rag.get_vectordb(rag.build_embeddings())
    results = db.similarity_search_with_score(query, k=k)

    return [
        {"rank": i + 1, "source": str(d.metadata.get("source", "unknown")),
         "page": rag.display_page(d.metadata), "location": rag.display_location(d.metadata), "text": (d.page_content or "").strip(),
         "distance": round(float(score), 4)}
        for i, (d, score) in enumerate(results)
    ]


########################################################################
# ___ SECTION 4: COLLECTIONS ___
# A collection is a named set of documents to ask within, saved beside the
# library (not in the browser), so every chat and the API see the same ones.

# FUNCTION 13
def collections_path():
    """Where collections are saved: next to the documents, never committed."""

    return rag.PDF_PATH / "collections.json"


# FUNCTION 14
def load_collections():
    """
    Every collection, as {name: [document names]}. Documents that no longer
    exist are left out, so a deleted file can't quietly narrow a search.

    Returns:
        A dict of collection name -> the document names still in the library.
    """

    try:
        saved = json.loads(collections_path().read_text())
    except Exception:
        return {}                                            # missing or unreadable: no collections
    if not isinstance(saved, dict):
        return {}
    known = set(rag.load_manifest())
    out = {}
    for name, documents in saved.items():
        if isinstance(name, str) and isinstance(documents, list):
            out[name[:MAX_COLLECTION_NAME]] = sorted(
                {d for d in documents if isinstance(d, str) and d in known}, key=str.lower)

    return out


# FUNCTION 15
def save_collections(collections):
    """Writes the collections file (creating the folder if needed)."""

    rag.ensure_paths()
    collections_path().write_text(json.dumps(collections, indent=2, sort_keys=True))


# FUNCTION 16
def list_collections():
    """
    Collections for the API: each with its documents and how many of them are indexed.

    Returns:
        A list of {"name", "documents", "indexed"}, by name.
    """

    counts = chunk_counts()
    return [{"name": name, "documents": documents,
             "indexed": sum(1 for d in documents if counts.get(d))}
            for name, documents in sorted(load_collections().items(), key=lambda kv: kv[0].lower())]


# FUNCTION 17
def save_collection(name, documents, rename_to=None):
    """
    Creates or replaces one collection.

    Args:
        name: The collection's name.
        documents: The document names it holds (unknown ones are dropped).
        rename_to: A new name for it, or None to keep the current one.

    Returns:
        The saved collection, as list_collections returns it.

    Raises:
        ValueError: An empty name, or a new name that is already taken.
    """

    name = (name or "").strip()[:MAX_COLLECTION_NAME]
    # An empty rename is refused, not quietly ignored: the person cleared the box.
    new_name = name if rename_to is None else rename_to.strip()[:MAX_COLLECTION_NAME]
    if not name or not new_name:
        raise ValueError("A collection needs a name.")
    collections = load_collections()
    if new_name != name and new_name in collections:
        raise ValueError(f"There is already a collection called {new_name}.")
    known = set(rag.load_manifest())
    collections.pop(name, None)
    collections[new_name] = sorted({d for d in documents or [] if d in known}, key=str.lower)
    save_collections(collections)

    return {"name": new_name, "documents": collections[new_name],
            "indexed": sum(1 for d in collections[new_name] if chunk_counts().get(d))}


# FUNCTION 18
def delete_collection(name):
    """Removes one collection. The documents themselves are untouched."""

    collections = load_collections()
    existed = collections.pop(name, None) is not None
    if existed:
        save_collections(collections)

    return {"deleted": existed}


# FUNCTION 19
def forget_document(name):
    """Takes a deleted document out of every collection it was in."""

    collections = load_collections()
    changed = {c: [d for d in documents if d != name] for c, documents in collections.items()}
    if changed != collections:
        save_collections(changed)

    return changed

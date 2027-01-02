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
Console ingestion + retrieval Q&A with citations for a document-based RAG pipeline.

- Loads/updates a persistent Chroma vector index from local PDFs (optionally downloading
    public PDFs), chunking with overlap and using a SHA-256 manifest to skip unchanged files.
- Retrieves top-k relevant chunks for a query.
- Prompts the selected LLM to answer using ONLY the provided context, citing inline as [n].
- Prints a retrieval preview and the final cited answer along with the document references used.

P.S. File contains 5 sections, 3 classes, 75 functions, and one main.
"""


import contextlib
import contextvars
import datetime
import hashlib
import json
import os
import math
import re
import shutil
import sys
import tempfile
from collections import Counter
import time
import urllib.request
from pathlib import Path
from typing import Dict, List

import chromadb
from dotenv import load_dotenv
from langchain_anthropic import ChatAnthropic
from langchain_chroma import Chroma
from langchain_community.document_loaders import PyPDFLoader
from langchain_core.documents import Document
from langchain_core.embeddings import Embeddings
from langchain_core.messages import AIMessage, HumanMessage, SystemMessage
from langchain_core.prompts import ChatPromptTemplate, MessagesPlaceholder
from langchain_ollama import ChatOllama
from langchain_text_splitters import RecursiveCharacterTextSplitter

from . import network

########################################################################
load_dotenv() # loads the .env file

# Configs 
PDF_PATH = Path("./pdf_db")
PDF_PATH.mkdir(parents=True, exist_ok=True)
CHROMA_PATH = Path("./chroma_db")
COLLECTION_NAME = "multi_domain_pdfs"
MANIFEST_PATH = PDF_PATH / "manifest.json"

# Chunking: set in .env; when these change, the index rebuilds itself on the next ingest
CHUNK_SIZE = int(os.environ.get("CHUNK_SIZE", 500))         # characters per chunk
CHUNK_OVERLAP = int(os.environ.get("CHUNK_OVERLAP", 50))    # characters shared by neighboring chunks
CHUNK_STRATEGY = os.environ.get("CHUNK_STRATEGY", "sentences") # "sentences": rejoin lines, split at sentence ends
                                                               # (default: best in the evaluation sweep);
                                                               # "lines": split at the PDF's line breaks (the original)
CHUNK_HEADERS = os.environ.get("CHUNK_HEADERS", "0") == "1" # start each chunk with its document and page
LEGACY_CHUNKING = {"strategy": "lines", "size": 500, "overlap": 50, "headers": False,
                   "embedding": "onnx:sentence-transformers/all-MiniLM-L6-v2"} # indexes built before settings were saved
CHUNKING_FILE = "docurag_chunking.json"                    # saved next to the index
GENERAL_LABEL = "[General knowledge, not from the user's documents]" # marks Freeform answers in history

# DocuRAG's instructions for an answer. Settings > Answers can add the user's own
# to these, or (Sourced single-pass only) replace SOURCED_INSTRUCTIONS with them.
SOURCED_INSTRUCTIONS = (
        "Answer the user's question using ONLY the provided context. "
        "If the context is insufficient, say you don't know, and add no citations then. "
        "If the message is small talk (a greeting, thanks) or a question about this "
        "conversation or about you, reply briefly and naturally from the conversation "
        "itself, without citations, instead of using the context. "
        "Each context item is numbered (1, 2, 3, ...). When a claim comes from a "
        "context item, cite it inline with that item's number in square brackets, "
        "e.g. [1] or [2]. Use the actual number, never the literal letter n. "
        "Do not include the source filename or page in your answer text; just the "
        "bracketed number, and never copy the '(source=... page=...)' labels. "
        "Do not cite sources you don't/didn't use. "
        "Speak of the passages as the user's documents, never as \"the context\" or \"the provided "
        "context\", and don't describe your search (no \"Now I have the relevant context\"). "
        "Earlier turns of the conversation may come first so you can follow up on "
        "them; still answer only from the numbered context below. An earlier answer "
        "that starts with [General knowledge, not from the user's documents] did not "
        "come from the documents: never cite it or present it as a document fact."
)
FREEFORM_INSTRUCTIONS = (
    "You are DocuRAG in Freeform mode: answer from your own general knowledge. The "
    "user's documents are not searched or used in this mode, so never claim an answer "
    "comes from them, and don't use [n] citations. Be accurate and concise, and say "
    "when you're unsure. Earlier turns may come first; answers there that don't start "
    f"with {GENERAL_LABEL} came from the user's documents."
)
MAX_INSTRUCTIONS = 4000 # characters of the user's own instructions

# Documents: PDFs, images read with OCR, and plain text and Markdown files
IMAGE_EXTENSIONS = (".png", ".jpg", ".jpeg", ".tif", ".tiff", ".webp", ".bmp")
TEXT_EXTENSIONS = (".txt", ".md", ".markdown")
HTML_EXTENSIONS = (".html", ".htm")
WORD_EXTENSIONS = (".docx",)
DOC_EXTENSIONS = (".pdf",) + IMAGE_EXTENSIONS + TEXT_EXTENSIONS + HTML_EXTENSIONS + WORD_EXTENSIONS
HEADING = re.compile(r"^(#{1,6})[ \t]+(.+?)[ \t#]*$", re.M)   # a Markdown heading line
FENCE = re.compile(r"^(```|~~~)", re.M)                        # a Markdown code fence
OCR_MODE = os.environ.get("OCR", "auto").lower()            # auto: OCR images and PDF pages without text; off: never
OCR_MIN_CHARS = int(os.environ.get("OCR_MIN_CHARS", 40))    # a PDF page with less text than this gets OCR
OCR_DPI = 200                                               # rendering resolution for OCR
_OCR_ENGINE = None                                          # loaded on first use

HISTORY_TURNS = 6 # earlier question/answer pairs sent to the model, at most
HISTORY_CHARS = 1500 # longer earlier answers are trimmed to this

EMBEDDING_BACKEND = os.environ.get("EMBEDDING_BACKEND", "onnx")
    # "onnx" (fastembed, default, no PyTorch needed) or
    # "torch" (sentence-transformers, needs `uv sync --group torch`)
EMBEDDING_MODEL = os.environ.get(
    "EMBEDDING_MODEL",
    "sentence-transformers/all-MiniLM-L6-v2"
) # for both backends
_EMBEDDING_CACHE = {} # (backend, model) -> embedding object
# Downloaded embedding and reranker models. Not the system temp folder, which
# macOS clears of files unused for about three days. FASTEMBED_CACHE_PATH overrides it.
MODELS_PATH = Path(os.environ.get("FASTEMBED_CACHE_PATH") or Path.home() / ".cache" / "docurag" / "models")
OLD_MODELS_PATH = Path(tempfile.gettempdir()) / "fastembed_cache" # where fastembed kept them before
DEFAULT_EMBEDDING = "onnx:sentence-transformers/all-MiniLM-L6-v2" # what indexes built before this was saved used

# Query and document prefixes that some embedding models were trained with.
# fastembed documents them but doesn't add them, so DocuRAG does; only the text
# being embedded gets them, never the stored passages.
EMBEDDING_PREFIXES = {
    "embeddinggemma": ("task: search result | query: ", "title: none | text: "),
    "qwen3-embedding": ("Instruct: Given a question, retrieve passages from documents that answer it\nQuery:", ""),
    "nomic-embed-text": ("search_query: ", "search_document: "),
    "multilingual-e5": ("query: ", "passage: "),
}

# Retrieval: set in .env. "hybrid" (the default) searches by meaning and by
# keywords (BM25) and merges both with reciprocal rank fusion; "dense" searches
# by meaning only. Hybrid ranked answers higher in the comparison (MRR 0.682 -> 0.772).
RETRIEVAL = os.environ.get("RETRIEVAL", "hybrid").lower()
RERANKER = os.environ.get("RERANKER", "").strip()             # a fastembed cross-encoder, e.g. jinaai/jina-reranker-v1-tiny-en; empty = off
RETRIEVAL_CANDIDATES = int(os.environ.get("RETRIEVAL_CANDIDATES", 20)) # passages gathered before merging or reranking
_KEYWORD_INDEX = {"key": None, "index": None}               # rebuilt when the stored chunks change
_RERANKERS = {}                                             # model name -> loaded cross-encoder
_PROGRESS = contextvars.ContextVar("docurag_progress", default=None)   # listener for report()
_STREAM_TEXT = contextvars.ContextVar("docurag_stream_text", default=False) # send the answer as it's written
_SOURCES = contextvars.ContextVar("docurag_sources", default=None) # ask within these documents only

ROUTE_SCHEMA = { # the planner's forced reply shape (see plan_message)
    "title": "route_message",
    "description": "Decide whether the user's message needs a search of their documents.",
    "type": "object",
    "properties": {
        "route": {"type": "string", "enum": ["chat", "search"],
                  "description": "chat: small talk or about the assistant; search: needs the documents"},
        "query": {"type": "string",
                  "description": "standalone search query when route is search, else empty"},
    },
    "required": ["route", "query"],
}

REWRITE_SCHEMA = { # the follow-up rewrite's forced reply shape (see condense_question)
    "title": "search_query",
    "description": "A standalone search query for the user's latest message.",
    "type": "object",
    "properties": {
        "query": {"type": "string", "description": "a short search query, not an answer"},
    },
    "required": ["query"],
}
ANSWER_OPENINGS = re.compile( # how answers start; a search query never does
    r"^\W*(based on|according to|here (is|are)|sure\b|certainly|yes\b|no\b|i (can|cannot|can't|don't)|the (documents?|context))",
    re.IGNORECASE)

PUBLIC_PDF_URLS = [
    # "https://example.org/some_guide.pdf"
]

USE_OLLAMA = os.environ.get("USE_OLLAMA", "0") == "1"
ANTHROPIC_MODEL = os.environ.get("ANTHROPIC_MODEL", "claude-sonnet-5")
OLLAMA_MODEL = os.environ.get("OLLAMA_MODEL", "qwen3.5:9b") # cites far more reliably than llama3.2 in the evaluation
# Thinking models (e.g. Qwen3.5) write a long hidden reasoning before each answer:
# in a test, 1,364 tokens in 46 s versus 45 tokens in 1.9 s with thinking off.
# Off by default; "on" lets them think (the reasoning is kept out of the answer).
OLLAMA_THINK = os.environ.get("OLLAMA_THINK", "off").strip().lower() in ("1", "on", "true", "yes")
_OLLAMA_THINKERS = {}                                        # model -> whether Ollama reports it can think

PROVIDER_DEFAULT_MODEL = {  # per-provider fallback model when user gives none
    "anthropic": ANTHROPIC_MODEL,
    "ollama": OLLAMA_MODEL,
    "openai": "gpt-4o-mini",
    "openai_compatible": "gpt-3.5-turbo",
    "google": "gemini-1.5-flash",
    "mistral": "mistral-small-latest",
    "groq": "llama-3.1-8b-instant",
}
########################################################################


########################################################################
# ___ SECTION 1: MANIFEST & FILESYSTEM ___
# FUNCTION 1
def sha256_file(path, chunk_size: int = 1024 * 1024):
    """
    Computes the SHA-256 hex digest of a file, read in fixed-size blocks.

    Args:
        path: Path to the file to hash.
        chunk_size: No. of bytes read per iteration (default: 1 MiB)
    
    Returns:
        The file's SHA-256 digest as a hex string.
    """
    h = hashlib.sha256()
    with path.open("rb") as f:
        while True:
            b = f.read(chunk_size)
            if not b:
                break
            h.update(b)
    
    return h.hexdigest()


# FUNCTION 2
def load_manifest() -> Dict[str, dict]:
    """
    Loads the ingestion manifest mapping filename -> {sha256}.

    Returns:
        The manifest dictionary, or an empty dictionary if no manifest file exists yet.
    """

    if MANIFEST_PATH.exists():
        return json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    
    return {}


# FUNCTION 3
def save_manifest(manifest: Dict[str, dict]):
    """
    Writes the ingestion manifest to disk as indented JSON.

    Args:
        manifest: The filename -> {sha256} mapping to persist.
    """

    PDF_PATH.mkdir(parents=True, exist_ok=True)
    MANIFEST_PATH.write_text(json.dumps(manifest, indent=2), encoding="utf-8")


# FUNCTION 4
def ensure_paths():
    """Creates the PDF and Chroma directories if they don't already exist."""

    PDF_PATH.mkdir(parents=True, exist_ok=True)
    CHROMA_PATH.mkdir(parents=True, exist_ok=True)


# ___ SECTION 2: PDF INGESTION & INDEXING ___
# FUNCTION 5
def embedding_prefixes(model):
    """
    The query and document prefixes an embedding model was trained with.

    Args:
        model: The embedding model's name.

    Returns:
        (query prefix, document prefix); empty strings for models that use none.
    """

    name = (model or "").lower()
    for key, prefixes in EMBEDDING_PREFIXES.items():
        if key in name:
            return prefixes

    return ("", "")


# CLASS 1
class PrefixedEmbeddings(Embeddings):
    """Adds a model's query and document prefixes before embedding; stored text is unchanged."""

    def __init__(self, inner, query_prefix, doc_prefix):
        self.inner, self.query_prefix, self.doc_prefix = inner, query_prefix, doc_prefix

    def embed_documents(self, texts):
        return self.inner.embed_documents([self.doc_prefix + t for t in texts])

    def embed_query(self, text):
        return self.inner.embed_query(self.query_prefix + text)


# FUNCTION 6
def load_offline_first(load):
    """
    Loads a model from disk without contacting the internet, and downloads it
    only if it isn't there yet. Without this, fastembed asks Hugging Face about
    the model every time it loads, even when the files are already downloaded.

    Args:
        load: Called with offline=True, then (only if that fails) offline=False.

    Returns:
        The loaded model.
    """

    saved = os.environ.get("HF_HUB_OFFLINE")
    os.environ["HF_HUB_OFFLINE"] = "1"                      # fastembed reads this on each load
    _sync_hf_offline()
    try:
        return load(True)
    except Exception:
        pass                                                # not downloaded yet (or unreadable)
    finally:
        if saved is None and network.internet_allowed():
            os.environ.pop("HF_HUB_OFFLINE", None)
        elif saved is not None:
            os.environ["HF_HUB_OFFLINE"] = saved
        # huggingface_hub reads the variable once, when first imported, which may
        # have just happened inside the offline attempt: without this, its own
        # switch stays on and the download below is refused without connecting.
        _sync_hf_offline()
    if not network.internet_allowed():
        raise RuntimeError("This model isn't downloaded yet, and internet access is off. "
                           "Turn it on in Settings > Privacy to download it, or choose a model you have.")
    with network.purpose("Downloading a model from Hugging Face"):
        return load(False)


# FUNCTION 7
def _sync_hf_offline():
    """Sets huggingface_hub's own offline switch from HF_HUB_OFFLINE, if the library is loaded."""

    constants = sys.modules.get("huggingface_hub.constants")
    if constants is not None:
        on = os.environ.get("HF_HUB_OFFLINE", "").strip().upper() in ("1", "TRUE", "YES", "ON")
        constants.HF_HUB_OFFLINE = on or not network.internet_allowed()


# FUNCTION 8
def models_dir():
    """
    The folder downloaded embedding and reranker models live in (created if needed).
    Models an earlier version left in the system temp folder are moved here the first
    time, so nothing is downloaded again.

    Returns:
        The folder's Path.
    """

    MODELS_PATH.mkdir(parents=True, exist_ok=True)
    if os.environ.get("FASTEMBED_CACHE_PATH") or not OLD_MODELS_PATH.is_dir():
        return MODELS_PATH                                   # the user chose a folder, or nothing to move
    for old in OLD_MODELS_PATH.iterdir():
        if old.name == "tmp" or (MODELS_PATH / old.name).exists():
            continue                                         # unfinished downloads; or already moved
        try:
            shutil.move(str(old), str(MODELS_PATH / old.name)) # keeps the links inside model folders
        except OSError:
            pass                                             # left where it is: it will be downloaded again

    return MODELS_PATH


# FUNCTION 9
def make_model_files_real(root=None):
    """
    Turns a model's linked files into real ones where ONNX needs it. Models whose
    weights sit in a separate file (model.onnx + model.onnx_data, like EmbeddingGemma)
    can't load from the download cache's links: the two links point into different
    folders of a shared blobs store, and onnxruntime refuses weights outside the
    model file's folder. Each such link becomes a hard link in the model's own
    folder (no extra disk space; a copy only if hard links aren't possible).

    Args:
        root: The models folder (default: models_dir()).

    Returns:
        How many links were replaced.
    """

    root = Path(root or models_dir())
    replaced = 0
    for data in [*root.rglob("*.onnx_data"), *root.rglob("*.onnx.data")]:
        if not data.is_symlink():
            continue
        for p in data.parent.iterdir():
            if not p.is_symlink() or not (p.suffix == ".onnx" or p.name.endswith((".onnx_data", ".onnx.data"))):
                continue
            real = p.resolve(strict=True)
            tmp = p.with_name(p.name + ".docurag-tmp")
            tmp.unlink(missing_ok=True)
            try:
                os.link(real, tmp)
            except OSError:
                shutil.copy2(real, tmp)
            os.replace(tmp, p)
            replaced += 1

    return replaced


# FUNCTION 10
def with_real_model_files(load):
    """Loads a model; if onnxruntime refuses its separate weights file, fixes the links once and tries again."""

    try:
        return load()
    except Exception as e:
        if "External data path" not in str(e) or not make_model_files_real():
            raise
        return load()


# FUNCTION 11
def build_embeddings(backend=None, model=None):
    """
    Builds and caches an embedding function for the requested backend.
    Both backends load the same mode - 'torch' runs it through sentence-transformers, 
    'onnx' through fastembed's ONNX runtime, which avoids a PyTorch dependency.

    Args:
        backend: "torch" or "onnx"; defaults to EMBEDDING_BACKEND.
        model: Model name; defaults to EMBEDDING_MODEL.
    
    Returns:
        A LangChain embeddings object.
    
    Raises:
        ValueError: If the backend key is not recognized.
    """
    backend = (backend or EMBEDDING_BACKEND).lower()
    model = model or EMBEDDING_MODEL

    key = (backend, model)
    if key in _EMBEDDING_CACHE:
        return _EMBEDDING_CACHE[key]
    
    if backend == "torch":
        from langchain_huggingface import HuggingFaceEmbeddings
        embeddings = load_offline_first(lambda offline: HuggingFaceEmbeddings(
            model_name=model, model_kwargs={"local_files_only": offline}))
    elif backend == "onnx":
        from langchain_community.embeddings import FastEmbedEmbeddings
        folder = str(models_dir())
        embeddings = load_offline_first(lambda offline: with_real_model_files(
            lambda: FastEmbedEmbeddings(model_name=model, cache_dir=folder)))
    else:
        raise ValueError(f"Unknown embedding backend: {backend}")
    query_prefix, doc_prefix = embedding_prefixes(model)
    if query_prefix or doc_prefix:
        embeddings = PrefixedEmbeddings(embeddings, query_prefix, doc_prefix)
    
    _EMBEDDING_CACHE[key] = embeddings

    return embeddings

# FUNCTION 12
def download_pdfs(urls, dest_path):
    """
    Downloads any configured public PDF URLs into the destination folder. Skips URLs whose
    target file already exists and is non-empty.

    Args:
        urls: Iterable of PDF URLs to fetch.
        dest_path: Directory to save downloaded PDFs into.
    
    Returns:
        List of Paths for files actually downloaded this call.
    """

    downloaded = []
    for url in urls:
        name = url.split("/")[-1]
        if not name.lower().endswith(".pdf"):
            name = name + ".pdf"
        out_path = dest_path / name

        if out_path.exists() and out_path.stat().st_size > 0:
            continue

        print(f"Downloading: {url}")
        urllib.request.urlretrieve(url, out_path)
        downloaded.append(out_path)
    
    return downloaded


# FUNCTION 13
def load_and_chunk(pdf_paths: List[Path], passwords=None):
    """
    Loads documents (PDFs and images, with OCR where needed), splits them into
    overlapping chunks, and tags citation metadata. Files that fail to load, or
    need a password, are skipped (logged) rather than aborting the run.

    Args:
        pdf_paths: List of document Paths to process.
        passwords: Optional {file name: password} for password-protected PDFs.
    
    Returns:
        A tuple (all_chunks, chunked_pdf_names) where all_chunks is the list of all
        chunk Documents across every file, and chunked_pdf_names lists the names of
        the PDFs that produced at least one chunk.
    """

    if CHUNK_STRATEGY == "sentences":               # sentence ends first, keeping the period with its sentence
        separators, keep = ["\n\n", ". ", "? ", "! ", "; ", ", ", " ", ""], "end"
    else:                                           # "lines": the original behavior
        separators, keep = ["\n\n", "\n", " ", ""], True
    text_splitter = RecursiveCharacterTextSplitter(
        chunk_size=CHUNK_SIZE,                      # character limit per chunk (~70-100 words)
        chunk_overlap=CHUNK_OVERLAP,                # preserves context across splits
        length_function=len,                        # use standard character length
        separators=separators,                      # split markers
        keep_separator=keep,
    ) # create text splitter object

    pdf_files = sorted(pdf_paths)       # sorted list of PDFs
    all_chunks = []                      # list of all chunks
    chunked_pdf_names= []                # names of PDFs that got chunked

    for pf in pdf_files:
        print(f"Loading and parsing file: {pf.name}...")
        try:
            docs = load_document(pf, (passwords or {}).get(pf.name))   # text layer, OCR where needed
        except PasswordRequired:
            print(f"Skipping {pf.name}: it's password-protected; unlock it on the Documents page.")
            continue
        except Exception as e:
            print(f"Error reading {pf}: {e}")
            continue

        print(f"\n Loaded {len(docs)} total pages from {pf.name}.")
        if docs and docs[0].metadata.get("kind") in ("text", "markdown", "html", "word"):
            chunks = chunk_text_file(docs[0], separators, keep)   # lines and sections, not pages
        else:
            if CHUNK_STRATEGY == "sentences":
                for d in docs:
                    d.page_content = join_soft_breaks(d.page_content)
            chunks = text_splitter.split_documents(docs)

        # normalize metadata to support citations
        for c in chunks:
            if "source" in c.metadata:
                c.metadata["source"] = Path(c.metadata["source"]).name
            else:
                c.metadata["source"] = pf.name

            c.metadata.setdefault("page", c.metadata.get("page", "unknown"))
            if CHUNK_HEADERS:                       # e.g. "IRS Publication 559, page 36: ..."
                title = Path(c.metadata["source"]).stem.replace("_", " ")
                c.page_content = f"{title}, {display_location(c.metadata)}: {c.page_content}"
        
        if chunks:
            all_chunks.extend(chunks)
            chunked_pdf_names.append(pf.name)
        
        print(f"\n Total chunks: {len(all_chunks)}")
    
    return all_chunks, chunked_pdf_names


# FUNCTION 14
def get_vectordb(embeddings):
    """
    Opens (or creates) the persistent Chroma collection.

    Args:
        embeddings: The embedding function used to embed queries/documents.
    
    Returns:
        A Chroma vector store bound to the configured collection and directory.
    """

    return Chroma(
        collection_name=COLLECTION_NAME,
        embedding_function=embeddings,
        persist_directory=str(CHROMA_PATH)
    )


# FUNCTION 15
def chroma_collection_is_nonempty():
    """
    Check whether the persisted Chroma collection contains any documents.
    Uses a direct PersistentClient read so it works without building the LangChain
    wrapper or an embedding model.

    Returns:
        True if the collection exists and holds at least one record, else False.
    """

    if not CHROMA_PATH.exists():
        return False
    
    client = chromadb.PersistentClient(path=str(CHROMA_PATH))
    try:
        col = client.get_collection(COLLECTION_NAME)
    except Exception:
        return False
    
    data = col.get(include=["metadatas"], limit=1)
    ids = data.get("ids") or []

    return len(ids) > 0


# FUNCTION 16
def add_new_pdfs_if_needed():
    """
    Ingests new or changed PDFs into the vector store, using the manifest to skip 
    unchanged ones.
    Hashes every PDF in PDF_PATH, compares against the manifest, embeds and adds
    only new /changed files, and records their hashes so later runs skip them.

    Returns:
        No. of chunks added this run (0 if nothing added).
    """

    ensure_paths()

    # chunking settings changed since the index was built? rebuild it from the PDFs
    saved = load_chunking() or (LEGACY_CHUNKING if chroma_collection_is_nonempty() else None)
    if saved is not None and "embedding" not in saved:
        saved = {**saved, "embedding": DEFAULT_EMBEDDING}            # saved before the model was recorded
    if saved is not None and saved != chunking_settings():
        print(f"Index settings changed ({saved} -> {chunking_settings()}); rebuilding the index from your PDFs.")
        reset_index()

    embeddings = build_embeddings()
    vector_db = get_vectordb(embeddings)
    manifest = load_manifest()

    # add public downloads, if user requests
    if PUBLIC_PDF_URLS:
        downloaded = download_pdfs(urls=PUBLIC_PDF_URLS, dest_path=PDF_PATH)
        if downloaded:
            print(f"Downloaded {len(downloaded)} public PDFs into {PDF_PATH.resolve()}")
    
    pdf_files = document_files()
    if not pdf_files:
        print(f"No PDFs found in {PDF_PATH.resolve()}")
        return 0
    
    # determine which pdfs are new/changed
    to_add = []                                         # PDFs to add (updated after for-loop)
    digests = {}                                   # the digest cache
    for pf in pdf_files:
        digest = sha256_file(pf)
        digests[pf.name] = digest                                  # stashed for reuse
        entry = manifest.get(pf.name)
        if not entry or entry.get("sha256") != digest:
            to_add.append(pf)

    if not to_add and chroma_collection_is_nonempty():
        print("No new/changed PDFs detected and Chroma is non-empty. Skipping PDF addition.")
        save_chunking()                                             # the index matches the current settings
        return 0

    if not to_add and not chroma_collection_is_nonempty():          # empty chroma, but manifest says nothing
        to_add = pdf_files                              # add all PDFs
        
    print(f"Adding {len(to_add)} PDF(s)...")
    print(f"PDF addition status: to_add={len(to_add)} files={[p.name for p in to_add]}")
    chunks, chunked_pdf_names = load_and_chunk(to_add)    # chunks & PDFs' names that got chunked
    print(
        f"Chunking results: chunks={len(chunks)} "
        f"chunked_pdfs={len(chunked_pdf_names)} "
        f"chunked_pdf_names={chunked_pdf_names}"
        )                                                           # manifest update will be based on this
    if chunks:                                                      # add (& persistance is already default)
        for pf_name in chunked_pdf_names:                           # changed files: drop old chunks first,
            remove_chunks(pf_name)                                  # or both versions stay searchable
        vector_db.add_documents(chunks)
        print(f"Chroma index stored at: {CHROMA_PATH.resolve()}")
    else:
        print("No chunks produced; nothing to add. Manifest will not be updated")
        return 0

    # update manifest fingerprints ONLY for successfully chunked PDFs
    now = _now_iso()
    for pf_name in chunked_pdf_names:
        previous = manifest.get(pf_name) or {}
        manifest[pf_name] = {"sha256": digests[pf_name],
                             "added_at": previous.get("added_at") or now, # kept across re-indexing
                             "indexed_at": now}
    
    save_manifest(manifest)
    save_chunking()

    return len(chunks) if chunks else 0


# ___ SECTION 3: LLM SELECTION ___
# FUNCTION 17
def describe_active_model(llm_kwargs=None):
    """
    Resolve the provider/model that a query would use, without building the LLM.

    Args:
        llm_kwargs: Optional dict with any of 'provider'/'model'; falls back to the
            module defaults (Ollama if USE_OLLAMA else Anthropic).

    Returns: 
        A tuple (provider, model) of display strings.
    """

    kw = llm_kwargs or {}
    provider = (kw.get("provider") or ("ollama" if USE_OLLAMA else "anthropic")).lower()
    model = kw.get("model") or PROVIDER_DEFAULT_MODEL.get(provider, "(default)")

    return provider, model


# FUNCTION 18
def ollama_can_think(model):
    """
    Whether Ollama reports that a model can think (its "thinking" capability).

    Args:
        model: The Ollama model name.

    Returns:
        True or False; None when Ollama can't be asked (then the model's own
        default applies, and it's asked again next time).
    """

    if model in _OLLAMA_THINKERS:
        return _OLLAMA_THINKERS[model]
    try:
        import ollama
        can = "thinking" in (ollama.show(model).capabilities or [])
    except Exception:
        return None
    _OLLAMA_THINKERS[model] = can

    return can


# FUNCTION 19
def needs_internet(provider=None, base_url=None):
    """
    Whether a model provider is reached outside this machine: cloud providers,
    and Ollama or an OpenAI-compatible server when they run on another computer.

    Args:
        provider: Provider key; the default provider when omitted.
        base_url: The OpenAI-compatible server's address, if that's the provider.

    Returns:
        True if using it needs internet access.
    """

    from urllib.parse import urlparse
    provider = (provider or ("ollama" if USE_OLLAMA else "anthropic")).lower()
    if provider == "ollama":
        host = os.environ.get("OLLAMA_HOST", "127.0.0.1")
        return not network.is_local(urlparse(host if "://" in host else "http://" + host).hostname)
    if provider == "openai_compatible":
        return not network.is_local(urlparse(base_url or "").hostname)

    return True


# FUNCTION 20
def build_llm(provider=None, model=None, api_key=None, base_url=None, think=None):
    """
    Builds a chat LLM (see _new_llm). When the provider is outside this machine,
    what each request sends is recorded in the network log.

    Returns:
        A LangChain chat model instance for the selected provider.
    """

    llm = _new_llm(provider, model, api_key, base_url, think)
    if needs_internet(provider, base_url):
        name = (provider or ("ollama" if USE_OLLAMA else "anthropic")).lower()
        label = getattr(llm, "model", None) or getattr(llm, "model_name", None) or model or name
        llm.callbacks = [network.RequestLog(name, label)]

    return llm


# FUNCTION 21
def _new_llm(provider=None, model=None, api_key=None, base_url=None, think=None):
    """
    Builds a chat LLM. If no args, falls back to module env defaults.
    Integration packages are imported lazily so an uninstalled provider
    doesn't crash the app at import time.

    Args:
        provider: Provider key (e.g. 'anthropic', 'ollama'); defaults to
            Ollama if USE_OLLAMA is set, otherwise Anthropic.
        model: Model name; falls back to the provider's default when omitted.
        api_key: Session API key; when omitted the provider reads its env variable.
        base_url: Endpoint URL, used only by 'openai_compatible'.
    
    Returns:
        A LangChain chat model instance for the selected provider.
    
    Raises:
        ValueError: If the provider key is not recognized.
    """

    provider = (provider or ("ollama" if USE_OLLAMA else "anthropic")).lower()

    if provider == "ollama":
        name = model or OLLAMA_MODEL
        kwargs = {"model": name}
        if ollama_can_think(name):
            kwargs["reasoning"] = OLLAMA_THINK if think is None else bool(think)   # sent as "think"; Settings can override
        from . import models
        if models.keep_alive_value(name) is not None:
            kwargs["keep_alive"] = models.keep_alive_value(name)   # so answers don't reset a keep-loaded choice
        return ChatOllama(**kwargs)
    
    if provider == "anthropic":
        kwargs = {"model": model or ANTHROPIC_MODEL}
        if api_key:
            kwargs["api_key"] = api_key
        return ChatAnthropic(**kwargs)

    if provider == "openai":
        from langchain_openai import ChatOpenAI
        kwargs = {"model": model or "gpt-4o-mini"}
        if api_key:
            kwargs["api_key"] = api_key
        return ChatOpenAI(**kwargs)
    
    if provider == "openai_compatible":
        from langchain_openai import ChatOpenAI
        return ChatOpenAI(
            model=model or "gpt-3.5-turbo",
            api_key=api_key or "not-needed",
            base_url=base_url,
        )
    
    if provider == "google":
        from langchain_google_genai import ChatGoogleGenerativeAI
        kwargs = {"model": model or "gemini-1.5-flash"}
        if api_key:
            kwargs["google_api_key"] = api_key
        return ChatGoogleGenerativeAI(**kwargs)
    
    if provider == "mistral":
        from langchain_mistralai import ChatMistralAI
        kwargs = {"model": model or "mistral-small-latest"}
        if api_key:
            kwargs["mistral_api_key"] = api_key
        return ChatMistralAI(**kwargs)
    
    if provider == "groq":
        from langchain_groq import ChatGroq
        kwargs = {"model": model or "llama-3.1-8b-instant"}
        if api_key:
            kwargs["groq_api_key"] = api_key
        return ChatGroq(**kwargs)
    
    raise ValueError(f"Unknown provider: {provider}")


# ___ SECTION 4: RETRIEVAL & ANSWERING ___
# FUNCTION 22
def model_host(provider=None, base_url=None):
    """
    The outside host a model's requests go to, for the Network rules, or None
    when it runs on this machine.
    """

    from urllib.parse import urlparse
    if not needs_internet(provider, base_url):
        return None
    provider = (provider or ("ollama" if USE_OLLAMA else "anthropic")).lower()
    if provider == "ollama":
        host = os.environ.get("OLLAMA_HOST", "")
        return urlparse(host if "://" in host else "http://" + host).hostname
    if provider == "openai_compatible":
        return urlparse(base_url or "").hostname
    return network.PROVIDER_HOSTS.get(provider)


# FUNCTION 23
def format_retrieval_context(docs, numbers=None):
    """
    Formats retrieved chunks into a numbered context block for the prompt.
    Each chunk is prefixed with a [n] marker so the model can cite by number;
    chunk text is bounded to keep the prompt size in check.

    Args:
        docs: Retrieved chunk Documents, in ranked order.
        numbers: Optional label for each doc (default 1, 2, 3, ...); the agent
            passes numbers that stay the same across its searches.
    
    Returns:
        A single string with one numbered, source-tagged block per chunk.
    """

    blocks = []
    for i, doc in zip(numbers or range(1, len(docs) + 1), docs):
        src = doc.metadata.get("source", "unknown")
        snippet = (doc.page_content or "").strip()
        snippet = snippet[:2000]                # bounds the prompts
        unit = "line" if isinstance(doc.metadata.get("line"), int) else "paragraph" if isinstance(doc.metadata.get("paragraph"), int) else None
        if unit:                                                 # a text, web, or Word file: line or paragraph (and section)
            where = f"{unit}={doc.metadata[unit]}"
            if doc.metadata.get("section"):
                where += f" section={doc.metadata['section']}"
        else:
            where = f"page={display_page(doc.metadata)}"
        blocks.append(f"[{i}] (source={src} {where})\n {snippet}")

    return "\n\n".join(blocks)


# FUNCTION 24
def docs_citations(docs):
    """
    Builds the numbered citation list aligned with the prompt's [n] markers.

    Args:
        docs: Retrieved chunk Documents, in the same order shown to the model.
    
    Returns:
        List of (index, "source (page N)") tuples, numbered from 1 ("line N" for text files).
    """

    out = []
    for i, d in enumerate(docs, start=1):
        src = d.metadata.get("source", "unknown")
        out.append((i, f"{src} ({display_location(d.metadata)})"))

    return out


# FUNCTION 25
def _keyword_tokens(text):
    """
    Words for keyword search: lowercased, common words dropped. Terms like
    "1041-ES" or "164.514" are kept whole and also split into their parts.
    """

    tokens = []
    for term in re.findall(r"[a-z0-9]+(?:[.\-][a-z0-9]+)*", text.lower()):
        if term in _STOPWORDS:
            continue
        tokens.append(term)
        parts = re.split(r"[.\-]", term)
        if len(parts) > 1:
            tokens.extend(p for p in parts if p and p not in _STOPWORDS)

    return tokens


_STOPWORDS = set("""a an and are as at be by can do does for from has have how i if in is it its of on or
that the their there these this to was what when where which who why will with you your""".split())


# FUNCTION 26
def keyword_search(query, n, sources=None):
    """
    Keyword (BM25) search over every stored chunk. The index is rebuilt only
    when the set of stored chunks changes.

    Args:
        query: The question.
        n: How many chunks to return.
        sources: Document names to search within, or None for the whole library.
            Chunks from other documents are skipped; the word statistics still
            come from the whole library, which keeps the index reusable.

    Returns:
        Up to n chunk Documents, best first, each with metadata["keyword_score"].
    """

    collection = get_vectordb(build_embeddings())._collection
    ids = collection.get(include=[])["ids"]
    key = (str(CHROMA_PATH), hash(tuple(sorted(ids))))
    if _KEYWORD_INDEX["key"] != key:
        data = collection.get(include=["documents", "metadatas"])
        docs = [Document(page_content=t or "", metadata=m or {}, id=i)
                for i, t, m in zip(data["ids"], data["documents"], data["metadatas"])]
        counts = [Counter(_keyword_tokens(d.page_content)) for d in docs]
        df = Counter(term for c in counts for term in c)
        lengths = [sum(c.values()) for c in counts]
        _KEYWORD_INDEX.update(key=key, index={
            "docs": docs, "counts": counts, "df": df, "lengths": lengths,
            "avg": (sum(lengths) / len(lengths)) if lengths else 0.0})
    index = _KEYWORD_INDEX["index"]
    total = len(index["docs"])
    if not total:
        return []

    k1, b = 1.5, 0.75
    terms = set(_keyword_tokens(query))
    within = set(sources) if sources else None
    scored = []
    for i, counts in enumerate(index["counts"]):
        if within is not None and index["docs"][i].metadata.get("source") not in within:
            continue
        score = 0.0
        for term in terms:
            tf = counts.get(term, 0)
            if not tf:
                continue
            idf = math.log(1 + (total - index["df"][term] + 0.5) / (index["df"][term] + 0.5))
            score += idf * tf * (k1 + 1) / (tf + k1 * (1 - b + b * index["lengths"][i] / (index["avg"] or 1)))
        if score > 0:
            scored.append((score, i))
    scored.sort(reverse=True)
    out = []
    for score, i in scored[:n]:
        d = index["docs"][i]
        doc = Document(page_content=d.page_content, metadata={**d.metadata, "keyword_score": round(score, 3)}, id=d.id)
        out.append(doc)

    return out


# FUNCTION 27
def fuse_results(dense, keyword, k=60):
    """
    Merges meaning and keyword results with reciprocal rank fusion: each list
    adds 1 / (k + rank) for every chunk it found.

    Returns:
        The merged chunk Documents, best first, each with metadata["found_by"]
        ("meaning", "keywords", or "both").
    """

    def key(d):
        return d.id or (d.metadata.get("source"), d.metadata.get("page"), d.page_content[:200])

    scores, docs, found = {}, {}, {}
    for name, results in (("meaning", dense), ("keywords", keyword)):
        for rank, d in enumerate(results, start=1):
            kk = key(d)
            scores[kk] = scores.get(kk, 0.0) + 1.0 / (k + rank)
            if kk in docs:
                docs[kk].metadata.update({m: v for m, v in d.metadata.items() if m not in docs[kk].metadata})
            else:
                docs[kk] = d
            found.setdefault(kk, set()).add(name)
    order = sorted(scores, key=scores.get, reverse=True)
    for kk in order:
        docs[kk].metadata["found_by"] = "both" if len(found[kk]) == 2 else next(iter(found[kk]))

    return [docs[kk] for kk in order]


# FUNCTION 28
def rerank(query, docs, model):
    """
    Rescores chunks with a local cross-encoder (fastembed, no PyTorch), which
    reads the question and each passage together.

    Returns:
        The chunks, best first, each with metadata["rerank_score"] (higher = closer).
    """

    if not docs:
        return docs
    if model not in _RERANKERS:
        from fastembed.rerank.cross_encoder import TextCrossEncoder
        folder = str(models_dir())
        _RERANKERS[model] = load_offline_first(lambda offline: with_real_model_files(
            lambda: TextCrossEncoder(model_name=model, cache_dir=folder)))
    scores = list(_RERANKERS[model].rerank(query, [d.page_content for d in docs]))
    for d, score in zip(docs, scores):
        d.metadata["rerank_score"] = round(float(score), 4)

    return sorted(docs, key=lambda d: d.metadata["rerank_score"], reverse=True)


# FUNCTION 29
def retrieve_top_k(query: str, k: int = 5, sources=None):
    """
    Finds the k chunks that best match the query: by meaning (embeddings), and
    with RETRIEVAL=hybrid also by keywords (BM25), merged by rank fusion; with a
    RERANKER set, the gathered candidates are then rescored by a cross-encoder.

    Args:
        query: The user's question.
        k: No. of chunks to retrieve (default: 5)
        sources: Document names to search within. None falls back to the chat's
            own choice (see within()), and no choice means the whole library.

    Returns:
        A list of the top-k matching chunk Documents.
    """

    sources = sources if sources is not None else scope()
    hybrid, reranker = RETRIEVAL == "hybrid", RERANKER
    n = max(k, RETRIEVAL_CANDIDATES) if (hybrid or reranker) else k
    vector_db = get_vectordb(build_embeddings())
    where = {"source": {"$in": list(sources)}} if sources else None
    docs = []
    for doc, score in vector_db.similarity_search_with_score(query, k=n, filter=where):
        doc.metadata["distance"] = round(float(score), 4) # lower = closer; shown in Trace and Citations
        docs.append(doc)
    if hybrid:
        docs = fuse_results(docs, keyword_search(query, n, sources))
    if reranker:
        report("rerank", candidates=len(docs), model=reranker.split("/")[-1])
        t0 = time.perf_counter()
        docs = rerank(query, docs, reranker)
        report("rerank", "done", ms=_ms_since(t0))

    return docs[:k]


# FUNCTION 30
def report(stage, state="start", **detail):
    """
    Tells whoever is listening (the streaming /ask) which stage answering is in.
    Does nothing when no one is listening, as in /ask or the evaluations.

    Args:
        stage: "wake", "route", "reply", "rewrite", "search", "rerank", "decide", or "write".
        state: "start" or "done".
        detail: Facts about the stage, such as ms, the search query, or passages found.
    """

    listener = _PROGRESS.get()
    if listener is not None:
        try:
            listener({"stage": stage, "state": state, **detail})
        except Stopped:
            raise                                            # the listener asked us to stop: let it through
        except Exception:
            pass                                             # progress never breaks an answer


# FUNCTION 31
@contextlib.contextmanager
def reporting(listener):
    """Sends the stages of the answering done inside the block to listener."""

    token = _PROGRESS.set(listener)
    try:
        yield
    finally:
        _PROGRESS.reset(token)


# FUNCTION 32
@contextlib.contextmanager
def within(sources):
    """
    Inside this block, every search looks only at these documents (a collection,
    or the files the person picked). An empty list or None means the whole library.
    """

    token = _SOURCES.set(list(sources) if sources else None)
    try:
        yield
    finally:
        _SOURCES.reset(token)


# FUNCTION 33
def scope():
    """The documents searches are limited to right now, or None for the whole library."""

    return _SOURCES.get()


# CLASS 2
class Stopped(Exception):
    """The listener asked for the work to end (the person pressed Stop, or closed the page)."""


# FUNCTION 34
@contextlib.contextmanager
def streaming_text(on=True):
    """Inside this block, answers are written to the listener piece by piece as the model writes them."""

    token = _STREAM_TEXT.set(bool(on))
    try:
        yield
    finally:
        _STREAM_TEXT.reset(token)


# FUNCTION 35
def report_text(text="", reset=False):
    """
    Sends one piece of the answer, as the model writes it, to whoever is listening.

    Args:
        text: The piece of text that just arrived.
        reset: Drop what was shown so far (the text turned out not to be the answer,
            for example when the agent wrote a little and then searched instead).
    """

    report("write", "reset" if reset else "delta", text=text)


# FUNCTION 36
def chunk_text(chunk):
    """
    The plain text of one streamed piece, exactly as it arrived (no stripping,
    so spacing between pieces is kept). Thinking and tool-call blocks are skipped.

    Args:
        chunk: An AIMessageChunk (or anything with .content).

    Returns:
        The piece's text, possibly empty.
    """

    content = getattr(chunk, "content", "")
    if isinstance(content, str):
        return content
    parts = []
    for block in content or []:
        if isinstance(block, dict):
            if block.get("type") in (None, "text"):
                parts.append(block.get("text") or "")
        else:
            parts.append(getattr(block, "text", "") or "")

    return "".join(parts)


# FUNCTION 37
def generate(runnable, payload):
    """
    Asks the model once, streaming the answer to the listener when the person
    asked to see it being written (Settings > Answers), and otherwise in one call.

    The streamed pieces are added back into a single reply, so every caller gets
    the same message either way, with the provider's own model name and token
    counts. If streaming fails partway, what was shown is dropped and the call is
    made again in one piece, so a provider that can't stream still answers.

    Args:
        runnable: The model, or a prompt chained to it.
        payload: What to call it with (a dict for a chain, messages for a model).

    Returns:
        The model's reply (an AIMessage or AIMessageChunk).
    """

    if not (_STREAM_TEXT.get() and _PROGRESS.get() is not None):
        return runnable.invoke(payload)

    total = None
    try:
        for chunk in runnable.stream(payload):
            total = chunk if total is None else total + chunk
            piece = chunk_text(chunk)
            if piece:
                report_text(piece)
    except Stopped:
        raise                                                # the person pressed Stop
    except Exception:
        report_text(reset=True)                              # drop the half-written text
        return runnable.invoke(payload)

    return runnable.invoke(payload) if total is None else total


# FUNCTION 38
def compose_instructions(default, instructions=None, can_replace=True):
    """
    DocuRAG's instructions for an answer, with the user's own from Settings > Answers.

    Args:
        default: DocuRAG's instructions for this kind of answer.
        instructions: {"mode": "add" | "replace", "text": ...}, or None.
        can_replace: Whether this kind of answer may have its instructions replaced
            (Sourced single-pass); elsewhere the user's text is added instead.

    Returns:
        (the instructions to send, "default" | "added" | "replaced")
    """

    text = ((instructions or {}).get("text") or "").strip()[:MAX_INSTRUCTIONS]
    if not text:
        return default, "default"
    if (instructions or {}).get("mode") == "replace" and can_replace:
        return text, "replaced"

    return f"{default}\n\nAdditional instructions from the user:\n{text}", "added"


# FUNCTION 39
def answer_with_citations(query: str, top_k: int = 5, llm_kwargs=None, with_meta: bool = False,
                          history=None, route: bool = False, instructions=None, note: str = ""):
    """
    Retrieves context, asks the LLM to answer using only that context, and returns citations.

    Args:
        query: The user's question.
        top_k: No. of chunks to retrieve as context (default: 5)
        llm_kwargs: Optional provider/model/key overrides passed to build_llm
        with_meta: Also return what the provider reported about the call
            (see response_meta). Off by default so existing callers keep working.
        history: Optional earlier (question, answer) pairs from this conversation,
            oldest first. When given, a follow-up is first rewritten into a
            standalone search query, and the model sees the earlier turns.
        route: First decide whether the message needs the documents at all
            (plan_message); small talk and questions about the assistant are
            then answered without a search. Off by default for existing callers.
    
    Returns:
        A tuple (answer_text, citations, docs): the model's answer string, the numbered
        citation list from docs_citations, and the retrieved chunks. With
        with_meta, a 4-tuple that adds the response_meta dictionary.
    """

    llm = build_llm(**(llm_kwargs or {}))
    calls = [] # every model reply, for response_meta
    search_query = query
    route_taken = None # "chat" or "search" when routing is on
    planner_reply = None # the planner's raw reply, shown in the Trace tab
    timings = {} # milliseconds per stage, shown in the Trace tab
    notes = [] # what DocuRAG corrected along the way, shown in the Trace tab
    if route:
        report("route")
        t0 = time.perf_counter()
        route_taken, planned, plan = plan_message(llm, history, query + note)
        timings["route_ms"] = _ms_since(t0)
        report("route", "done", ms=timings["route_ms"], route=route_taken)
        calls.append(plan)
        planner_reply = (message_text(plan) or
                         f'{{"route": "{route_taken}", "query": "{planned}"}}')[:300]
        if route_taken == "chat":
            report("reply")
            t0 = time.perf_counter()
            resp = chat_reply(llm, history, query + note)
            reply_ms = _ms_since(t0)
            report("reply", "done", ms=reply_ms)
            answer_text = clean_answer(message_text(resp))
            claims = uncited_statements(answer_text)
            if not claims:
                timings["generate_ms"] = reply_ms
                if with_meta:
                    meta = response_meta(calls + [resp])
                    meta.update(search_query=None, route="chat", planner_reply=planner_reply, timings=timings,
                                notes=notes)
                    return answer_text, [], [], meta
                return answer_text, [], []
            # A reply without a search shouldn't state facts: the router was wrong,
            # so withdraw it and answer from the documents instead.
            report_text(reset=True)
            report("reroute", claims=len(claims))
            calls.append(resp)
            timings["reply_ms"] = reply_ms
            notes.append(f"The reply without a search made {len(claims)} factual "
                         f"statement{'s' if len(claims) != 1 else ''}, so it was set aside "
                         "and your files were searched instead.")
            report("reroute", "done", claims=len(claims))
            route_taken = "search"
        if history and planned != query:
            search_query = planned # the planner already resolved the follow-up
        elif history: # no standalone query from the planner: rewrite as before
            report("rewrite")
            t0 = time.perf_counter()
            search_query, rewrite = condense_question(llm, history, query)
            timings["rewrite_ms"] = _ms_since(t0)
            report("rewrite", "done", ms=timings["rewrite_ms"], query=search_query)
            calls.append(rewrite)
            _note_rejected_rewrite(rewrite, notes)
    elif history:
        report("rewrite")
        t0 = time.perf_counter()
        search_query, rewrite = condense_question(llm, history, query)
        timings["rewrite_ms"] = _ms_since(t0)
        report("rewrite", "done", ms=timings["rewrite_ms"], query=search_query)
        calls.append(rewrite)
        _note_rejected_rewrite(rewrite, notes)

    report("search", query=search_query, hybrid=RETRIEVAL == "hybrid", within=len(scope() or []))
    t0 = time.perf_counter()
    docs = retrieve_top_k(search_query, top_k)
    timings["retrieve_ms"] = _ms_since(t0)
    report("search", "done", ms=timings["retrieve_ms"], passages=len(docs),
           files=len({d.metadata.get("source") for d in docs}))
    context = format_retrieval_context(docs)
    citations = docs_citations(docs)

    system, instructions_used = compose_instructions(SOURCED_INSTRUCTIONS, instructions)
    prompt = ChatPromptTemplate.from_messages(messages=[
        ("system", system.replace("{", "{{").replace("}", "}}")),   # the user's text may hold braces
        MessagesPlaceholder("history", optional=True),
        ("user",
        "Question: {question}\n\nContext:\n{context}\n\nAnswer:")
    ])

    chain = prompt | llm
    report("write")
    t0 = time.perf_counter()
    resp = generate(chain, {"question": query + note, "context": context,
                            "history": history_messages(history)})
    timings["generate_ms"] = _ms_since(t0)
    report("write", "done", ms=timings["generate_ms"])

    content = getattr(resp, "content", str(resp))
    if isinstance(content, list):   # some models return content blocks
        parts = []
        for block in content:
            if isinstance(block, dict):
                parts.append(block.get("text", ""))
            else:
                parts.append(getattr(block, "text", str(block)))
        answer_text = "".join(parts).strip()
    else:
        answer_text = str(content)

    
    answer_text = clean_answer(answer_text) # strip context labels the model copied
    if with_meta:
        meta = response_meta(calls + [resp])
        meta["search_query"] = search_query if history else None
        meta["route"] = route_taken
        meta["timings"] = timings
        meta["planner_reply"] = planner_reply
        meta["instructions"] = instructions_used
        meta["notes"] = notes
        return answer_text, citations, docs, meta
    return answer_text, citations, docs


# FUNCTION 40
def display_page(metadata):
    """
    Converts a chunk's stored page number into the one a reader sees.
    PyPDFLoader stores pages 0-based, so the PDF's first page is 0.

    Args:
        metadata: A Document's metadata dict.

    Returns:
        The 1-based page number, or "unknown" if none was stored.
    """

    page = metadata.get("page")

    return page + 1 if isinstance(page, int) else "unknown"




# FUNCTION 41
def display_location(metadata):
    """
    Where a chunk is, for a reader: "page 4" in a PDF or image, "line 12" in a
    text file, "“Setup”, line 12" in a Markdown file under that heading, and
    "“Results”, paragraph 14" in a web page or Word file.

    Args:
        metadata: A Document's metadata dict.
    """

    section = metadata.get("section")
    for unit in ("line", "paragraph"):                       # text files: lines; web pages and Word: paragraphs
        n = metadata.get(unit)
        if isinstance(n, int):
            return f"\u201c{section}\u201d, {unit} {n}" if section else f"{unit} {n}"

    return f"page {display_page(metadata)}"
# FUNCTION 42
def response_meta(responses):
    """
    Collects what the provider itself reported about one or more model calls,
    as proof of which model actually answered (not just which was requested).

    Args:
        responses: One AIMessage or a list of them (the agent makes several calls).

    Returns:
        A dict with reported_model (from the provider's response), input_tokens
        and output_tokens (summed over calls), and load_seconds (Ollama only:
        time spent loading the model into memory). Missing values are None.
    """

    if not isinstance(responses, (list, tuple)):
        responses = [responses]

    meta = {"reported_model": None, "input_tokens": None,
            "output_tokens": None, "load_seconds": None}
    for r in responses:
        reported = getattr(r, "response_metadata", None) or {}
        meta["reported_model"] = (reported.get("model_name") or reported.get("model")
                                  or meta["reported_model"])
        usage = getattr(r, "usage_metadata", None) or {}
        for key in ("input_tokens", "output_tokens"):
            if usage.get(key) is not None:
                meta[key] = (meta[key] or 0) + usage[key]
        if reported.get("load_duration") is not None: # nanoseconds
            meta["load_seconds"] = round(
                (meta["load_seconds"] or 0) + reported["load_duration"] / 1e9, 2)

    return meta


# FUNCTION 43
def history_messages(history):
    """
    Turns earlier (question, answer) pairs into chat messages for the model.

    Keeps the last HISTORY_TURNS pairs, trims long answers to HISTORY_CHARS, and
    removes their [n] citation markers, which point at an earlier search's
    passages and would clash with the new numbering.

    Args:
        history: (question, answer) pairs, oldest first, or None.

    Returns:
        A list of HumanMessage/AIMessage objects (empty without history).
    """

    msgs = []
    for question, answer in (history or [])[-HISTORY_TURNS:]:
        answer = re.sub(r"\s*\[\d+\]", "", answer or "").strip()
        if len(answer) > HISTORY_CHARS:
            answer = answer[:HISTORY_CHARS].rstrip() + " ..."
        msgs.append(HumanMessage(content=question))
        msgs.append(AIMessage(content=answer))

    return msgs


# FUNCTION 44
def condense_question(llm, history, question):
    """
    Rewrites a follow-up (e.g. "turn that into bullet points") into a standalone
    search query, so retrieval looks for what the user actually means.

    Like the router, the conversation is framed as text to rewrite (not a chat
    turn to answer), with worked examples, and the reply is forced into
    REWRITE_SCHEMA where the model supports it. A reply that still reads like an
    answer is thrown out (see looks_like_answer): the latest message is then
    searched together with the previous question, which resolves most follow-ups.

    Args:
        llm: The chat model to ask.
        history: Earlier (question, answer) pairs, oldest first.
        question: The user's latest message.

    Returns:
        A tuple (query, response): the query to search for and the model's raw
        reply (for response_meta). The response carries a "rejected" note in its
        response_metadata when the rewrite was thrown out.
    """

    turns = []
    for q, a in (history or [])[-HISTORY_TURNS:]:
        answer = re.sub(r"\s*\[\d+\]", "", a or "").strip()[:400]
        turns.append(f"User: {q}\nAssistant: {answer}")
    prompt = [
        SystemMessage(content=(
            "You turn a user's latest message into a search query for a document search. "
            "You never answer the message; you only output the query.")),
        HumanMessage(content=(
            "Rewrite the latest message as one short, standalone search query. Use the "
            "conversation to resolve words like 'that', 'it', or 'more'. Do not answer it.\n\n"
            "Conversation so far:\n" + ("\n".join(turns) or "(none)") + "\n\n"
            f'Latest message: """{question}"""\n\n'
            "Examples:\n"
            '"Turn that into bullet points" (after a question about HIPAA penalties) -> "HIPAA penalties"\n'
            '"Can you go into more depth?" (after a question about estate tax deadlines) -> "estate tax deadlines details"\n'
            '"What about nutrition?" (after a question about staying healthy) -> "nutrition recommendations"\n'
            '"Can you tell me about HIPAA?" -> "HIPAA"\n\n'
            'Reply with only: {"query": "..."}')),
    ]

    resp, query = None, ""
    try:
        out = llm.with_structured_output(REWRITE_SCHEMA, include_raw=True).invoke(prompt)
        parsed, resp = out.get("parsed"), out.get("raw")
        if isinstance(parsed, dict):
            query = str(parsed.get("query") or "").strip()
    except Exception:
        resp = None                                          # no structured output here: ask for text
    if resp is None:
        resp = llm.invoke(prompt)
    if not query:
        text = message_text(resp)
        found = re.search(r'"query"\s*:\s*"([^"]*)"', text)
        query = found.group(1).strip() if found else ((text.splitlines() or [""])[0].strip().strip('"').strip())

    if not query or looks_like_answer(query, question):
        previous = (history or [])[-1][0] if history else ""
        fallback = f"{previous} {question}".strip()
        if query:
            try:
                resp.response_metadata["rejected"] = query[:200]   # shown in the Trace
            except Exception:
                pass
        return fallback, resp

    return query, resp


# FUNCTION 45
def _note_rejected_rewrite(rewrite, notes):
    """Adds a Trace note when the follow-up rewrite came back as an answer and was thrown out."""

    rejected = (getattr(rewrite, "response_metadata", None) or {}).get("rejected")
    if rejected:
        notes.append(f'The follow-up rewrite came back as an answer ("{rejected[:80]}"), so the '
                     "message was searched together with the previous question instead.")


# FUNCTION 46
def uncited_statements(text):
    """Factual statements in a reply that cite nothing (the web app's rule; see evaluation.metrics)."""

    from ..evaluation.metrics import uncited_statements as rule

    return rule(text)


# FUNCTION 47
def looks_like_answer(query, question):
    """
    Whether a "search query" is really the start of an answer, which small models
    sometimes write instead of rewriting. Such a query searches for the wrong thing.

    Args:
        query: What the rewrite returned.
        question: The message it was meant to rewrite.

    Returns:
        True if it reads like an answer: it opens the way answers do ("Based on...",
        "Here are..."), carries Markdown, runs on, or ends with a colon.
    """

    q = query.strip()
    words = len(q.split())
    return bool(
        ANSWER_OPENINGS.match(q)
        or re.search(r"\*\*|__|^\s*[-*•]\s|\n|`", q)
        or q.endswith(":")
        or words > max(25, 3 * len(question.split()) + 10)
    )


# FUNCTION 48
def remove_chunks(source_name):
    """
    Deletes every chunk that came from one PDF, using a direct PersistentClient
    so it works without building an embedding model.

    Args:
        source_name: The PDF's file name, as stored in each chunk's "source" metadata.

    Returns:
        No. of chunks removed (0 if the index or collection doesn't exist yet).
    """

    if not CHROMA_PATH.exists():
        return 0

    client = chromadb.PersistentClient(path=str(CHROMA_PATH))
    try:
        col = client.get_collection(COLLECTION_NAME)
    except Exception:
        return 0

    ids = col.get(where={"source": source_name}, include=[]).get("ids") or []
    if ids:
        col.delete(ids=ids)

    return len(ids)


# FUNCTION 49
def clean_answer(text):
    """
    Removes context labels a model sometimes copies into its answer, such as
    "(source=guide.pdf page=36)", even though the prompt says not to.
    Leaves everything else, including list indentation, untouched.

    Args:
        text: The model's answer.

    Returns:
        The answer without copied labels.
    """

    return re.sub(r" ?\((?:source|page)=[^()\n]*\)", "", text or "").strip()


# FUNCTION 49a
def attachment_note(attachments):
    """
    A line added to a message that came with files, so the model knows which
    file "this file" or "that picture" means, and whether it was already there.

    Args:
        attachments: [{"name": ..., "status": "new" | "same" | "changed" | None}]

    Returns:
        "\n[Files attached to this message: guide.pdf (already in the library, unchanged)]", or "".
    """

    said = {"new": "newly added to the library", "same": "already in the library, unchanged",
            "changed": "already in the library; this upload replaced it with a changed version"}
    parts = []
    for a in attachments or []:
        name = str(a.get("name") or "").strip()[:300]
        if name:
            parts.append(f"{name} ({said[a['status']]})" if a.get("status") in said else name)

    return f"\n[Files attached to this message: {'; '.join(parts)}]" if parts else ""


# FUNCTION 50
def message_text(resp):
    """
    Plain text of a model reply, whether it came as a string or as content blocks.

    Args:
        resp: An AIMessage (or anything with .content).

    Returns:
        The reply's text, stripped.
    """

    content = getattr(resp, "content", "")
    if isinstance(content, list):
        # A streamed reply added up from pieces of different shapes mixes plain
        # strings with blocks (["Yes", " it is", {"type": "tool_use", ...}] or
        # ["the whole answer"] after a last empty piece): keep the strings too.
        content = "".join(b if isinstance(b, str)
                          else b.get("text", "") if isinstance(b, dict) and b.get("type", "text") == "text"
                          else "" if isinstance(b, dict)
                          else getattr(b, "text", "")
                          for b in content)

    return str(content).strip()


# FUNCTION 51
def plan_message(llm, history, question):
    """
    Decides in one quick call whether a message needs a document search, and
    for follow-ups what to search for. The message is framed as data to
    classify (not a chat turn to answer), with worked examples, and the reply
    is forced into ROUTE_SCHEMA where the model supports it (Ollama's
    constrained JSON output, Anthropic's tool calling). Others fall back to a
    text label; anything unclear means search, since that's the app's job.

    Args:
        llm: The chat model to ask.
        history: Earlier (question, answer) pairs, oldest first, or None.
        question: The user's latest message.

    Returns:
        A tuple (route, query, response): route is "chat" or "search"; query is
        the standalone search query (the question itself if none was given).
    """

    turns = []
    for q, a in (history or [])[-HISTORY_TURNS:]:
        answer = re.sub(r"\s*\[\d+\]", "", a or "").strip()[:400] # no old markers, kept short
        turns.append(f"User: {q}\nAssistant: {answer}")
    conversation = "\n".join(turns) or "(none)"
    prompt = [
        SystemMessage(content=(
            "You classify messages for an assistant that answers questions from the user's "
            "PDF documents. You never reply to the user; you only output the classification.")),
        HumanMessage(content=(
            "Classify the message below. Do not answer it.\n\n"
            f"Conversation so far:\n{conversation}\n\n"
            f'Message to classify: """{question}"""\n\n'
            'Use route "chat" only for small talk (greetings, thanks, goodbyes), for what the '
            "assistant can do in this chat, and for questions about the conversation itself. "
            "Use route \"search\" for anything about a subject, even when it is phrased as a "
            "question to the assistant (\"Can you tell me about X?\", \"What about X?\", "
            "\"Go into more depth\"), and for questions about a product or project, including "
            "DocuRAG itself, which the documents may describe. Set query to a standalone search "
            "query that resolves words like 'that' or 'it'. If unsure, use \"search\".\n\n"
            "Examples:\n"
            '"Hi there!" -> chat\n'
            '"Thanks, that helps." -> chat\n'
            '"Can you help me? If so, how?" -> chat\n'
            '"Can you answer without using the documents?" -> chat\n'
            '"What did I ask you earlier?" -> chat\n'
            '"What are the breach notification deadlines?" -> search, query "breach notification deadlines"\n'
            '"Can you tell me about HIPAA?" -> search, query "HIPAA"\n'
            '"What about nutrition?" (after a question about staying healthy) -> search, query "nutrition recommendations"\n'
            '"Can you go a little more in depth?" (after a question about the README) -> search, query "README details"\n'
            '"Tell me about the DocuRAG project" -> search, query "DocuRAG project"\n'
            '"Turn that into bullet points" (after a question about HIPAA penalties) -> search, query "HIPAA penalties"\n\n'
            'Reply with only: {"route": "chat" or "search", "query": "..."}')),
    ]

    resp = None
    try:
        out = llm.with_structured_output(ROUTE_SCHEMA, include_raw=True).invoke(prompt)
        decision, resp = out.get("parsed"), out.get("raw")
        if isinstance(decision, dict) and decision.get("route") in ("chat", "search"):
            query = str(decision.get("query") or "").strip()
            return decision["route"], (query or question), resp
    except Exception:
        resp = None # this model/provider can't do structured output; ask for text

    if resp is None:
        resp = llm.invoke(prompt)
    text = message_text(resp)
    found = re.search(r'"route"\s*:\s*"(chat|search)"', text, re.IGNORECASE)
    if found:
        query = re.search(r'"query"\s*:\s*"([^"]*)"', text)
        route = found.group(1).lower()
        return route, ((query.group(1).strip() if query else "") or question), resp
    label = (re.match(r"^\W*(chat|search)\b\s*[:\-]?\s*(.*)", text, re.IGNORECASE)  # starts with it
             or re.search(r"\b(CHAT|SEARCH)\b\s*[:\-]?\s*(.*)", text))           # or an explicit label
    if label and label.group(1).lower() == "chat":
        return "chat", question, resp
    rest = (label.group(2).splitlines() or [""])[0] if label else "" # bare "SEARCH" has no query
    query = rest.strip().strip('"').strip()

    return "search", (query or question), resp


# FUNCTION 52
def chat_reply(llm, history, question):
    """
    Answers a message that needs no document search (small talk, questions
    about the assistant or the conversation), describing honestly what the app
    does, without citations. It's told which documents are indexed, so it can
    answer "what documents do you have?" instead of guessing.

    Args:
        llm: The chat model to ask.
        history: Earlier (question, answer) pairs, oldest first, or None.
        question: The user's latest message.

    Returns:
        The model's reply (an AIMessage).
    """

    try:
        names = sorted((n for n in load_manifest() if (PDF_PATH / n).exists()), key=str.lower)
    except Exception:
        names = [] # unreadable manifest: just don't list documents
    if scope():
        names = [n for n in names if n in set(scope())] # this chat asks within chosen documents only
    if names:
        shown = "; ".join(names[:40]) + (f"; and {len(names) - 40} more" if len(names) > 40 else "")
        library = (f" The user's indexed documents are: {shown}. If asked which documents "
                   "you have, list them; you can answer questions about their contents.")
    else:
        library = " No documents are indexed yet; if relevant, suggest adding PDFs on the Documents page."

    return generate(llm, [
        SystemMessage(content=(
            "You are DocuRAG, an assistant that answers questions using only the "
            "user's own PDF documents, citing the passages it used. You do not answer "
            "from general knowledge. This message needs no document search: reply "
            "briefly and naturally, using the conversation so far if relevant. If asked "
            "what you can do, or whether you can go beyond the documents, explain that "
            "you answer only from their documents and invite a question about them. "
            "Do not use citations." + library)),
        *history_messages(history),
        HumanMessage(content=question),
    ])


# FUNCTION 53
def join_soft_breaks(text):
    """
    Rejoins the line breaks a PDF puts at the end of every printed line, so the
    sentence-aware splitter sees whole sentences. Blank lines (paragraphs) stay,
    and a word hyphenated across lines keeps its hyphen.

    Args:
        text: One page's extracted text.

    Returns:
        The text with single line breaks turned into spaces.
    """

    text = re.sub(r"-[ \t]*\n(?=\w)", "-", text or "")
    text = re.sub(r"[ \t]*\n(?!\n)[ \t]*", " ", text)

    return re.sub(r"[ \t]{2,}", " ", text).strip()


# FUNCTION 54
def chunking_settings():
    """
    The settings an index depends on, as one comparable dict: chunking and the
    embedding model (vectors from different models can't be mixed).

    Returns:
        A dict with strategy, size, overlap, headers, and embedding.
    """

    return {"strategy": CHUNK_STRATEGY, "size": CHUNK_SIZE, "overlap": CHUNK_OVERLAP, "headers": CHUNK_HEADERS,
            "embedding": f"{EMBEDDING_BACKEND.lower()}:{EMBEDDING_MODEL}"}


# FUNCTION 55
def load_chunking():
    """
    The chunking settings the index was built with, saved next to the index.

    Returns:
        The saved dict, or None if nothing was saved (or it's unreadable).
    """

    try:
        return json.loads((CHROMA_PATH / CHUNKING_FILE).read_text(encoding="utf-8"))
    except Exception:
        return None


# FUNCTION 56
def save_chunking():
    """Records the current chunking settings next to the index."""

    CHROMA_PATH.mkdir(parents=True, exist_ok=True)
    (CHROMA_PATH / CHUNKING_FILE).write_text(json.dumps(chunking_settings()), encoding="utf-8")


# FUNCTION 57
def reset_index():
    """
    Empties the index so the next ingest re-adds every PDF: deletes the Chroma
    collection, blanks every manifest fingerprint (keeping when each file was
    first added, and dropping files that are gone), and forgets the saved
    chunking settings. The PDFs themselves are untouched.
    """

    if CHROMA_PATH.exists():
        try:
            chromadb.PersistentClient(path=str(CHROMA_PATH)).delete_collection(COLLECTION_NAME)
        except Exception:
            pass # no collection yet
    keep = {}
    for name, entry in load_manifest().items():
        if (PDF_PATH / name).is_file():
            keep[name] = {"sha256": None, **{k: entry[k] for k in ("added_at", "password_protected") if k in entry}}
    save_manifest(keep)
    (CHROMA_PATH / CHUNKING_FILE).unlink(missing_ok=True)


# FUNCTION 58
def freeform_answer(query: str, llm_kwargs=None, with_meta: bool = False, history=None, instructions=None):
    """
    Answers from the model's own knowledge (Freeform mode): no search, no
    citations, and the user's files aren't used.

    Args:
        query: The user's question.
        llm_kwargs: Provider/model override, or None for the default.
        with_meta: Also return the model's reported name and token counts.
        history: Optional earlier (question, answer) pairs, oldest first.

    Returns:
        Like answer_with_citations: (answer, [], []) or, with meta, (answer, [], [], meta).
    """

    llm = build_llm(**(llm_kwargs or {}))
    report("write", freeform=True)
    t0 = time.perf_counter()
    resp = generate(llm, [
        SystemMessage(content=compose_instructions(FREEFORM_INSTRUCTIONS, instructions, can_replace=False)[0]),
        *history_messages(history),
        HumanMessage(content=query),
    ])
    generate_ms = _ms_since(t0)
    report("write", "done", ms=generate_ms)
    answer = re.sub(r"\s*\[\d+\]", "", clean_answer(message_text(resp))).strip() # no citations in Freeform mode

    if with_meta:
        meta = response_meta([resp])
        meta.update(search_query=None, route=None, timings={"generate_ms": generate_ms},
                    instructions=compose_instructions(FREEFORM_INSTRUCTIONS, instructions, can_replace=False)[1])
        return answer, [], [], meta

    return answer, [], []


# CLASS 3
class PasswordRequired(Exception):
    """A PDF that can't be opened without its password."""


# FUNCTION 59
def _now_iso():
    """The current time in UTC, ISO 8601 to the second (stored, never shown unless asked)."""

    return datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds")


# FUNCTION 60
def _ms_since(t0):
    """Milliseconds since a time.perf_counter() reading, rounded."""

    return round((time.perf_counter() - t0) * 1000)


# FUNCTION 61
def document_files():
    """
    The documents in PDF_PATH: PDFs and supported images, sorted by name.

    Returns:
        A list of Paths.
    """

    if not PDF_PATH.exists():
        return []

    return sorted((p for p in PDF_PATH.iterdir() if p.is_file() and p.suffix.lower() in DOC_EXTENSIONS),
                  key=lambda p: p.name.lower())


# FUNCTION 62
def is_image(path):
    """Whether a file is one of the supported image types (read with OCR)."""

    return Path(path).suffix.lower() in IMAGE_EXTENSIONS


# FUNCTION 63
def ocr_available():
    """
    Whether OCR can run: OCR isn't turned off and the OCR packages are installed.

    Returns:
        True or False.
    """

    if OCR_MODE == "off":
        return False
    try:
        import pypdfium2  # noqa: F401
        import rapidocr  # noqa: F401
    except ImportError:
        return False

    return True


# FUNCTION 64
def ocr_lines_in_order(boxes, texts, width):
    """
    Puts OCR'd lines in reading order. OCR reads straight across a page, which
    interleaves two-column text, so lines in a two-column region are read left
    column first, then right; lines spanning both columns (titles) stay in place.

    Args:
        boxes: Each line's corner points [(x, y), ...].
        texts: Each line's text.
        width: The page image's width in pixels.

    Returns:
        The texts in reading order.
    """

    items = []
    for box, text in zip(boxes, texts):
        xs, ys = [float(p[0]) for p in box], [float(p[1]) for p in box]
        items.append((min(xs), min(ys), max(xs), text))
    lo, hi = width * 0.45, width * 0.55
    rows = sorted(items, key=lambda i: (i[1], i[0]))
    if sum(1 for i in items if i[2] <= hi) < 5 or sum(1 for i in items if i[0] >= lo) < 5:
        return [i[3] for i in rows]                              # single column

    ordered, block = [], []
    for item in rows:
        if item[0] < lo and item[2] > hi:                        # spans both columns
            ordered += [i[3] for i in sorted(block, key=lambda i: (i[0] >= lo, i[1]))]
            block = []
            ordered.append(item[3])
        else:
            block.append(item)
    ordered += [i[3] for i in sorted(block, key=lambda i: (i[0] >= lo, i[1]))]

    return ordered


# FUNCTION 65
def ocr_image(image):
    """
    Reads the text in an image with the bundled offline OCR models.

    Args:
        image: A PIL image.

    Returns:
        The text, one line per OCR'd line, in reading order.
    """

    global _OCR_ENGINE
    if _OCR_ENGINE is None:
        from rapidocr import RapidOCR
        # Its constructor sets its logger from its own config (INFO by default), so
        # ask for warnings only through that config: model loading stays quiet.
        _OCR_ENGINE = RapidOCR(params={"Global.log_level": "warning"})
    result = _OCR_ENGINE(image)
    texts = list(result.txts or [])
    boxes = result.boxes if result.boxes is not None else []

    return "\n".join(ocr_lines_in_order(boxes, texts, image.width))


# FUNCTION 66
def pdf_lock_state(path, password=""):
    """
    How a PDF is protected: "none", "open" (encrypted, but opens without a
    password, e.g. copy-protected), or "locked" (the given password doesn't open it).

    Args:
        path: The PDF.
        password: A password to try ("" for none).

    Returns:
        "none", "open", or "locked".
    """

    from pypdf import PdfReader
    reader = PdfReader(str(path))
    if not reader.is_encrypted:
        return "none"
    try:
        return "open" if reader.decrypt(password or "") else "locked"
    except Exception:
        return "locked"


# FUNCTION 67
def is_text(path):
    """Whether a document is a plain text or Markdown file."""

    return Path(path).suffix.lower() in TEXT_EXTENSIONS


# FUNCTION 68
def read_text(data):
    """
    Decodes a text file's bytes: UTF-16 when it says so (a byte-order mark),
    otherwise UTF-8, falling back to Windows-1252 for older files. Line endings
    become "\n".
    """

    if data.startswith((b"\xff\xfe", b"\xfe\xff")):
        text = data.decode("utf-16")
    else:
        try:
            text = data.decode("utf-8-sig")
        except UnicodeDecodeError:
            text = data.decode("cp1252", errors="replace")

    return text.replace("\r\n", "\n").replace("\r", "\n")


# FUNCTION 69
def chunk_text_file(doc, separators, keep):
    """
    Splits a text or Markdown file and tags each chunk with the line it starts
    on and, in Markdown, the heading it sits under (headings inside code blocks
    don't count). Markdown is split at headings first, so chunks tend to stay
    within one section.

    Args:
        doc: The file as one Document (metadata["kind"] is "text" or "markdown").
        separators, keep: The chunking strategy's split markers, as in load_and_chunk.

    Returns:
        The chunk Documents.
    """

    text = doc.page_content
    kind = doc.metadata.get("kind")
    markdown = kind in ("markdown", "html", "word")           # web pages and Word files become headings and paragraphs
    if markdown:
        separators = ["\n# ", "\n## ", "\n### ", "\n#### "] + separators
    splitter = RecursiveCharacterTextSplitter(chunk_size=CHUNK_SIZE, chunk_overlap=CHUNK_OVERLAP, length_function=len,
                                              separators=separators, keep_separator=keep, add_start_index=True)
    headings = []
    if markdown:
        fenced, inside = [], None                            # character ranges of code blocks
        for m in FENCE.finditer(text):
            if inside is None:
                inside = m.start()
            else:
                fenced.append((inside, m.end()))
                inside = None
        headings = [(m.start(), m.group(2).strip()[:80]) for m in HEADING.finditer(text)
                    if not any(a <= m.start() < b for a, b in fenced)]
    paragraphs = []                                          # where each non-heading paragraph starts
    if kind in ("html", "word"):
        for m in re.finditer(r"(?:^|\n\n)(?=\S)", text):
            if not text.startswith("#", m.end()):
                paragraphs.append(m.end())
    chunks = splitter.split_documents([doc])
    for c in chunks:
        start = max(0, c.metadata.pop("start_index", 0))
        start += len(c.page_content) - len(c.page_content.lstrip())   # its first visible character
        c.metadata["line"] = text.count("\n", 0, start) + 1
        above = [title for pos, title in headings if pos <= start]
        if above:
            c.metadata["section"] = above[-1]
        if kind in ("html", "word"):                          # lines mean nothing here; paragraphs do
            c.metadata.pop("line", None)
            before = sum(1 for p in paragraphs if p < start)
            c.metadata["paragraph"] = before + 1

    return chunks


# FUNCTION 70
def is_structured(path):
    """Whether a document is a web page (.html) or a Word file (.docx)."""

    return Path(path).suffix.lower() in HTML_EXTENSIONS + WORD_EXTENSIONS


# FUNCTION 71
def html_to_text(markup):
    """
    A web page's readable text as headings ("# Title") and paragraphs: scripts,
    styles, menus, headers, footers, and forms are dropped, and when the page
    marks its main content (<main> or <article>), only that is kept.
    """

    from html.parser import HTMLParser

    skip = {"script", "style", "noscript", "template", "svg", "nav", "header", "footer", "aside", "form", "button", "iframe", "select"}
    blocks_tags = {"p", "div", "li", "section", "blockquote", "pre", "dd", "dt", "figcaption", "caption", "br", "hr"}
    only_main = re.search(r"<(main|article)\b", markup, re.I) is not None

    class Reader(HTMLParser):
        def __init__(self):
            super().__init__(convert_charrefs=True)
            self.blocks, self.buf, self.skipping, self.inside, self.heading, self.row = [], [], 0, 0, 0, None

        def flush(self):
            text = re.sub(r"\s+", " ", "".join(self.buf)).strip()
            self.buf = []
            if text:
                self.blocks.append(("#" * self.heading + " " + text) if self.heading else text)

        def handle_starttag(self, tag, attrs):
            if tag in skip:
                self.skipping += 1
            elif tag in ("main", "article"):
                self.inside += 1
            elif re.fullmatch(r"h[1-6]", tag):
                self.flush()
                self.heading = int(tag[1])
            elif tag == "tr":
                self.flush()
                self.row = []
            elif tag in ("td", "th") and self.row is not None:
                self.flush()
            elif tag in blocks_tags:
                self.flush()

        def handle_endtag(self, tag):
            if tag in skip:
                self.skipping = max(0, self.skipping - 1)
            elif tag in ("main", "article"):
                self.flush()
                self.inside = max(0, self.inside - 1)
            elif re.fullmatch(r"h[1-6]", tag):
                self.flush()
                self.heading = 0
            elif tag in ("td", "th") and self.row is not None:
                self.row.append(re.sub(r"\s+", " ", "".join(self.buf)).strip())
                self.buf = []
            elif tag == "tr" and self.row is not None:
                cells = [c for c in self.row if c]
                if cells:
                    self.blocks.append(" | ".join(cells))
                self.row = None
            elif tag in blocks_tags:
                self.flush()

        def handle_data(self, data):
            if self.skipping or (only_main and not self.inside):
                return
            self.buf.append(data)

    r = Reader()
    r.feed(markup)
    r.flush()

    return "\n\n".join(r.blocks)


# FUNCTION 72
def docx_to_text(path):
    """
    A Word file's text as headings ("# Title", from Word's heading styles),
    paragraphs, list items ("- item"), and tables (one row per line, "a | b").
    Read straight from the file's XML; older .doc files aren't supported.
    """

    import zipfile
    import xml.etree.ElementTree as ET

    w = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
    with zipfile.ZipFile(path) as z:
        root = ET.fromstring(z.read("word/document.xml"))

    def runs(p):
        out = []
        for node in p.iter():
            if node.tag == w + "t":
                out.append(node.text or "")
            elif node.tag == w + "tab":
                out.append(" ")
            elif node.tag in (w + "br", w + "cr"):
                out.append(" ")
        return re.sub(r"\s+", " ", "".join(out)).strip()

    blocks = []
    body = root.find(w + "body")
    for el in (body if body is not None else []):
        if el.tag == w + "p":
            text = runs(el)
            if not text:
                continue
            style = el.find(f"{w}pPr/{w}pStyle")
            name = (style.get(w + "val") if style is not None else "") or ""
            level = 1 if name.lower() == "title" else int(m.group(1)) if (m := re.fullmatch(r"(?i)heading(\d)", name)) else 0
            if level:
                blocks.append("#" * min(level, 6) + " " + text)
            elif el.find(f"{w}pPr/{w}numPr") is not None:
                blocks.append("- " + text)
            else:
                blocks.append(text)
        elif el.tag == w + "tbl":
            for tr in el.iter(w + "tr"):
                cells = [" ".join(runs(p) for p in tc.iter(w + "p")).strip() for tc in tr.iter(w + "tc")]
                cells = [c for c in cells if c]
                if cells:
                    blocks.append(" | ".join(cells))

    return "\n\n".join(blocks)


# FUNCTION 73
def load_document(path, password=None):
    """
    Loads one document as pages. PDFs use their text layer; pages with almost no
    text (scans) are rendered and read with OCR. Images are read with OCR as a
    single page. OCR'd pages are tagged with metadata["ocr"] = True. A text or
    Markdown file is one Document with metadata["kind"], split by lines later.

    Args:
        path: The document's Path.
        password: The PDF's password, if it has one.

    Returns:
        A list of page Documents (empty if nothing could be read).

    Raises:
        PasswordRequired: If the PDF needs a password that wasn't given (or is wrong).
        RuntimeError: If it's an image and OCR isn't available.
    """

    path = Path(path)
    if is_structured(path):                                  # web pages and Word files: headings and paragraphs
        if path.suffix.lower() in WORD_EXTENSIONS:
            text, kind = docx_to_text(path), "word"
        else:
            text, kind = html_to_text(read_text(path.read_bytes())), "html"
        return [Document(page_content=text, metadata={"source": path.name, "kind": kind})] if text.strip() else []
    if is_text(path):                                        # one "page": the whole file, with lines
        text = read_text(path.read_bytes())
        kind = "text" if path.suffix.lower() == ".txt" else "markdown"
        return [Document(page_content=text, metadata={"source": path.name, "kind": kind})] if text.strip() else []
    if is_image(path):
        if not ocr_available():
            raise RuntimeError("images are read with OCR, which is turned off or not installed")
        from PIL import Image
        with Image.open(path) as im:
            text = ocr_image(im.convert("RGB"))
        return [Document(page_content=text, metadata={"source": path.name, "page": 0, "ocr": True})] if text.strip() else []

    state = pdf_lock_state(path, password or "")
    if state == "locked":
        raise PasswordRequired(path.name)
    pages = PyPDFLoader(str(path), password=(password or "") if state != "none" else None).load()
    sparse = [i for i, d in enumerate(pages) if len(d.page_content.strip()) < OCR_MIN_CHARS]
    if sparse and ocr_available():
        import pypdfium2
        pdf = pypdfium2.PdfDocument(str(path), password=password or None)
        try:
            for i in sparse:
                text = ocr_image(pdf[i].render(scale=OCR_DPI / 72).to_pil())
                if text.strip():
                    pages[i].page_content = text
                    pages[i].metadata["ocr"] = True
        finally:
            pdf.close()

    return pages


# FUNCTION 74
def index_locked_document(name, password):
    """
    Indexes a password-protected PDF with its password. The password is used
    once and never stored; the manifest records only that the file needed one,
    so a later rebuild shows it as locked again instead of dropping it silently.

    Args:
        name: The PDF's file name in PDF_PATH.
        password: Its password.

    Returns:
        No. of chunks added.

    Raises:
        FileNotFoundError: If there's no such file.
        ValueError: If the password is wrong or no text could be read.
    """

    path = PDF_PATH / name
    if not path.is_file():
        raise FileNotFoundError(name)
    if pdf_lock_state(path, password) == "locked":
        raise ValueError("That password doesn't open this PDF.")
    chunks, _names = load_and_chunk([path], {name: password})
    if not chunks:
        raise ValueError("No text could be read from this PDF.")

    remove_chunks(name)
    get_vectordb(build_embeddings()).add_documents(chunks)
    manifest = load_manifest()
    now = _now_iso()
    manifest[name] = {"sha256": sha256_file(path), "password_protected": True,
                      "added_at": (manifest.get(name) or {}).get("added_at") or now, "indexed_at": now}
    save_manifest(manifest)
    save_chunking()

    return len(chunks)


# ___ SECTION 5: CLI HELPERS & MAIN ___
# FUNCTION 75
def print_retrieval_preview(docs, limit_chars: int = 200):
    """
    Prints a short, truncated preview of retrieved chunks (mainly for CLI debugging aid).

    Args:
        docs: Retrieved chunk Documents to preview.
        limit_chars: Max characters of each chunk to show (default: 200).
    """

    print("\nRETRIEVAL RESULTS (top-k chunks)")
    for i, doc in enumerate(docs, start=1):
        src = doc.metadata.get("source", "unknown")
        snippet = (doc.page_content or "").strip().replace("\n", " ")
        snippet = snippet[:limit_chars] + ("..." if len(snippet) > limit_chars else "")
        print(f"\n{i}) source={src}, {display_location(doc.metadata)}\n   {snippet}")


# MAIN FUNCTION
def main():
    """Runs a full pass: ingests PDFs, previews retrieval, and prints a cited answer."""

    added = add_new_pdfs_if_needed()
    print(f"Addition result: added_chunks={added}")

    # retrieval test
    query = os.environ.get(
        "QUERY",
        "What are the key considerations when setting up a trust for estate planning?"
    )
    top_k = int(os.environ.get("TOP_K", "5"))

    docs = retrieve_top_k(query, top_k)
    print_retrieval_preview(docs)

    # retrievalQA with citations
    answer, citations, _ = answer_with_citations(query, top_k)

    print("\nANSWER \n")
    print(answer)

    print("\nDOCUMENTS USED (INDEXED)")
    for i, c in citations:
        print(f"- [{i}], {c}")


if __name__ == "__main__":
    main()
########################################################################

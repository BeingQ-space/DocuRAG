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
REST API for the DocuRAG pipeline.

Exposes DocuRAG's retrieval and answering functions over HTTP,
allowing other programs to query the document index.

P.S. File contains 3 sections, 23 classes, and 66 functions.
"""


import asyncio
from pathlib import Path
import hashlib
import contextlib
import importlib.util
import json
import os
import queue
import threading
import time
from typing import Dict, List, Literal, Optional
from urllib.parse import quote

from fastapi import Depends, FastAPI, File, HTTPException, Query, Request, Response, Security, UploadFile  # framework and helpers
from fastapi.encoders import jsonable_encoder
from fastapi.responses import StreamingResponse
from fastapi.middleware.cors import CORSMiddleware  # allow the frontend origin
from fastapi.middleware.trustedhost import TrustedHostMiddleware  # refuse requests for other host names
from fastapi.security import APIKeyHeader
from pydantic import BaseModel, Field  # request/response validation

from ..core import access, agent, cache, export, keys, library, metadata, models, network, protect, stats, viewer
from ..core import pipeline as rag


########################################################################
# ___ SECTION 1: SCHEMAS ___
# CLASS 1
class HistoryTurn(BaseModel):
    """One earlier question and its answer, from the same conversation branch."""

    question: str
    answer: str
    freeform: bool = False # answered in Freeform mode: labeled as such when passed to the model
    files: List[str] = Field([], max_length=50) # files attached to that question


# CLASS 1a
class Attachment(BaseModel):
    """A file attached to the question being asked, and whether it was already in the library."""

    name: str = Field(..., max_length=300)
    status: Optional[Literal["new", "same", "changed"]] = None


# CLASS 2
# CLASS 3
class Instructions(BaseModel):
    """The user's own instructions (Settings > Answers): added to DocuRAG's, or replacing them."""

    mode: Literal["add", "replace"] = "add"
    text: str = Field("", max_length=4000)


# CLASS 4
class AskRequest(BaseModel):
    """Body for POST/ask."""
    attachments: List[Attachment] = Field([], max_length=50) # files attached to this question
    instructions: Optional[Instructions] = None # the user's own, from Settings > Answers
    think: Optional[bool] = None # let a thinking model think first (Ollama); None uses OLLAMA_THINK
    stream_text: bool = True # /ask/stream: send the answer as it's written, piece by piece
    sources: Optional[List[str]] = Field(
        None, max_length=500,
        description="Ask within these documents only (a collection, or files you picked). "
                    "Leave it out to search the whole library.",
        )

    question: str = Field(..., min_length=1, description="The question to answer.")
    top_k: int = Field(5, ge=1, le=10, description="Passages to retrieve.")
    mode: Literal["single_pass", "agentic", "freeform"] = Field(
        "single_pass", description="Fixed retrieval, let the model decide when to search, or "
        "freeform: answer from the model's own knowledge, without your files."
    )
    provider: Optional[str] = Field(
        None,
        description="LLM provider override. Remove line to use server default.", 
        examples=["anthropic"],
        )
    model: Optional[str] = Field(
        None, 
        description="Model name override. Remove line to use server default.", 
        examples=["claude-sonnet-5"],
        )
    route: bool = Field(
        True,
        description="Single-pass only: answer small talk and questions about the assistant without a search.",
        )
    history: List[HistoryTurn] = Field(
        default_factory=list,
        max_length=20,
        description="Earlier question/answer pairs from this conversation branch, oldest first.",
        )


# CLASS 5
class Citation(BaseModel):
    """One numbered source reference."""

    index: int
    label: str


# CLASS 6
class Passage(BaseModel):
    """One retrieved passage with its provennace."""

    index: int
    source: str
    page: str
    location: str = ""               # "page 4", or "line 12" (and its section) in a text file
    text: str
    distance: Optional[float] = None # similarity distance from the question (lower = closer)
    ocr: bool = False                # read with OCR (a scanned page or an image)
    found_by: Optional[str] = None   # hybrid search: "meaning", "keywords", or "both"
    rerank_score: Optional[float] = None # reranker relevance (higher = closer), when a reranker is set


# CLASS 7
class TraceStep(BaseModel):
    """One decision the agent made."""

    step: int
    type: str
    tool: Optional[str] = None
    query: Optional[str] = None
    k: Optional[int] = None
    ms: Optional[int] = None         # how long this search (or the final answer) took
    decide_ms: Optional[int] = None  # how long the model took to decide on this step
    results: Optional[int] = None    # passages this search returned
    new: Optional[int] = None        # of those, passages not seen in earlier searches


# CLASS 8
class AskResponse(BaseModel):
    """Body returned by POST /ask."""

    answer: str
    mode: str
    provider: str
    model: str
    citations: List[Citation]
    passages: List[Passage]
    trace: List[TraceStep] = [] # empty in single-pass mode
    reported_model: Optional[str] = None # as reported by the provider's own response
    input_tokens: Optional[int] = None
    output_tokens: Optional[int] = None
    load_seconds: Optional[float] = None # Ollama only: time spent loading the model
    search_query: Optional[str] = None # single-pass follow-ups: the rewritten search query
    route: Optional[str] = None # single-pass with routing: "chat" (no search) or "search"
    planner_reply: Optional[str] = None # the routing planner's raw reply, for transparency
    instructions: Optional[str] = None # "default", "added", or "replaced"
    timings: Optional[Dict[str, int]] = None # milliseconds per stage: route, rewrite, retrieve, generate
    notes: List[str] = Field(default_factory=list) # what DocuRAG corrected along the way (shown in the Trace)



# CLASS 9
class UnlockRequest(BaseModel):
    """Body for POST /documents/{name}/unlock. The password is used once, never stored."""

    password: str = Field(..., min_length=1)


# CLASS 10
class CacheClearRequest(BaseModel):
    """Body for POST /cache/clear."""

    items: List[str] = Field(..., min_length=1, description="Caches to clear, by key from GET /cache.")


# CLASS 11
class ProtectRequest(BaseModel):
    """Body for the protect endpoints. Passwords are used once, never stored or logged."""

    password: str = Field(..., min_length=1, max_length=128)
    current_password: Optional[str] = Field(None, max_length=128) # needed if the PDF already has one


# CLASS 12
class ExportMessage(BaseModel):
    """One message of a chat being exported."""

    role: Literal["user", "assistant", "error"]
    content: str = Field("", max_length=200_000)
    citations: List[Citation] = []
    model: Optional[str] = None     # the model that answered, as shown in the chat
    freeform: bool = False          # answered in Freeform mode
    when: Optional[str] = Field(None, max_length=80) # when it was sent, already written as the user's settings say
    files: List[str] = Field([], max_length=50)      # files added from the chat just before a question


# CLASS 13
class ExportRequest(BaseModel):
    """Body for POST /export/pdf: the chat as shown on screen."""

    title: str = Field("Chat", max_length=300)
    messages: List[ExportMessage] = Field(..., min_length=1, max_length=2000)
    exported: Optional[str] = Field(None, max_length=80) # when it was exported, written by the browser; only if the user chose times in exports

# CLASS 13b
class CheckFile(BaseModel):
    """A file about to be added: its name and SHA-256, worked out in the browser."""

    name: str = Field(..., max_length=300)
    sha256: str = Field(..., pattern=r"^[0-9a-f]{64}$")


# CLASS 13c
class CheckRequest(BaseModel):
    """Body for POST /documents/check."""

    files: List[CheckFile] = Field(..., min_length=1, max_length=100)


# CLASS 14
class ViewRequest(BaseModel):
    """Body for POST /documents/{name}/view."""

    page: Optional[int] = Field(None, ge=1, description="The page readers see (PDFs).")
    text: str = Field("", max_length=20_000, description="The passage to mark.")
    password: Optional[str] = Field(None, max_length=1000, description="A PDF's password, for this view only.")


########################################################################
# ___ SECTON 2: HELPERS ___
# FUNCTION 1
def _to_passages(docs):
    """
    Converts retrieved documents into API response objects.

    Args:
        docs: LangChain Document objects from retrieval.
    
    Returns:
        A list of Passage models, numbered to match the citation markers.
    """

    return [
        Passage(
            index=i + 1,
            source=str(d.metadata.get("source", "unknown")),
            page=str(rag.display_page(d.metadata)),
            location=rag.display_location(d.metadata),
            text=(d.page_content or "").strip(),
            distance=d.metadata.get("distance"),
            ocr=bool(d.metadata.get("ocr")),
            found_by=d.metadata.get("found_by"),
            rerank_score=d.metadata.get("rerank_score"),
        )
        for i, d in enumerate(docs)
    ]


# FUNCTION 2
def _to_trace(trace):
    """
    Flattens agent trace dictionaries into API response objects.

    Args:
        trace: Step dicitonaries from answer_with_agent.
    
    Returns:
        A list of TraceStep models.
    """

    steps = []
    for t in trace or []:
        args = t.get("args", {}) or {}
        steps.append(
            TraceStep(
                step=t.get("step", 0),
                type=t.get("type", "unknown"),
                tool=t.get("tool"),
                query=args.get("query"),
                k=args.get("k"),
                ms=t.get("ms"),
                decide_ms=t.get("decide_ms"),
                results=t.get("results"),
                new=t.get("new"),
            )
        )
    
    return steps


# FUNCTION 3
def _llm_kwargs(req):
    """
    Builds the provider override dicitonary from a request.

    Args:
        req: An AskRequest.
    
    Returns:
        A dictionary for build_llm, or None to use defaults.
    """

    kwargs = {}
    if req.provider:
        kwargs["provider"] = req.provider
    if req.model:
        kwargs["model"] = req.model
    if req.think is not None:
        kwargs["think"] = req.think # Settings > Models & keys: let thinking models think

    return kwargs or None # None will use environment defaults


########################################################################
# ___ SECTON 3: APP & ENDPOINTS ___

KEY_HEADER = APIKeyHeader(name=access.HEADER, auto_error=False, description="DocuRAG's access key (.docurag/api-key)")
OPEN_PATHS = {"/health"}                          # answers nothing personal; the launcher waits on it


# FUNCTION 4
def require_key(request: Request, given: Optional[str] = Security(KEY_HEADER)):
    """
    Refuses any request without DocuRAG's access key (see core/access.py), so other
    programs and accounts on this machine can't read your documents or activity.
    """

    if request.url.path in OPEN_PATHS or access.matches(given):
        return
    network.record("incoming", "refused", host=(request.client.host if request.client else None),
                   purpose="Request without DocuRAG's access key refused",
                   detail={"from": request.client.host if request.client else "", "path": request.url.path})
    raise HTTPException(status_code=401, detail="DocuRAG's access key is missing or wrong. Open DocuRAG from the "
                        "link the launcher printed, or run: uv run python -m docurag.core.access")


# FUNCTION 5
@contextlib.asynccontextmanager
async def _lifespan(app_):
    """At start: files limited to your account, and the access key ready for the launcher."""

    access.lock_down()
    access.key()
    from .. import desktop
    desktop.announce_ready()                          # the desktop app waits for this line
    yield


app = FastAPI(
    title="DocuRAG API",
    description="Ask questions against an indexded PDF corpus and get cited answers. Every request needs "
                "DocuRAG's access key in the X-DocuRAG-Key header (Authorize, above).",
    version="0.1.0",
    dependencies=[Depends(require_key)],
    lifespan=_lifespan,
)

POLL_SECONDS = 0.02 # how often the streaming response looks for the next event

# Key-based providers the model picker can offer:
# (provider key, LangChain package it needs, API key variable it reads)
KEYED_PROVIDERS = [
    ("anthropic", "langchain_anthropic", "ANTHROPIC_API_KEY"),
    ("openai", "langchain_openai", "OPENAI_API_KEY"),
    ("google", "langchain_google_genai", "GOOGLE_API_KEY"),
    ("mistral", "langchain_mistralai", "MISTRAL_API_KEY"),
    ("groq", "langchain_groq", "GROQ_API_KEY"),
]

# Only requests addressed to this machine by name: a web page can't reach the API
# through a look-alike host name (DNS rebinding). Add names in DOCURAG_ALLOWED_HOSTS.
ALLOWED_HOSTS = ["localhost", "127.0.0.1", "::1", "[::1]"] + [
    h.strip() for h in os.environ.get("DOCURAG_ALLOWED_HOSTS", "").split(",") if h.strip()]
app.add_middleware(TrustedHostMiddleware, allowed_hosts=ALLOWED_HOSTS)


# CLASS 15
class IncomingLog:
    """ASGI middleware: records requests refused for a foreign host name, and requests from other addresses."""

    def __init__(self, app_):
        self.app = app_

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http":
            headers = dict(scope.get("headers") or [])
            host = headers.get(b"host", b"").decode("latin-1").rsplit(":", 1)[0].strip("[]")
            client = (scope.get("client") or ("", 0))[0]
            if host and host not in [h.strip("[]") for h in ALLOWED_HOSTS]:
                network.record("incoming", "refused", host=host, purpose=f"Request for {host} refused: not this machine's name",
                               detail={"from": client, "path": scope.get("path")})
            elif client and not network.is_local(client) and client != "testclient":
                network.record("incoming", "allowed", host=client, purpose="Request from another address (for example Docker's network)",
                               detail={"path": scope.get("path")})
        await self.app(scope, receive, send)



app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000", "http://127.0.0.1:3000",   # the web app in a browser
                   "tauri://localhost", "http://tauri.localhost", "https://tauri.localhost"],  # the desktop app (macOS/Linux, Windows)
    allow_methods=["*"],
    allow_headers=["*"],
)
app.add_middleware(IncomingLog)    # outermost: sees refused requests too


# FUNCTION 6
@app.get("/health")
def health():
    """Liveness check and index status."""

    return {
        "status": "ok",
        "index_ready": rag.chroma_collection_is_nonempty(),
    }


# FUNCTION 7
@app.get("/documents")
def list_documents(with_dates: bool = False):
    """
    Lists the PDFs currently available to the index.

    Returns:
        The file names in the PDF folder (count, documents), plus "files":
        every known PDF with its index status and chunk count.
    """
    
    files = library.list_documents(with_dates=with_dates)
    names = [f["name"] for f in files if f["status"] != "missing"]

    return {"count": len(names), "documents": names, "files": files}


# FUNCTION 8
@app.post("/ask", response_model=AskResponse)
def ask(req: AskRequest):
    """
    Answers a question from the indexed documents, with citations, or in
    Freeform mode from the model's own knowledge (no search, no citations).

    Args:
        req: The validated request body.
    
    Returns: 
        An AskResponse with the answer, citations, passages, and (in agentic 
        mode) the sequence of decisions the model made.

    Raises:
        HTTPException: 409 if nothing is indexed (Sourced mode), 500 if answering fails.
    """

    _check_can_answer(req)

    return _answer(req)


# FUNCTION 9
def _check_can_answer(req: AskRequest):
    """Refuses up front what can't be answered: a model that needs internet access when it's off, or an empty index."""

    kwargs = _llm_kwargs(req) or {}
    if rag.needs_internet(kwargs.get("provider"), kwargs.get("base_url")) and not network.internet_allowed():
        raise HTTPException(status_code=409, detail="Internet access is off, and this model needs it. "
                            "Choose a local model, or turn internet access on in Settings > Privacy.")
    host = rag.model_host(kwargs.get("provider"), kwargs.get("base_url"))
    if host and network.why_blocked(host):
        raise HTTPException(status_code=409, detail=f"This model answers from {host}, and {network.why_blocked(host)[0].lower()}"
                            f"{network.why_blocked(host)[1:]} Or choose a local model.")
    if req.mode != "freeform" and not rag.chroma_collection_is_nonempty():
        raise HTTPException(
            status_code=409,
            detail="No documents are indexed. Add PDFs and ingest before asking.",
        )
    if req.mode != "freeform" and req.sources:
        indexed = library.chunk_counts()
        if not any(indexed.get(name) for name in req.sources):
            raise HTTPException(
                status_code=409,
                detail="None of the documents this chat asks within are indexed yet. "
                       "Index them on the Documents page, or widen the chat to your whole library.",
            )


# FUNCTION 10
def _answer(req: AskRequest) -> "AskResponse":
    """Answers a question that passed _check_can_answer (shared by /ask and /ask/stream)."""

    history = [(t.question + rag.attachment_note([{"name": f} for f in t.files]),
                f"{rag.GENERAL_LABEL} {t.answer}" if t.freeform else t.answer) for t in req.history]
    note = rag.attachment_note([a.model_dump() for a in req.attachments])   # so "this file" means something

    mine = req.instructions.model_dump() if req.instructions and req.instructions.text.strip() else None
    used = "default" if not mine else ("replaced" if mine["mode"] == "replace" and req.mode == "single_pass" else "added")
    try:
        with network.tagged(instructions=used), rag.within(req.sources):
            if req.mode == "freeform":
                answer, citations, docs, meta = rag.freeform_answer(
                    req.question + note, _llm_kwargs(req), with_meta=True, history=history, instructions=mine)
                trace = []
            elif req.mode == "agentic":
                answer, citations, docs, trace, meta = agent.answer_with_agent(
                    req.question + note, req.top_k, _llm_kwargs(req), with_meta=True, history=history, instructions=mine
                )
            else:
                answer, citations, docs, meta = rag.answer_with_citations(
                    req.question, req.top_k, _llm_kwargs(req), with_meta=True, history=history,
                    route=req.route, instructions=mine, note=note,
                )
                trace = []
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Answering failed: {e}")
            # convert an internal exception into a proper HTTP error
    
    provider, model = rag.describe_active_model(_llm_kwargs(req))

    return AskResponse(
        answer=answer,
        mode=req.mode,
        provider=provider,
        model=model,
        citations=[Citation(index=i, label=label) for i, label in citations],
        passages=_to_passages(docs),
        trace=_to_trace(trace),
        **meta,
    )


# FUNCTION 11
@app.post("/ingest")
def ingest():
    """
    Indexes any new or changed PDFs in the document directory.

    Returns:
        How many chunks were added and whether the index is now usable.
    """

    try:
        added = rag.add_new_pdfs_if_needed()
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Ingestion failed: {e}")
    
    return {
        "chunks_added": added,
        "index_ready": rag.chroma_collection_is_nonempty(),
    }


# FUNCTION 12
@app.get("/models")
def list_models():
    """
    Lists the LLM providers this server can answer with right now, for the
    frontend's model picker.

    A key-based provider is listed only if its LangChain package is installed,
    and marked available only if its API key is set. Ollama is available when
    its local server answers, and offers the models already pulled.

    Returns:
        The default provider/model and one entry per provider.
    """

    default_provider, default_model = rag.describe_active_model()
    keyed = []
    for provider, package, key_var in KEYED_PROVIDERS:
        if importlib.util.find_spec(package) is None:
            continue # not installed, nothing to offer
        has_key = bool(os.environ.get(key_var))
        online = network.internet_allowed()
        ruled = network.why_blocked(network.PROVIDER_HOSTS.get(provider, "")) if online else None
        keyed.append({
            "provider": provider,
            "available": has_key and online and not ruled,
            "models": [rag.PROVIDER_DEFAULT_MODEL[provider]],
            "note": "Internet access is off" if not online else ("Blocked by your Network rules" if ruled
                                                                 else (None if has_key else f"{key_var} not set")),
            "needs_internet": True,
        })

    try:
        import ollama
        listed = ollama.list()
        items = getattr(listed, "models", None)
        if items is None:
            items = listed.get("models", [])
        names = [
            getattr(m, "model", None) or (m.get("name") if isinstance(m, dict) else None)
            for m in items
        ]
        names = [n for n in names if n]
        local = {
            "provider": "ollama",
            "available": bool(names),
            "models": names,
            "note": None if names else "No local models pulled yet",
        }
    except Exception:
        local = {"provider": "ollama", "available": False, "models": [],
                 "note": "Ollama isn't running"}

    # Anthropic (the tested default) first, then Ollama, then the rest
    providers = keyed[:1] + [local] + keyed[1:] if keyed and keyed[0]["provider"] == "anthropic" \
        else [local] + keyed

    return {
        "default": {"provider": default_provider, "model": default_model},
        "providers": providers,
    }


# FUNCTION 13
@app.get("/stats")
def get_stats():
    """
    System, accelerator, and document-index statistics for the Insights dashboard.

    Returns:
        Sections "system", "accelerators", and "index". A section that fails
        comes back as {"error": ...} instead of failing the whole request.
    """

    out = {}
    for key, collect in (("system", stats.system_stats),
                         ("accelerators", stats.accelerator_stats),
                         ("index", stats.index_stats)):
        try:
            out[key] = collect()
        except Exception as e:
            out[key] = {"error": str(e)}

    return out


# FUNCTION 14
@app.post("/documents/check")
def check_documents(req: CheckRequest):
    """
    Before adding files, says which are already in the library: a file of the
    same name (identical or not), or the same contents under another name, and
    a free name for keeping both. Nothing is saved.

    Returns:
        {"results": [{"name", "exists", "identical", "identical_to": [...], "copy_name"}]}
    """

    manifest = rag.load_manifest()
    out = []
    for f in req.files:
        name = library.safe_document_name(f.name)
        if name is None:
            continue                                  # the upload itself will say why it's refused
        path = rag.PDF_PATH / name
        exists = path.is_file()
        identical = exists and rag.sha256_file(path) == f.sha256
        same_contents = sorted(n for n, m in manifest.items()
                               if n != name and m.get("sha256") == f.sha256 and (rag.PDF_PATH / n).is_file())
        stem, suffix = Path(name).stem, Path(name).suffix
        k = 2
        while (rag.PDF_PATH / f"{stem} ({k}){suffix}").exists():
            k += 1
        out.append({"name": name, "exists": exists, "identical": identical, "identical_to": same_contents,
                    "copy_name": f"{stem} ({k}){suffix}"})

    return {"results": out}


@app.post("/documents")
def upload_documents(files: List[UploadFile] = File(...),
                     strip_metadata: bool = Query(False, description="Remove metadata from each file before it's indexed")):
    """
    Saves uploaded PDFs into the PDF folder and indexes them right away.

    Args:
        files: One or more PDFs, sent as the multipart form field "files".

    Returns:
        Per-file results (indexed, failed, or rejected with a reason, and with
        strip_metadata what was removed), the number of chunks added, and the
        updated document list.
    """

    results, saved, cleaned, before = [], [], {}, {}
    for f in files:
        name = library.safe_document_name(f.filename)
        if name is None:
            results.append({"name": f.filename or "unnamed", "status": "rejected",
                            "reason": "Only PDFs, images (PNG, JPG, TIFF, WebP, BMP), text or Markdown (TXT, MD), web pages (HTML), and Word files (DOCX) are accepted"})
            continue
        existing = rag.PDF_PATH / name
        before[name] = hashlib.sha256(existing.read_bytes()).hexdigest() if existing.is_file() else None
        reason = library.save_document(name, f.file.read(library.MAX_UPLOAD_BYTES + 1))
        if reason:
            results.append({"name": name, "status": "rejected", "reason": reason})
        else:
            saved.append(name)
            if strip_metadata:                        # before indexing, so the index fingerprints the clean file
                cleaned[name] = metadata.strip(rag.PDF_PATH / name)

    try:
        added = rag.add_new_pdfs_if_needed() if saved else 0
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Saved, but indexing failed: {e}")

    counts = library.chunk_counts()
    for name in saved:
        n = counts.get(name, 0)
        if n:
            results.append({"name": name, "status": "indexed", "chunks": n, "reason": None})
        elif not rag.is_image(name) and library._locked(rag.PDF_PATH / name):
            results.append({"name": name, "status": "locked", "chunks": 0,
                            "reason": "Password-protected: unlock it on the Documents page"})
        else:
            hint = "" if rag.ocr_available() else " OCR is off or not installed, so scans and images can't be read."
            results.append({"name": name, "status": "failed", "chunks": 0, "reason": "No text could be read." + hint})

    for r in results:
        old = before.get(r["name"], "absent")
        if r["status"] != "rejected" and old != "absent":   # was it already in the library?
            now = hashlib.sha256((rag.PDF_PATH / r["name"]).read_bytes()).hexdigest()
            r["existing"] = "new" if old is None else "same" if old == now else "changed"
        if r["name"] in cleaned:
            r["metadata"] = {**cleaned[r["name"]], "summary": metadata.describe(cleaned[r["name"]])}

    return {"results": results, "chunks_added": added, "files": library.list_documents()}


# FUNCTION 15
@app.delete("/documents/{name}")
def delete_document(name: str):
    """
    Removes a PDF everywhere: its chunks in the index, its manifest entry, and the file.

    Args:
        name: The PDF's file name.

    Returns:
        How many chunks were removed, whether a file was deleted, and the updated list.

    Raises:
        HTTPException: 400 for an unsafe name, 404 if no such document is known.
    """

    if library.safe_document_name(name) != name:
        raise HTTPException(status_code=400, detail="Not a valid PDF name.")
    if name not in {f["name"] for f in library.list_documents()}:
        raise HTTPException(status_code=404, detail="No such document.")

    return {**library.delete_document(name), "files": library.list_documents()}


# CLASS 16
class CollectionBody(BaseModel):
    """Body for creating, renaming, or changing one collection."""

    documents: List[str] = Field(default_factory=list, max_length=500)
    rename_to: Optional[str] = Field(None, max_length=60)


# FUNCTION 16
@app.get("/collections")
def list_collections():
    """
    The named sets of documents a chat can ask within.

    Returns:
        {"collections": [{"name", "documents", "indexed"}]}
    """

    return {"collections": library.list_collections()}


# FUNCTION 17
@app.put("/collections/{name}")
def save_collection(name: str, body: CollectionBody):
    """
    Creates a collection, replaces the documents in one, or renames it.

    Raises:
        HTTPException: 400 for an empty name or one that is already taken.
    """

    try:
        return library.save_collection(name, body.documents, body.rename_to)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


# FUNCTION 18
@app.delete("/collections/{name}")
def delete_collection(name: str):
    """Removes a collection. The documents themselves stay in the library."""

    return library.delete_collection(name)


# FUNCTION 19
@app.post("/documents/{name}/view")
def view_document(name: str, req: ViewRequest):
    """
    Where a cited passage came from: a PDF's page as a picture with the passage
    marked, an image as it is, or the text around the passage in other files.

    Raises:
        HTTPException: 404 for no such document, 423 for a PDF that needs its password.
    """

    try:
        return viewer.view(name, req.page, req.text, req.password)
    except FileNotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except PermissionError as e:
        raise HTTPException(status_code=423, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Couldn't show it: {e}")


# FUNCTION 20
@app.get("/database")
def database_overview():
    """Collection summary for the Database page: chunks, sources, dimension, metric."""

    return library.overview()


# FUNCTION 21
@app.get("/chunks")
def list_chunks(
    source: Optional[str] = None,
    q: Optional[str] = None,
    offset: int = Query(0, ge=0),
    limit: int = Query(20, ge=1, le=100),
):
    """
    Browses stored chunks in reading order, optionally filtered.

    Args:
        source: Only chunks from this PDF.
        q: Only chunks containing this text (case-insensitive).
        offset: Matches to skip.
        limit: Matches to return.

    Returns:
        The total number of matches and one page of chunks.
    """

    return library.browse_chunks(source or None, q or None, offset, limit)


# FUNCTION 22
@app.get("/search")
def search(q: str = Query(..., min_length=1), k: int = Query(5, ge=1, le=20)):
    """
    Tests retrieval: the chunks single-pass chat would retrieve for this text,
    with distance scores (lower = closer).

    Args:
        q: The search text.
        k: No. of chunks to return.

    Returns:
        The query and the ranked results.

    Raises:
        HTTPException: 409 if nothing is indexed, 500 if the search fails.
    """

    if not rag.chroma_collection_is_nonempty():
        raise HTTPException(status_code=409, detail="No documents are indexed yet.")
    try:
        return {"query": q, "results": library.search_chunks(q, k)}
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Search failed: {e}")


# FUNCTION 23
@app.post("/documents/{name}/unlock")
def unlock_document(name: str, req: UnlockRequest):
    """
    Indexes a password-protected PDF with its password. The password is used for
    this one read and never stored; after a full rebuild the file shows as
    locked again.

    Args:
        name: The PDF's file name.
        req: The password.

    Returns:
        Chunks added and the updated document list.

    Raises:
        HTTPException: 400 for a wrong password or unreadable file, 404 if no such file.
    """

    if library.safe_document_name(name) != name or rag.is_image(name):
        raise HTTPException(status_code=400, detail="Not a PDF name.")
    try:
        added = rag.index_locked_document(name, req.password)
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="No such document.")
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

    return {"chunks_added": added, "files": library.list_documents()}


# FUNCTION 24
@app.post("/index/rebuild")
def rebuild_index():
    """
    Rebuilds the whole index from the files in the documents folder (for example
    after OCR settings change). Password-protected PDFs need unlocking again.

    Returns:
        Chunks added and the updated document list.
    """

    try:
        rag.reset_index()
        added = rag.add_new_pdfs_if_needed()
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Rebuild failed: {e}")

    return {"chunks_added": added, "files": library.list_documents()}


# FUNCTION 25
@app.get("/cache")
def list_cache():
    """What DocuRAG caches (model files, models in memory, old reports), with sizes."""

    return {"items": cache.list_cache()}


# FUNCTION 26
@app.post("/cache/clear")
def clear_cache(req: CacheClearRequest):
    """
    Clears the chosen caches. Documents, the index, and chats are never touched.

    Raises:
        HTTPException: 400 for an unknown cache name.
    """

    try:
        freed = cache.clear_cache(req.items)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

    return {"freed": freed, "items": cache.list_cache()}


# FUNCTION 27
@app.post("/documents/{name}/protected-copy")
def protected_copy(name: str, req: ProtectRequest):
    """
    A password-protected copy of a document, as a PDF download. The library is
    unchanged.

    Raises:
        HTTPException: 400 for a bad or wrong password, 404 if no such file.
    """

    try:
        filename, data = protect.protected_copy(name, req.password, req.current_password)
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="No such document.")
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

    return Response(content=data, media_type="application/pdf",
                    headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quote(filename)}"})


# FUNCTION 28
@app.post("/documents/{name}/protect")
def protect_document(name: str, req: ProtectRequest):
    """
    Password-protects the stored file itself. What was indexed stays searchable;
    after a full rebuild the file needs unlocking. An image becomes "<name>.pdf".

    Raises:
        HTTPException: 400 for a bad or wrong password, 404 if no such file,
            409 if an image's new PDF name is taken.
    """

    try:
        new = protect.protect_in_place(name, req.password, req.current_password)
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="No such document.")
    except FileExistsError as e:
        raise HTTPException(status_code=409, detail=f"A file named {e} already exists.")
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

    return {"name": new, "files": library.list_documents()}


# FUNCTION 29
@app.post("/export/pdf")
def export_pdf(req: ExportRequest):
    """
    The chat as a PDF download: questions, answers with their sources, and the
    model behind each answer. Dates appear on the pages only when the browser sends
    them (Settings > Date & time); the file's hidden metadata never carries one.

    Raises:
        HTTPException: 500 if the PDF can't be made.
    """

    try:
        data = export.chat_pdf(req.title, [m.model_dump() for m in req.messages], exported=req.exported)
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Couldn't make the PDF: {e}")

    return Response(content=data, media_type="application/pdf",
                    headers={"Content-Disposition": "attachment; filename=\"docurag-chat.pdf\""})


# CLASS 17
class NetworkSetting(BaseModel):
    """Body for PUT /network."""

    internet: bool


# CLASS 18
class NetworkRule(BaseModel):
    """Body for PUT /network/rules/{target}."""

    action: Literal["allow", "block"]


# CLASS 19
class NetworkPolicy(BaseModel):
    """Body for PUT /network/policy."""

    policy: Literal["allow", "block"]


# FUNCTION 30
@app.get("/network")
def get_network():
    """
    The network guard's state: whether internet access is on, counts, the log of
    outside connections and requests (with what was sent), and what the operating
    system reports for this process (where it listens, open outside connections).
    """

    return {**network.summary(), "events": network.events(), "os": network.os_view()}


# FUNCTION 31
@app.put("/network")
def put_network(body: NetworkSetting):
    """Turns internet access on or off for DocuRAG (saved for next time), then returns the state."""

    network.set_internet(body.internet)

    return get_network()


# FUNCTION 32
@app.put("/network/rules/{target}")
def put_network_rule(target: str, body: NetworkRule):
    """
    Allows or blocks one destination and everything under it (a rule for
    googleapis.com covers storage.googleapis.com). Internet access off still
    beats every rule.

    Raises:
        HTTPException: 400 for something that isn't a host name or an address.
    """

    try:
        network.set_rule(target, body.action)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

    return get_network()


# FUNCTION 33
@app.delete("/network/rules/{target}")
def delete_network_rule(target: str):
    """Removes a rule; the destination then follows the default."""

    network.remove_rule(target)

    return get_network()


# FUNCTION 34
@app.put("/network/policy")
def put_network_policy(body: NetworkPolicy):
    """What happens to destinations no rule covers: allow them (the default), or block them."""

    network.set_policy(body.policy)

    return get_network()


# FUNCTION 35
@app.get("/network/local")
def network_local():
    """This machine's addresses on each network and the DNS servers it uses (read locally)."""

    return network.local_details()


# FUNCTION 36
@app.post("/network/public-ip")
def network_public_ip():
    """
    Your public address, asked of an outside service only now, when you ask; it goes
    through the guard and your rules, and the answer isn't kept.

    Raises:
        HTTPException: 409 if internet access or a rule blocks it, 502 if the service can't be reached.
    """

    try:
        return {"ip": network.public_ip()}
    except ValueError as e:
        blocked = network.why_blocked("api.ipify.org") is not None
        raise HTTPException(status_code=409 if blocked else 502, detail=str(e))


# FUNCTION 37
@app.post("/access/key")
def make_new_key():
    """A new access key. This browser gets it; every other one has to open the new link."""

    return {"key": access.new_key()}


# FUNCTION 38
@app.get("/access/files")
def file_access():
    """DocuRAG's files and folders that other accounts on this machine can read (normally none)."""

    return {"exposed": access.exposed()}


# FUNCTION 39
@app.post("/access/files")
def limit_file_access():
    """Limits DocuRAG's files to your account again, and says what (if anything) is still readable."""

    return {"exposed": access.lock_down()}


# FUNCTION 40
@app.delete("/network/log")
def clear_network_log():
    """Empties the network log; the Internet access setting stays as it is."""

    network.clear()

    return get_network()


# CLASS 20
class OllamaModel(BaseModel):
    """Body for loading or unloading an Ollama model, or choosing how long it stays loaded."""

    model: str = Field(..., min_length=1, max_length=200)
    keep: Optional[Literal["default", "30m", "2h", "until-unloaded"]] = None


# FUNCTION 41
@app.get("/models/status")
def model_status(provider: str, model: str):
    """
    The selected model's status: for Ollama, whether it's loaded, its memory and
    GPU share, and when it unloads; for a cloud model, whether it can answer now.
    """

    if provider == "ollama":
        return models.ollama_status(model)

    return models.cloud_status(provider, model)


# FUNCTION 42
@app.post("/models/ollama/load")
def ollama_load(body: OllamaModel):
    """Loads an Ollama model into memory now, so the next answer starts faster."""

    try:
        return models.ollama_load(body.model)
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Ollama couldn't load {body.model}: {e}")


# FUNCTION 43
@app.post("/models/ollama/unload")
def ollama_unload(body: OllamaModel):
    """Unloads an Ollama model now, freeing its memory; it loads again on the next question."""

    try:
        return models.ollama_unload(body.model)
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Ollama couldn't unload {body.model}: {e}")


# FUNCTION 44
@app.post("/models/ollama/keep")
def ollama_keep(body: OllamaModel):
    """Chooses how long Ollama keeps a model loaded after use (applied now if it's loaded)."""

    try:
        return models.set_keep(body.model, body.keep or "default")
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Ollama couldn't apply that: {e}")


# FUNCTION 45
@app.post("/ask/stream")
def ask_stream(req: AskRequest, request: Request):
    """
    Answers like /ask, reporting each stage as it happens, as server-sent events:
    {"type": "stage", "stage": ..., "state": "start" | "done", ...details},
    {"type": "text", "text": ...} for each piece of the answer as the model writes
    it (unless stream_text is false), {"type": "text", "reset": true} when what was
    written turns out not to be the answer, and finally
    {"type": "result", "result": <the /ask response>} or {"type": "error", ...}.
    A local model that's asleep is woken first, as its own stage.

    When the client goes away (Stop, or the page closes), the work stops too: the
    next piece the model writes raises rag.Stopped, which ends the answer.

    Raises:
        HTTPException: 409 before streaming, for the same reasons as /ask.
    """

    _check_can_answer(req)
    events = queue.Queue()
    gone = threading.Event() # set when the client is no longer listening

    def listen(e):
        if gone.is_set():
            raise rag.Stopped()                              # end the work: nobody is reading
        if e.get("state") in ("delta", "reset"):
            events.put({"type": "text", "text": e.get("text") or ""}
                       if e.get("state") == "delta" else {"type": "text", "reset": True})
        else:
            events.put({"type": "stage", **e})

    def work():
        try:
            with rag.reporting(listen), rag.streaming_text(req.stream_text):
                _wake_if_asleep(req)
                response = _answer(req)
            events.put({"type": "result", "result": jsonable_encoder(response)})
        except rag.Stopped:
            pass                                             # stopped on purpose; no one is waiting for a reply
        except HTTPException as e:
            events.put({"type": "error", "status": e.status_code, "detail": e.detail})
        except Exception as e:
            events.put({"type": "error", "status": 500, "detail": f"Answering failed: {e}"})
        finally:
            events.put(None)

    threading.Thread(target=work, daemon=True).start()

    async def stream():
        # Polls for events instead of blocking, so a client that leaves mid-answer
        # is noticed (a blocked read would keep the model writing to no one).
        try:
            while True:
                try:
                    event = events.get_nowait()
                except queue.Empty:
                    if await request.is_disconnected():
                        break
                    await asyncio.sleep(POLL_SECONDS)
                    continue
                if event is None:
                    break
                yield f"data: {json.dumps(event)}\n\n"
        finally:
            gone.set()                                       # nothing more will be read: stop answering

    return StreamingResponse(stream(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


# FUNCTION 46
def _wake_if_asleep(req: AskRequest):
    """Loads a local model that's asleep before answering, reported as the "wake" stage."""

    kwargs = _llm_kwargs(req) or {}
    provider = (kwargs.get("provider") or ("ollama" if rag.USE_OLLAMA else "anthropic")).lower()
    if provider != "ollama":
        return
    model = kwargs.get("model") or rag.OLLAMA_MODEL
    try:
        status = models.ollama_status(model)
        if status.get("installed") and not status.get("loaded"):
            rag.report("wake", model=model)
            t0 = time.perf_counter()
            models.ollama_load(model)
            rag.report("wake", "done", ms=round((time.perf_counter() - t0) * 1000), model=model)
    except Exception:
        pass                                                 # answering loads it anyway


# FUNCTION 47
@app.get("/instructions/default")
def default_instructions():
    """DocuRAG's own instructions for answers, to start your own from (Settings > Answers)."""

    return {"sourced": rag.SOURCED_INSTRUCTIONS, "freeform": rag.FREEFORM_INSTRUCTIONS, "max": rag.MAX_INSTRUCTIONS}


# CLASS 21
class ApiKey(BaseModel):
    """Body for saving an API key. The key is stored, never returned or logged."""

    key: str = Field(..., min_length=1, max_length=500)


# FUNCTION 48
@app.get("/keys")
def list_keys():
    """Where each cloud provider's API key comes from (secure store or .env), with its last four characters only."""

    return keys.status()


# FUNCTION 49
@app.put("/keys/{provider}")
def save_key(provider: str, body: ApiKey):
    """Saves an API key in the operating system's secure store and uses it right away."""

    try:
        keys.save(provider, body.key)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

    return keys.status()


# FUNCTION 50
@app.delete("/keys/{provider}")
def remove_key(provider: str):
    """Removes a stored API key; a key in .env, if there is one, is used again."""

    try:
        keys.remove(provider)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

    return keys.status()


# FUNCTION 51
@app.post("/keys/{provider}/check")
def check_key(provider: str):
    """Checks an API key with a minimal request to its provider (shown in the Network view)."""

    return keys.check(provider)


# FUNCTION 52
@app.delete("/keys/{provider}/env")
def remove_key_from_env(provider: str):
    """Deletes a provider's key line from the .env file and stops using that key."""

    try:
        keys.remove_from_env_file(provider)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

    return keys.status()


# FUNCTION 53
@app.post("/keys/{provider}/reveal")
def reveal_key(provider: str):
    """The key in use for a provider, when the person at this machine asks to see or copy it."""

    try:
        return {"key": keys.reveal(provider)}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


# CLASS 22
class ModelFile(BaseModel):
    """Body for adding a model to Ollama from a GGUF file on this machine."""

    path: str = Field(..., min_length=1, max_length=4096)
    name: Optional[str] = Field(None, max_length=120)


# FUNCTION 54
@app.get("/models/local")
def local_models():
    """The models installed in Ollama, with whether each is awake (loaded) now."""

    return models.list_local()


# FUNCTION 55
@app.post("/models/ollama/remove")
def remove_local_model(body: OllamaModel):
    """Deletes a model from Ollama, freeing its disk space."""

    try:
        models.remove_local(body.model)
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Ollama couldn't remove {body.model}: {e}")

    return models.list_local()


# FUNCTION 56
@app.post("/models/ollama/import")
def import_model(body: ModelFile):
    """Starts adding a model to Ollama from a GGUF file; poll /models/ollama/import/{id} for progress."""

    try:
        return models.start_import(body.path, body.name)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


# FUNCTION 57
@app.get("/models/ollama/import/{job_id}")
def import_progress(job_id: str):
    """How an import is going: copying the file, creating the model, done, or the error."""

    job = models.import_status(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="No such import.")

    return job


# FUNCTION 58
@app.get("/models/suggest-name")
def suggest_model_name(path: str):
    """A model name suggested from a file's name."""

    return {"name": models.suggest_name(path)}


# FUNCTION 59
@app.get("/models/catalog")
def model_catalog():
    """Suggested local models, with sizes, whether each is installed, and how it fits this machine's memory."""

    return models.catalog()


# FUNCTION 60
@app.post("/models/ollama/pull")
def pull_model(body: OllamaModel):
    """Asks Ollama to download a model (its library or Hugging Face); poll /models/ollama/pull/{id}."""

    try:
        return models.start_pull(body.model)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


# FUNCTION 61
@app.get("/models/ollama/pull/{job_id}")
def pull_progress(job_id: str):
    """How a download is going: bytes so far, the total, and its state."""

    job = models.import_status(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="No such download.")

    return job


# FUNCTION 62
@app.post("/models/ollama/pull/{job_id}/cancel")
def cancel_pull(job_id: str):
    """Stops a download."""

    job = models.cancel_job(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="No such download.")

    return job


# FUNCTION 63
@app.get("/models/ollama/upload-check")
def upload_check(filename: str, size: int, name: Optional[str] = None):
    """Checks a model file before uploading it: the file type, the model name, and free space for both copies."""

    try:
        return models.check_upload(filename, size, name)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


# FUNCTION 64
@app.post("/models/ollama/upload")
async def upload_model(request: Request, filename: str, name: Optional[str] = None):
    """
    Receives a model file chosen or dropped in the browser (which can't share the
    file's path), writes it next to Ollama's models, then adds it to Ollama in the
    background. The body is the file itself; poll /models/ollama/import/{id}.
    """

    size = int(request.headers.get("content-length") or 0)
    try:
        job, target = models.start_upload_job(filename, size, name)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    received = 0
    try:
        with open(target, "wb") as out:
            async for chunk in request.stream():
                out.write(chunk)
                received += len(chunk)
                job["uploaded"] = received
        if received != size:
            raise OSError("the upload stopped before the whole file arrived")
    except Exception as e:                                   # cancelled in the browser, or cut off
        models.fail_upload(job["id"], "Upload cancelled." if "disconnect" in type(e).__name__.lower() else f"The upload stopped: {e}")
        raise HTTPException(status_code=400, detail="The upload didn't finish; nothing was added.")
    models.finish_upload(job["id"], filename)

    return {k: v for k, v in job.items() if k != "cancel"}


# CLASS 23
class ModelLink(BaseModel):
    """Body for a model link: a Hugging Face or Ollama page, or a .gguf file."""

    url: str = Field(..., min_length=8, max_length=2048)
    name: Optional[str] = Field(None, max_length=120)


# FUNCTION 65
@app.post("/models/link")
def resolve_model_link(body: ModelLink):
    """What a model link offers: a page's GGUF files (with fit and a recommended one), an Ollama name, or a file's size."""

    try:
        return models.resolve_link(body.url)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


# FUNCTION 66
@app.post("/models/link/download")
def download_model_link(body: ModelLink):
    """Downloads a .gguf file from a link and adds it to Ollama; poll /models/ollama/import/{id}."""

    try:
        return models.start_link_download(body.url, body.name)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

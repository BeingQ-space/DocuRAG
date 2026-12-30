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

Exposes the same retrieval and answering functions the Gradio UI uses, over HTTP, 
allowing other programs to query the document index.

P.S. File contains 3 sections, 6 classes, and 14 functions.
"""


import importlib.util
import os
from typing import List, Literal, Optional

from fastapi import FastAPI, File, HTTPException, Query, UploadFile  # framework and helpers
from fastapi.middleware.cors import CORSMiddleware  # allow the frontend origin
from pydantic import BaseModel, Field  # request/response validation

from . import agent
from . import library
from . import pipeline as rag
from . import stats


########################################################################
# ___ SECTION 1: SCHEMAS ___
# CLASS 1
class HistoryTurn(BaseModel):
    """One earlier question and its answer, from the same conversation branch."""

    question: str
    answer: str


# CLASS 2
class AskRequest(BaseModel):
    """Body for POST/ask."""

    question: str = Field(..., min_length=1, description="The question to asnwer.")
    top_k: int = Field(5, ge=1, le=10, description="Passages to retrieve.")
    mode: Literal["single_pass", "agentic"] = Field(
        "single_pass", description="Fixed retrieval, or let the model decide when to search."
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


# CLASS 3
class Citation(BaseModel):
    """One numbered source reference."""

    index: int
    label: str


# CLASS 4
class Passage(BaseModel):
    """One retrieved passage with its provennace."""

    index: int
    source: str
    page: str
    text: str


# CLASS 5
class TraceStep(BaseModel):
    """One decision the agent made."""

    step: int
    type: str
    tool: Optional[str] = None
    query: Optional[str] = None
    k: Optional[int] = None


# CLASS 6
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
            text=(d.page_content or "").strip(),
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
    
    return kwargs or None # None will use environment defaults


########################################################################
# ___ SECTON 3: APP & ENDPOINTS ___

app = FastAPI(
    title="DocuRAG API",
    description="Ask questions against an indexded PDF corpus and get cited answers.",
    version="0.1.0",
)

# Key-based providers the model picker can offer:
# (provider key, LangChain package it needs, API key variable it reads)
KEYED_PROVIDERS = [
    ("anthropic", "langchain_anthropic", "ANTHROPIC_API_KEY"),
    ("openai", "langchain_openai", "OPENAI_API_KEY"),
    ("google", "langchain_google_genai", "GOOGLE_API_KEY"),
    ("mistral", "langchain_mistralai", "MISTRAL_API_KEY"),
    ("groq", "langchain_groq", "GROQ_API_KEY"),
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000"],  # the Next.js dev server
    allow_methods=["*"],
    allow_headers=["*"],
)


# FUNCTION 4
@app.get("/health")
def health():
    """Liveness check and index status."""

    return {
        "status": "ok",
        "index_ready": rag.chroma_collection_is_nonempty(),
    }


# FUNCTION 5
@app.get("/documents")
def list_documents():
    """
    Lists the PDFs currently available to the index.

    Returns:
        The file names in the PDF folder (count, documents), plus "files":
        every known PDF with its index status and chunk count.
    """
    
    files = library.list_documents()
    names = [f["name"] for f in files if f["status"] != "missing"]

    return {"count": len(names), "documents": names, "files": files}


# FUNCTION 6
@app.post("/ask", response_model=AskResponse)
def ask(req: AskRequest):
    """
    Answers a question from the indexed documents, with citations.

    Args:
        req: The validated request body.
    
    Returns: 
        An AskResponse with the answer, citations, passages, and (in agentic 
        mode) the sequence of decisions the model made.

    Raises:
        HTTPException: 409 if nothing is indexed, 500 if answering fails.
    """

    if not rag.chroma_collection_is_nonempty():
        raise HTTPException(
            status_code=409,
            detail="No documents are indexed. Add PDFs and ingest before asking.",
        )
    
    history = [(t.question, t.answer) for t in req.history]

    try:
        if req.mode == "agentic":
            answer, citations, docs, trace, meta = agent.answer_with_agent(
                req.question, req.top_k, _llm_kwargs(req), with_meta=True, history=history
            )
        else:
            answer, citations, docs, meta = rag.answer_with_citations(
                req.question, req.top_k, _llm_kwargs(req), with_meta=True, history=history,
                route=req.route,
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


# FUNCTION 7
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


# FUNCTION 8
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
        keyed.append({
            "provider": provider,
            "available": has_key,
            "models": [rag.PROVIDER_DEFAULT_MODEL[provider]],
            "note": None if has_key else f"{key_var} not set",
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


# FUNCTION 9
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


# FUNCTION 10
@app.post("/documents")
def upload_documents(files: List[UploadFile] = File(...)):
    """
    Saves uploaded PDFs into the PDF folder and indexes them right away.

    Args:
        files: One or more PDFs, sent as the multipart form field "files".

    Returns:
        Per-file results (indexed, failed, or rejected with a reason), the
        number of chunks added, and the updated document list.
    """

    results, saved = [], []
    for f in files:
        name = library.safe_pdf_name(f.filename)
        if name is None:
            results.append({"name": f.filename or "unnamed", "status": "rejected",
                            "reason": "Only .pdf files are accepted"})
            continue
        reason = library.save_pdf(name, f.file.read(library.MAX_UPLOAD_BYTES + 1))
        if reason:
            results.append({"name": name, "status": "rejected", "reason": reason})
        else:
            saved.append(name)

    try:
        added = rag.add_new_pdfs_if_needed() if saved else 0
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Saved, but indexing failed: {e}")

    counts = library.chunk_counts()
    for name in saved:
        n = counts.get(name, 0)
        results.append({"name": name, "status": "indexed" if n else "failed", "chunks": n,
                        "reason": None if n else "No text could be read (encrypted, or scanned images only?)"})

    return {"results": results, "chunks_added": added, "files": library.list_documents()}


# FUNCTION 11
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

    if library.safe_pdf_name(name) != name:
        raise HTTPException(status_code=400, detail="Not a valid PDF name.")
    if name not in {f["name"] for f in library.list_documents()}:
        raise HTTPException(status_code=404, detail="No such document.")

    return {**library.delete_document(name), "files": library.list_documents()}


# FUNCTION 12
@app.get("/database")
def database_overview():
    """Collection summary for the Database page: chunks, sources, dimension, metric."""

    return library.overview()


# FUNCTION 13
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


# FUNCTION 14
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

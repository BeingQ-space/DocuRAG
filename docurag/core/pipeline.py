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

P.S. File contains 5 sections, 31 functions, and one main.
"""


import hashlib
import json
import os
import re
import urllib.request
from pathlib import Path
from typing import Dict, List

import chromadb
from dotenv import load_dotenv
from langchain_anthropic import ChatAnthropic
from langchain_chroma import Chroma
from langchain_community.document_loaders import PyPDFLoader
from langchain_core.messages import AIMessage, HumanMessage, SystemMessage
from langchain_core.prompts import ChatPromptTemplate, MessagesPlaceholder
from langchain_ollama import ChatOllama
from langchain_text_splitters import RecursiveCharacterTextSplitter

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
LEGACY_CHUNKING = {"strategy": "lines", "size": 500, "overlap": 50, "headers": False} # indexes built before settings were saved
CHUNKING_FILE = "docurag_chunking.json"                    # saved next to the index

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

PUBLIC_PDF_URLS = [
    # "https://example.org/some_guide.pdf"
]

USE_OLLAMA = os.environ.get("USE_OLLAMA", "0") == "1"
ANTHROPIC_MODEL = os.environ.get("ANTHROPIC_MODEL", "claude-sonnet-5")
OLLAMA_MODEL = os.environ.get("OLLAMA_MODEL", "llama3.2")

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
        embeddings = HuggingFaceEmbeddings(model_name=model)
    elif backend == "onnx":
        from langchain_community.embeddings import FastEmbedEmbeddings
        embeddings = FastEmbedEmbeddings(model_name=model)
    else:
        raise ValueError(f"Unknown embedding backend: {backend}")
    
    _EMBEDDING_CACHE[key] = embeddings

    return embeddings

# FUNCTION 6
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


# FUNCTION 7
def load_and_chunk(pdf_paths: List[Path]):
    """
    Loads PDFs, splits them into overlapping chunks, and tags citation metadata. Files
    that fail to parse are skipped (logged) rather than aborting the run.

    Args:
        pdf_paths: List of PDF file Paths to process.
    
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
            loader = PyPDFLoader(pf)
            docs = loader.load()    # extract text from each page
        except Exception as e:
            print(f"Error parsing {pf} with PyPDFLoader: {e}")
            continue

        print(f"\n Loaded {len(docs)} total pages from {pf.name}.")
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
                c.page_content = f"{title}, page {display_page(c.metadata)}: {c.page_content}"
        
        if chunks:
            all_chunks.extend(chunks)
            chunked_pdf_names.append(pf.name)
        
        print(f"\n Total chunks: {len(all_chunks)}")
    
    return all_chunks, chunked_pdf_names


# FUNCTION 8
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


# FUNCTION 9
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


# FUNCTION 10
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
    if saved is not None and saved != chunking_settings():
        print(f"Chunking changed ({saved} -> {chunking_settings()}); rebuilding the index from your PDFs.")
        reset_index()

    embeddings = build_embeddings()
    vector_db = get_vectordb(embeddings)
    manifest = load_manifest()

    # add public downloads, if user requests
    if PUBLIC_PDF_URLS:
        downloaded = download_pdfs(urls=PUBLIC_PDF_URLS, dest_path=PDF_PATH)
        if downloaded:
            print(f"Downloaded {len(downloaded)} public PDFs into {PDF_PATH.resolve()}")
    
    pdf_files = sorted(PDF_PATH.glob("*.pdf"))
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
    for pf_name in chunked_pdf_names:
        manifest[pf_name] = {"sha256": digests[pf_name]}
    
    save_manifest(manifest)
    save_chunking()

    return len(chunks) if chunks else 0


# ___ SECTION 3: LLM SELECTION ___
# FUNCTION 11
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


# FUNCTION 12
def build_llm(provider=None, model=None, api_key=None, base_url=None):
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
        return ChatOllama(model=model or OLLAMA_MODEL)
    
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
# FUNCTION 13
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
        page = display_page(doc.metadata)
        snippet = (doc.page_content or "").strip()
        snippet = snippet[:2000]                # bounds the prompts
        blocks.append(f"[{i}] (source={src} page={page})\n {snippet}")

    return "\n\n".join(blocks)


# FUNCTION 14
def docs_citations(docs):
    """
    Builds the numbered citation list aligned with the prompt's [n] markers.

    Args:
        docs: Retrieved chunk Documents, in the same order shown to the model.
    
    Returns:
        List of (index, "source (page N)") tuples, numbered from 1.
    """

    out = []
    for i, d in enumerate(docs, start=1):
        src = d.metadata.get("source", "unknown")
        page = display_page(d.metadata)
        out.append((i, f"{src} (page {page})"))

    return out


# FUNCTION 15
def retrieve_top_k(query: str, k: int = 5):
    """
    Embeds the query and returns the k most similar chunks from the vector store.

    Args:
        query: The user's question.
        k: No. of chunks to retrieve (default: 5)
    
    Returns:
        A list of the top-k matching chunk Documents.
    """

    embeddings = build_embeddings()
    vector_db = get_vectordb(embeddings)

    return vector_db.similarity_search(query, k=k)


# FUNCTION 16
def answer_with_citations(query: str, top_k: int = 5, llm_kwargs=None, with_meta: bool = False,
                          history=None, route: bool = False):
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
    if route:
        route_taken, planned, plan = plan_message(llm, history, query)
        calls.append(plan)
        planner_reply = (message_text(plan) or
                         f'{{"route": "{route_taken}", "query": "{planned}"}}')[:300]
        if route_taken == "chat":
            resp = chat_reply(llm, history, query)
            answer_text = clean_answer(message_text(resp))
            if with_meta:
                meta = response_meta(calls + [resp])
                meta.update(search_query=None, route="chat", planner_reply=planner_reply)
                return answer_text, [], [], meta
            return answer_text, [], []
        if history and planned != query:
            search_query = planned # the planner already resolved the follow-up
        elif history: # no standalone query from the planner: rewrite as before
            search_query, rewrite = condense_question(llm, history, query)
            calls.append(rewrite)
    elif history:
        search_query, rewrite = condense_question(llm, history, query)
        calls.append(rewrite)

    docs = retrieve_top_k(search_query, top_k)
    context = format_retrieval_context(docs)
    citations = docs_citations(docs)

    prompt = ChatPromptTemplate.from_messages(messages=[
        ("system",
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
        "Earlier turns of the conversation may come first so you can follow up on "
        "them; still answer only from the numbered context below."),
        MessagesPlaceholder("history", optional=True),
        ("user",
        "Question: {question}\n\nContext:\n{context}\n\nAnswer:")
    ])

    chain = prompt | llm
    resp = chain.invoke({"question": query, "context": context,
                         "history": history_messages(history)})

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
        meta["planner_reply"] = planner_reply
        return answer_text, citations, docs, meta
    return answer_text, citations, docs


# FUNCTION 17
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


# FUNCTION 18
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


# FUNCTION 19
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


# FUNCTION 20
def condense_question(llm, history, question):
    """
    Rewrites a follow-up (e.g. "turn that into bullet points") into a standalone
    search query, so retrieval looks for what the user actually means.

    Args:
        llm: The chat model to ask.
        history: Earlier (question, answer) pairs, oldest first.
        question: The user's latest message.

    Returns:
        A tuple (query, response): the rewritten query (the original question
        if the reply is empty) and the model's raw reply, for response_meta.
    """

    resp = llm.invoke([
        SystemMessage(content=(
            "Rewrite the user's latest message as one standalone search query for a "
            "document search. Use the conversation so far to resolve references such "
            "as 'that', 'it', or 'what you just said'. Reply with only the query.")),
        *history_messages(history),
        HumanMessage(content=question),
    ])

    content = getattr(resp, "content", "")
    if isinstance(content, list): # some models return content blocks
        content = "".join(b.get("text", "") if isinstance(b, dict) else getattr(b, "text", "")
                          for b in content)
    lines = str(content).strip().splitlines()
    query = lines[0].strip().strip('"').strip() if lines else ""

    return (query or question), resp


# FUNCTION 21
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


# FUNCTION 22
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


# FUNCTION 23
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
        content = "".join(b.get("text", "") if isinstance(b, dict) else getattr(b, "text", "")
                          for b in content)

    return str(content).strip()


# FUNCTION 24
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
            'Use route "chat" for small talk (greetings, thanks, goodbyes) or questions about '
            "the assistant itself, what it can do, or this conversation. Use route \"search\" "
            "for anything that needs information from the documents, with query set to a "
            "standalone search query that resolves words like 'that' or 'it'. If unsure, use "
            '"search".\n\n'
            "Examples:\n"
            '"Hi there!" -> chat\n'
            '"Thanks, that helps." -> chat\n'
            '"Can you help me? If so, how?" -> chat\n'
            '"Can you answer without using the documents?" -> chat\n'
            '"What did I ask you earlier?" -> chat\n'
            '"What are the breach notification deadlines?" -> search, query "breach notification deadlines"\n'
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


# FUNCTION 25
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
    if names:
        shown = "; ".join(names[:40]) + (f"; and {len(names) - 40} more" if len(names) > 40 else "")
        library = (f" The user's indexed documents are: {shown}. If asked which documents "
                   "you have, list them; you can answer questions about their contents.")
    else:
        library = " No documents are indexed yet; if relevant, suggest adding PDFs on the Documents page."

    return llm.invoke([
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


# FUNCTION 26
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


# FUNCTION 27
def chunking_settings():
    """
    The chunking settings in effect, as one comparable dict.

    Returns:
        A dict with strategy, size, overlap, and headers.
    """

    return {"strategy": CHUNK_STRATEGY, "size": CHUNK_SIZE, "overlap": CHUNK_OVERLAP, "headers": CHUNK_HEADERS}


# FUNCTION 28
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


# FUNCTION 29
def save_chunking():
    """Records the current chunking settings next to the index."""

    CHROMA_PATH.mkdir(parents=True, exist_ok=True)
    (CHROMA_PATH / CHUNKING_FILE).write_text(json.dumps(chunking_settings()), encoding="utf-8")


# FUNCTION 30
def reset_index():
    """
    Empties the index so the next ingest re-adds every PDF: deletes the Chroma
    collection, clears the manifest, and forgets the saved chunking settings.
    The PDFs themselves are untouched.
    """

    if CHROMA_PATH.exists():
        try:
            chromadb.PersistentClient(path=str(CHROMA_PATH)).delete_collection(COLLECTION_NAME)
        except Exception:
            pass # no collection yet
    save_manifest({})
    (CHROMA_PATH / CHUNKING_FILE).unlink(missing_ok=True)


# ___ SECTION 5: CLI HELPERS & MAIN ___
# FUNCTION 31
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
        page = display_page(doc.metadata)
        snippet = (doc.page_content or "").strip().replace("\n", " ")
        snippet = snippet[:limit_chars] + ("..." if len(snippet) > limit_chars else "")
        print(f"\n{i}) source={src} page={page}\n   {snippet}")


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

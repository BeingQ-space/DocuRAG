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
System, accelerator, and document-index statistics for the Insights dashboard.

Everything is read without loading the embedding model or an LLM, so the
dashboard can poll it every few seconds cheaply.

P.S. File contains 2 sections and 4 functions.
"""


import os
import platform
import shutil
import time
from pathlib import Path

import chromadb
import psutil

from . import pipeline as rag

_STARTED = time.time() # when the API process loaded this module
psutil.cpu_percent(interval=None) # prime the counter: later calls measure since the previous one


########################################################################
# ___ SECTION 1: HELPERS ___
# FUNCTION 1
def _dir_size(path: Path) -> int:
    """
    Adds up the size of every file under a folder.

    Args:
        path: The folder to measure.

    Returns:
        Total bytes, or 0 if the folder doesn't exist.
    """

    total = 0
    if not path.exists():
        return total
    for root, _dirs, files in os.walk(path):
        for name in files:
            try:
                total += os.path.getsize(os.path.join(root, name))
            except OSError:
                pass # file vanished mid-walk

    return total


########################################################################
# ___ SECTION 2: STATS ___
# FUNCTION 2
def system_stats():
    """
    CPU, memory, and disk for the machine running the API, plus the API
    process itself. Inside Docker this describes the container, not your Mac.

    Returns:
        A dictionary of counts, byte sizes, and percentages.
    """

    vm = psutil.virtual_memory()
    disk = shutil.disk_usage(rag.CHROMA_PATH if rag.CHROMA_PATH.exists() else Path("."))

    return {
        "platform": platform.platform(),
        "python": platform.python_version(),
        "cpu_count": psutil.cpu_count(logical=True),
        "cpu_percent": psutil.cpu_percent(interval=None),
        "memory_total": vm.total,
        "memory_used": vm.total - vm.available,
        "memory_percent": vm.percent,
        "process_memory": psutil.Process().memory_info().rss,
        "disk_total": disk.total,
        "disk_free": disk.free,
        "uptime_seconds": round(time.time() - _STARTED),
        "in_docker": os.path.exists("/.dockerenv"), # Docker creates this file in containers
    }


# FUNCTION 3
def accelerator_stats():
    """
    What is known about hardware acceleration without admin rights: the ONNX
    runtime providers available for embeddings, and the models Ollama has
    loaded, with how much of each sits in GPU memory (Ollama's own report).

    Returns:
        A dictionary with onnx_providers, ollama_running, ollama_models, and a
        note on why overall GPU utilization isn't shown.
    """

    out = {
        "onnx_providers": [],
        "ollama_running": False,
        "ollama_models": [],
        "gpu_note": "Overall GPU utilization isn't shown: on macOS it needs administrator "
                    "access (powermetrics). The GPU share below is what Ollama reports.",
    }

    try:
        import onnxruntime
        out["onnx_providers"] = list(onnxruntime.get_available_providers())
    except Exception:
        pass

    try:
        import ollama
        for m in ollama.ps().models:
            size = int(m.size or 0)
            in_gpu = int(m.size_vram or 0)
            out["ollama_models"].append({
                "name": m.model or m.name,
                "size": size,
                "size_vram": in_gpu,
                "gpu_share": round(in_gpu / size, 3) if size else None,
                "expires_at": m.expires_at.isoformat() if m.expires_at else None,
                "parameter_size": getattr(m.details, "parameter_size", None),
                "quantization": getattr(m.details, "quantization_level", None),
            })
        out["ollama_running"] = True
    except Exception:
        pass # Ollama not installed or not running

    return out


# FUNCTION 4
def index_stats():
    """
    The document index: chunks stored in Chroma, files in the manifest, PDFs
    in the folder, sizes on disk, and the chunking/embedding settings.

    Returns:
        A dictionary of counts, byte sizes, and settings.
    """

    pdfs = rag.document_files()
    out = {
        "collection": rag.COLLECTION_NAME,
        "chunks": 0,
        "files_indexed": 0,
        "pdfs_in_folder": len(pdfs),
        "pdf_bytes": sum(p.stat().st_size for p in pdfs),
        "index_bytes": _dir_size(rag.CHROMA_PATH),
        "embedding_backend": rag.EMBEDDING_BACKEND,
        "embedding_model": rag.EMBEDDING_MODEL,
        "chunk_size": rag.CHUNK_SIZE,
        "chunk_overlap": rag.CHUNK_OVERLAP,
        "chunk_strategy": rag.CHUNK_STRATEGY,
        "chunk_headers": rag.CHUNK_HEADERS,
        "retrieval": rag.RETRIEVAL,
        "reranker": rag.RERANKER,
        "ocr_available": rag.ocr_available(),
        "ocr_mode": rag.OCR_MODE,
    }

    try:
        out["files_indexed"] = sum(1 for e in rag.load_manifest().values() if e.get("sha256"))
    except Exception:
        pass
    if rag.CHROMA_PATH.exists():
        try:
            client = chromadb.PersistentClient(path=str(rag.CHROMA_PATH))
            out["chunks"] = client.get_collection(rag.COLLECTION_NAME).count()
        except Exception:
            pass # no collection yet

    return out

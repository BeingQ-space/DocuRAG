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
The status of the model in use, and control over local (Ollama) models: load a
model ahead of a question, unload it to free its memory right away, choose how
long Ollama keeps it loaded after use, and add models (from a file, or by asking
Ollama to download one) or remove them.

Ollama unloads a model a few minutes after its last request by default, and each
request can reset that timer. DocuRAG sends the chosen keep-alive with its own
requests too (see pipeline.build_llm), so the choice holds across answers. The
choice lasts until the API restarts.

P.S. File contains 2 sections and 30 functions.
"""


import os
import re
import shutil
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path

from . import network

KEEP_ALIVE = {"default": None, "30m": "30m", "2h": "2h", "until-unloaded": -1}   # choice -> Ollama keep_alive
KEY_VARS = {"anthropic": "ANTHROPIC_API_KEY", "openai": "OPENAI_API_KEY", "google": "GOOGLE_API_KEY",
            "mistral": "MISTRAL_API_KEY", "groq": "GROQ_API_KEY"}   # as in the API's provider list
_keep = {}                                           # Ollama model -> keep-alive choice, for this run
_jobs = {}                                           # import job id -> its state
NAME = re.compile(r"^[a-z0-9][a-z0-9._-]{0,62}(:[a-z0-9._-]{1,40})?$")   # a model name Ollama accepts
ROOM = 512 * 1024 * 1024                              # free space to keep beyond the copied file
HF_API = "https://huggingface.co/api/models/"      # {user}/{repo}?blobs=true lists files with sizes
QUANT = re.compile(r"(?i)[-_.](IQ\d_[A-Z0-9_]+|Q\d(?:_[A-Z0-9]+)*|BF16|F16|F32)$")   # "...-Q4_K_M" -> Q4_K_M
SPLIT = re.compile(r"(?i)-\d{5}-of-\d{5}$")             # a model split across several files
PULL_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._\-/:]{0,200}$")   # "qwen3.5:4b", "hf.co/user/repo:Q4_K_M"
# Models worth suggesting, with download sizes as Ollama lists them (approximate).
SUGGESTED = [
    {"model": "qwen3.5:9b", "name": "Qwen3.5 9B", "size": 7.6e9, "note": "The best grounded answers in DocuRAG's evaluation"},
    {"model": "qwen3.5:4b", "name": "Qwen3.5 4B", "size": 4.0e9, "note": "The same family, lighter and faster"},
    {"model": "gemma3:4b", "name": "Gemma 3 4B", "size": 3.3e9, "note": "A capable small model from Google"},
    {"model": "phi4-mini", "name": "Phi-4 Mini", "size": 2.5e9, "note": "Small; a good fit for 8 GB of memory"},
    {"model": "llama3.2", "name": "Llama 3.2 3B", "size": 2.0e9, "note": "Fast, but cited less reliably in the evaluation"},
]


########################################################################
# ___ SECTION 1: LOCAL MODELS (OLLAMA) ___
# FUNCTION 1
def _full(name):
    """Ollama's full model name: "llama3.2" is "llama3.2:latest"."""

    return name if ":" in name else f"{name}:latest"


# FUNCTION 2
def keep_choice(model):
    """The keep-alive choice for a model ("default" unless one was made)."""

    return _keep.get(_full(model), "default")


# FUNCTION 3
def keep_alive_value(model):
    """What to send Ollama as keep_alive for this model, or None for Ollama's default."""

    return KEEP_ALIVE[keep_choice(model)]


# FUNCTION 4
def ollama_status(model):
    """
    What Ollama reports for a model right now.

    Args:
        model: The Ollama model name.

    Returns:
        A dict: installed, size on disk, parameters, quantization; loaded and,
        when loaded, memory, the share on the GPU, context length, and seconds
        until Ollama unloads it (-1 when it's kept until unloaded); the
        keep-alive choice. On failure, reachable is False with the reason.
    """

    import ollama
    name = _full(model)
    out = {"provider": "ollama", "model": model, "local": True, "reachable": True, "installed": False,
           "loaded": False, "keep": keep_choice(model)}
    try:
        for m in ollama.list().models:
            if _full(m.model or "") == name:
                out.update(installed=True, disk=int(m.size or 0),
                           parameters=getattr(m.details, "parameter_size", None),
                           quantization=getattr(m.details, "quantization_level", None))
        for m in ollama.ps().models:
            if _full(m.model or m.name or "") == name:
                size, vram = int(m.size or 0), int(m.size_vram or 0)
                left = None
                if m.expires_at:
                    secs = (m.expires_at - datetime.now(timezone.utc)).total_seconds()
                    left = -1 if secs > 365 * 24 * 3600 else max(0, int(secs))
                out.update(loaded=True, memory=size, gpu_share=round(vram / size, 3) if size else None,
                           context=getattr(m, "context_length", None), unloads_in=left)
    except Exception as e:
        out.update(reachable=False, reason=f"Ollama isn't reachable ({type(e).__name__})")

    return out


# FUNCTION 5
def ollama_load(model):
    """Loads a model into memory now (it answers faster), kept as chosen. Returns its status."""

    import ollama
    kwargs = {"model": model, "prompt": ""}
    if keep_alive_value(model) is not None:
        kwargs["keep_alive"] = keep_alive_value(model)
    ollama.generate(**kwargs)                       # an empty prompt loads the model without answering

    return ollama_status(model)


# FUNCTION 6
def ollama_unload(model):
    """Unloads a model now, freeing its memory; it loads again on the next question. Returns its status."""

    import ollama
    ollama.generate(model=model, prompt="", keep_alive=0)

    return ollama_status(model)


# FUNCTION 7
def set_keep(model, choice):
    """
    Chooses how long Ollama keeps a model loaded after use; applied right away
    if it's loaded, and sent with DocuRAG's own requests from now on.

    Raises:
        ValueError: For an unknown choice.
    """

    if choice not in KEEP_ALIVE:
        raise ValueError(f"Unknown keep-alive choice: {choice}")
    name = _full(model)
    if choice == "default":
        _keep.pop(name, None)
    else:
        _keep[name] = choice
    status = ollama_status(model)
    if status.get("loaded"):
        import ollama
        ollama.generate(model=model, prompt="", keep_alive=KEEP_ALIVE[choice] if KEEP_ALIVE[choice] is not None else "5m")
        status = ollama_status(model)

    return status


# FUNCTION 8
def list_local():
    """
    The models installed in Ollama, with whether each is loaded (awake) now.

    Returns:
        A dict: reachable, models (name, disk, parameters, quantization, family,
        loaded, memory, keep), and the reason when Ollama can't be reached.
    """

    import ollama
    try:
        loaded = {_full(m.model or m.name or ""): m for m in ollama.ps().models}
        rows = []
        for m in ollama.list().models:
            name = _full(m.model or "")
            live = loaded.get(name)
            rows.append({"model": m.model, "disk": int(m.size or 0),
                         "parameters": getattr(m.details, "parameter_size", None),
                         "quantization": getattr(m.details, "quantization_level", None),
                         "family": getattr(m.details, "family", None),
                         "loaded": live is not None, "memory": int(live.size or 0) if live else None,
                         "keep": keep_choice(m.model or "")})
    except Exception as e:
        return {"reachable": False, "models": [], "reason": f"Ollama isn't reachable ({type(e).__name__})"}

    return {"reachable": True, "models": sorted(rows, key=lambda r: r["model"])}


# FUNCTION 9
def remove_local(model):
    """Deletes a model from Ollama, freeing its disk space (it can be added again later)."""

    import ollama
    ollama.delete(model)
    _keep.pop(_full(model), None)


# FUNCTION 10
def models_folder():
    """Where Ollama keeps models (OLLAMA_MODELS, or ~/.ollama/models)."""

    return Path(os.environ.get("OLLAMA_MODELS") or Path.home() / ".ollama" / "models")


# FUNCTION 11
def suggest_name(path):
    """A model name from a file name: "Qwen3.5-9B-Q4_K_M.gguf" -> "qwen3.5-9b-q4_k_m"."""

    return re.sub(r"[^a-z0-9._-]+", "-", Path(path).stem.lower()).strip("-.")[:60] or "my-model"


# FUNCTION 12
def start_import(path, name=None):
    """
    Adds a model to Ollama from a GGUF file on this machine, in the background.
    Ollama keeps its own copy, so the file needs that much free space.

    Args:
        path: The .gguf file's path (~ allowed).
        name: The model's name in Ollama; from the file name when omitted.

    Returns:
        The job: id, model, state ("running", "done", "error"), step, size, message.

    Raises:
        ValueError: If the file, the name, or the free space won't do, with the reason.
    """

    file = Path(str(path).strip().strip('"').strip("'")).expanduser()
    if not file.is_file():
        raise ValueError(f"There's no file at {file}.")
    if file.suffix.lower() != ".gguf":
        raise ValueError("Ollama can add a model from a .gguf file; this isn't one.")
    if not os.access(file, os.R_OK):
        raise ValueError("That file can't be read (check its permissions).")
    size = file.stat().st_size
    model = (name or suggest_name(file)).strip().lower()
    if not NAME.match(model):
        raise ValueError("Use a name with lowercase letters, digits, dots, dashes, or underscores (and optionally :tag).")
    installed = {_full(r["model"]) for r in list_local()["models"]}
    if _full(model) in installed:
        raise ValueError(f"A model named {model} is already installed; choose another name.")
    folder = models_folder()
    probe = folder if folder.exists() else folder.parent if folder.parent.exists() else Path.home()
    free = shutil.disk_usage(probe).free
    if free < size + ROOM:
        raise ValueError(f"Not enough free space: Ollama needs about {(size + ROOM) / 1e9:.1f} GB for its copy, "
                         f"and {free / 1e9:.1f} GB is free.")
    job = {"id": uuid.uuid4().hex, "model": model, "state": "running", "step": "copy", "size": size, "message": None}
    _jobs[job["id"]] = job
    threading.Thread(target=_add_to_ollama, args=(job, file, file.name), daemon=True).start()

    return dict(job)


# FUNCTION 13
def _add_to_ollama(job, file, filename, delete_after=False):
    """Copies a GGUF file into Ollama and creates the model from it, updating the job as it goes."""

    import ollama
    try:
        client = ollama.Client()                             # create_blob isn't a module-level function
        digest = client.create_blob(file)                    # copies the file into Ollama's storage
        job["step"] = "create"
        client.create(model=job["model"], files={filename: digest})
        job.update(state="done", step="done")
    except Exception as e:
        job.update(state="error", message=f"Ollama couldn't add it: {e}")
    finally:
        if delete_after:
            Path(file).unlink(missing_ok=True)               # the temporary upload, whatever happened


# FUNCTION 14
def check_upload(filename, size, name=None):
    """
    Checks a model file before it's uploaded, so a problem shows before gigabytes
    are copied: a .gguf name, a model name Ollama accepts and isn't taken, and
    room for both copies (the temporary upload and Ollama's).

    Returns:
        A dict: name (the model name to use), needs and free (bytes).

    Raises:
        ValueError: With the reason it won't work.
    """

    if not str(filename).lower().endswith(".gguf"):
        raise ValueError("Ollama can add a model from a .gguf file; this isn't one.")
    if not size or size <= 0:
        raise ValueError("That file is empty.")
    model = (name or suggest_name(filename)).strip().lower()
    if not NAME.match(model):
        raise ValueError("Use a name with lowercase letters, digits, dots, dashes, or underscores (and optionally :tag).")
    if _full(model) in {_full(r["model"]) for r in list_local()["models"]}:
        raise ValueError(f"A model named {model} is already installed; choose another name.")
    needs = 2 * size + ROOM                                  # the upload, then Ollama's copy of it
    free = shutil.disk_usage(_probe()).free
    if free < needs:
        raise ValueError(f"Not enough free space: adding it needs about {needs / 1e9:.1f} GB while it's copied "
                         f"(the file twice), and {free / 1e9:.1f} GB is free.")

    return {"name": model, "needs": needs, "free": free}


# FUNCTION 15
def _probe():
    """A folder on the disk where Ollama keeps models (for free space, and the temporary upload)."""

    folder = models_folder()

    return folder if folder.exists() else folder.parent if folder.parent.exists() else Path.home()


# FUNCTION 16
def upload_path(job_id):
    """Where an upload is written while it arrives: next to Ollama's models, on the same disk."""

    return _probe() / f".docurag-upload-{job_id}.gguf"


# FUNCTION 17
def start_upload_job(filename, size, name=None):
    """
    Starts adding an uploaded model file: checks it, then returns the job and the
    path its bytes go to. finish_upload() adds it to Ollama once they've arrived.
    """

    checked = check_upload(filename, size, name)
    job = {"id": uuid.uuid4().hex, "model": checked["name"], "state": "running", "step": "upload",
           "size": size, "uploaded": 0, "message": None}
    _jobs[job["id"]] = job

    return job, upload_path(job["id"])


# FUNCTION 18
def finish_upload(job_id, filename):
    """Adds a fully uploaded file to Ollama in the background; the temporary copy is deleted after."""

    job = _jobs[job_id]
    job["step"] = "copy"
    threading.Thread(target=_add_to_ollama, args=(job, upload_path(job_id), Path(filename).name, True), daemon=True).start()


# FUNCTION 19
def fail_upload(job_id, message):
    """Marks an upload that didn't arrive (cancelled or cut off) and deletes what arrived."""

    job = _jobs.get(job_id)
    if job:
        job.update(state="cancelled" if "cancel" in message.lower() else "error", message=message)
    upload_path(job_id).unlink(missing_ok=True)


# FUNCTION 20
def fit(size, memory):
    """
    How a model of this download size fits this much memory: "comfortable" (at
    most half of it), "tight" (it runs, best with other apps closed), or "too big".
    Calibrated on a 16 GB Mac, where a 9B model needed browser tabs closed.
    """

    need = size * 1.25                                   # the model in memory, plus room for its context
    if need <= memory * 0.5:
        return "comfortable"

    return "tight" if need <= memory * 0.85 else "too big"


# FUNCTION 21
def catalog():
    """Suggested models, each with its size, whether it's installed, and how it fits this machine's memory."""

    import psutil
    memory = psutil.virtual_memory().total
    installed = {_full(r["model"]) for r in list_local()["models"]}

    return {"memory": memory, "suggestions": [{**m, "installed": _full(m["model"]) in installed, "fit": fit(m["size"], memory)}
                                              for m in SUGGESTED]}


# FUNCTION 22
def start_pull(model):
    """
    Asks Ollama to download a model, from its library or from Hugging Face
    ("hf.co/user/repo:quant"), and follows the download in the background.
    Ollama downloads it directly, so it's asked only when internet access is on.

    Returns:
        The job: id, model, state ("running", "done", "cancelled", "error"),
        status, completed and total bytes, and a message.

    Raises:
        ValueError: If internet access is off, or the name won't do, or it's installed.
    """

    name = (model or "").strip()
    if not PULL_NAME.match(name):
        raise ValueError("Enter a model name like qwen3.5:4b, or hf.co/user/repo:Q4_K_M for one on Hugging Face.")
    if not network.internet_allowed():
        raise ValueError("Internet access is off, so nothing can be downloaded. Turn it on in Settings > Privacy.")
    if _full(name) in {_full(r["model"]) for r in list_local()["models"]}:
        raise ValueError(f"{name} is already installed.")
    hf = name.lower().startswith(("hf.co/", "huggingface.co/"))
    source = "Hugging Face" if hf else "Ollama's library"
    blocked = network.why_blocked("huggingface.co" if hf else "registry.ollama.ai")
    if blocked:
        raise ValueError(f"Ollama would download it from {source}, but {blocked[0].lower()}{blocked[1:]}")
    network.record("request", "allowed", host="huggingface.co" if hf else "registry.ollama.ai",
                   purpose=f"Asked Ollama to download {name} from {source} (Ollama downloads it itself)",
                   detail={"model": name, "by": "Ollama"})
    job = {"id": uuid.uuid4().hex, "kind": "pull", "model": name, "source": source, "state": "running",
           "status": "Starting", "completed": 0, "total": 0, "message": None, "cancel": False}
    _jobs[job["id"]] = job

    def run():
        import ollama
        layers, checked = {}, False
        try:
            stream = ollama.Client().pull(name, stream=True)
            for part in stream:
                if job["cancel"]:
                    stream.close()                           # closing the download makes Ollama stop
                    job.update(state="cancelled", status="Cancelled")
                    return
                if part.digest and part.total:
                    layers[part.digest] = (part.completed or 0, part.total)
                job["completed"] = sum(c for c, _ in layers.values())
                job["total"] = sum(t for _, t in layers.values())
                job["status"] = part.status or job["status"]
                if not checked and job["total"]:
                    checked = True
                    folder = models_folder()
                    probe = folder if folder.exists() else folder.parent if folder.parent.exists() else Path.home()
                    free = shutil.disk_usage(probe).free
                    if job["total"] - job["completed"] + ROOM > free:
                        stream.close()
                        job.update(state="error", message=f"Not enough free space: {name} needs about "
                                   f"{job['total'] / 1e9:.1f} GB, and {free / 1e9:.1f} GB is free.")
                        return
            job.update(state="done", status="Downloaded", completed=job["total"])
        except Exception as e:
            text = str(e)
            if "does not exist" in text or "not found" in text.lower():
                text = f"Ollama couldn't find a model called {name}. Check the name (and the tag after the colon)."
            else:
                text = f"The download stopped: {text}"
            job.update(state="error", message=text)

    threading.Thread(target=run, daemon=True).start()

    return {k: v for k, v in job.items() if k != "cancel"}


# FUNCTION 23
def cancel_job(job_id):
    """Asks a running download to stop. Returns its state, or None for an unknown job."""

    job = _jobs.get(job_id)
    if job is None:
        return None
    job["cancel"] = True

    return {k: v for k, v in job.items() if k != "cancel"}


# FUNCTION 24
def _check_url(url):
    """A link DocuRAG may fetch: https, to a public host (not this machine or a private network)."""

    from urllib.parse import urlparse
    u = urlparse(url.strip())
    if u.scheme != "https" or not u.hostname:
        raise ValueError("Use a secure link that starts with https://.")
    host = u.hostname.lower()
    if network.is_local(host) or host.endswith((".local", ".internal")) or re.match(r"^(10|192\.168|172\.(1[6-9]|2\d|3[01]))\.", host):
        raise ValueError("That link points to this machine or a private network.")

    return u


# FUNCTION 25
def _quant(filename):
    """The quantization in a GGUF file name ("Qwen3.5-4B-Q4_K_M.gguf" -> "Q4_K_M"), or None."""

    m = QUANT.search(Path(filename).stem)

    return m.group(1).upper() if m else None


# FUNCTION 26
def read_link(url):
    """
    Works out what a model link is, without fetching anything.

    Returns:
        A dict with kind: "hf-repo" (repo), "hf-file" (repo, file), "ollama" (name),
        or "file" (url, filename) for a .gguf link anywhere else.

    Raises:
        ValueError: For a link that isn't one of these, or isn't allowed.
    """

    u = _check_url(url)
    host, parts = u.hostname.lower(), [x for x in u.path.split("/") if x]
    if host in ("huggingface.co", "www.huggingface.co", "hf.co"):
        if len(parts) >= 2 and parts[0] not in ("datasets", "spaces", "docs", "api", "models"):
            repo = f"{parts[0]}/{parts[1]}"
            if len(parts) >= 5 and parts[2] in ("resolve", "blob") and parts[-1].lower().endswith(".gguf"):
                return {"kind": "hf-file", "repo": repo, "file": "/".join(parts[4:]),
                        "url": f"https://huggingface.co/{repo}/resolve/{parts[3]}/{'/'.join(parts[4:])}"}
            return {"kind": "hf-repo", "repo": repo}
        raise ValueError("That Hugging Face link isn't a model page.")
    if host in ("ollama.com", "www.ollama.com"):
        if len(parts) >= 2 and parts[0] == "library":
            return {"kind": "ollama", "name": parts[1]}
        if len(parts) >= 2 and parts[0] not in ("search", "blog", "download", "docs"):
            return {"kind": "ollama", "name": f"{parts[0]}/{parts[1]}"}
        raise ValueError("That Ollama link isn't a model page.")
    if u.path.lower().endswith(".gguf"):
        return {"kind": "file", "url": url.strip(), "filename": Path(u.path).name, "host": host}
    raise ValueError("DocuRAG can use a Hugging Face model page, an Ollama model page, or a link to a .gguf file.")


# FUNCTION 27
def resolve_link(url):
    """
    What a model link offers: a Hugging Face page's GGUF files (with size, fit,
    and a recommended one), an Ollama name to download, or a .gguf file's size.
    Looks things up online, so internet access must be on.

    Returns:
        A dict: kind "choices" (repo, files, recommended), "pull" (name), or
        "file" (url, filename, host, size, fit).
    """

    import httpx
    import psutil
    link = read_link(url)
    if link["kind"] == "ollama":
        return {"kind": "pull", "name": link["name"]}
    if not network.internet_allowed():
        raise ValueError("Internet access is off, so the link can't be looked up. Turn it on in Settings > Privacy.")
    where = "huggingface.co" if link["kind"] in ("hf-repo", "hf-file") else link.get("host")
    if where and network.why_blocked(where):
        raise ValueError(f"The link can't be looked up: {network.why_blocked(where)}")
    memory = psutil.virtual_memory().total
    if link["kind"] in ("hf-repo", "hf-file"):
        try:
            with network.purpose(f"Looking up {link['repo']} on Hugging Face"):
                r = httpx.get(f"{HF_API}{link['repo']}", params={"blobs": "true"}, timeout=15, follow_redirects=True)
        except Exception as e:
            raise ValueError(f"Couldn't reach Hugging Face ({type(e).__name__}).")
        if r.status_code in (401, 403, 404):
            raise ValueError(f"Hugging Face has no public model called {link['repo']} (it may be private or gated).")
        if r.status_code != 200:
            raise ValueError(f"Hugging Face answered with an error ({r.status_code}).")
        files = []
        for sib in r.json().get("siblings", []):
            name = sib.get("rfilename", "")
            if not name.lower().endswith(".gguf"):
                continue
            size = int((sib.get("lfs") or {}).get("size") or sib.get("size") or 0)
            quant, split = _quant(name), bool(SPLIT.search(Path(name).stem))
            files.append({"file": name, "size": size, "quant": quant, "fit": fit(size, memory) if size else None,
                          "split": split, "usable": not split and (quant is not None or size > 0),
                          "pull": f"hf.co/{link['repo']}:{quant}" if quant and not split else None,
                          "url": f"https://huggingface.co/{link['repo']}/resolve/main/{name}"})
        if link["kind"] == "hf-file":
            one = next((f for f in files if f["file"] == link["file"]), None)
            if one is None:
                raise ValueError("That file isn't in the model page's list.")
            files = [one]
        if not files:
            raise ValueError(f"{link['repo']} has no GGUF files, the format Ollama uses.")
        files.sort(key=lambda f: f["size"])
        good = [f for f in files if f["usable"] and f["fit"] == "comfortable"]
        pick = next((f for f in reversed(good) if (f["quant"] or "").startswith("Q4_K_M")), None) or (good[-1] if good else None)

        return {"kind": "choices", "repo": link["repo"], "files": files, "recommended": pick["file"] if pick else None, "memory": memory}
    try:
        with network.purpose(f"Checking a model file on {link['host']}"):
            r = httpx.head(link["url"], timeout=15, follow_redirects=True)
    except Exception as e:
        raise ValueError(f"Couldn't reach {link['host']} ({type(e).__name__}).")
    if r.status_code >= 400:
        raise ValueError(f"{link['host']} answered with an error ({r.status_code}).")
    size = int(r.headers.get("content-length") or 0)

    return {"kind": "file", "url": link["url"], "filename": link["filename"], "host": link["host"],
            "size": size, "fit": fit(size, memory) if size else None}


# FUNCTION 28
def start_link_download(url, name=None):
    """
    Downloads a .gguf file from a link itself (through DocuRAG's network guard),
    beside Ollama's models, then adds it to Ollama; the downloaded copy is
    deleted afterward. Follow it with import_status(); cancel_job() stops it.

    Raises:
        ValueError: If the link, the name, internet access, or free space won't do.
    """

    link = read_link(url)
    if link["kind"] == "hf-file":
        filename, fetch = Path(link["file"]).name, link["url"]
    elif link["kind"] == "file":
        filename, fetch = link["filename"], link["url"]
    else:
        raise ValueError("That link isn't a single .gguf file.")
    if not network.internet_allowed():
        raise ValueError("Internet access is off, so nothing can be downloaded. Turn it on in Settings > Privacy.")
    from urllib.parse import urlparse
    where = urlparse(fetch).hostname
    if where and network.why_blocked(where):
        raise ValueError(f"Nothing can be downloaded from {where}: {network.why_blocked(where)}")
    model = (name or suggest_name(filename)).strip().lower()
    if not NAME.match(model):
        raise ValueError("Use a name with lowercase letters, digits, dots, dashes, or underscores (and optionally :tag).")
    if _full(model) in {_full(r["model"]) for r in list_local()["models"]}:
        raise ValueError(f"A model named {model} is already installed; choose another name.")
    job = {"id": uuid.uuid4().hex, "kind": "link", "model": model, "state": "running", "step": "download",
           "completed": 0, "total": 0, "size": 0, "message": None, "cancel": False}
    _jobs[job["id"]] = job
    target = upload_path(job["id"])

    def run():
        import httpx
        host = _check_url(fetch).hostname
        try:
            with network.purpose(f"Downloading {filename} from {host}"):
                with httpx.stream("GET", fetch, timeout=30, follow_redirects=True) as r:
                    if r.status_code >= 400:
                        raise OSError(f"{host} answered with an error ({r.status_code})")
                    total = int(r.headers.get("content-length") or 0)
                    job.update(total=total, size=total)
                    free = shutil.disk_usage(_probe()).free
                    if total and 2 * total + ROOM > free:
                        raise OSError(f"not enough free space: it needs about {(2 * total + ROOM) / 1e9:.1f} GB "
                                      f"while it's added, and {free / 1e9:.1f} GB is free")
                    with open(target, "wb") as out:
                        for chunk in r.iter_bytes():                  # as it arrives: live progress, prompt Cancel
                            if job["cancel"]:
                                job.update(state="cancelled", message="Download cancelled; nothing was added.")
                                return
                            out.write(chunk)
                            job["completed"] += len(chunk)
        except Exception as e:
            job.update(state="error", message=f"The download stopped: {e}")
            return
        finally:
            if job["state"] != "running":
                target.unlink(missing_ok=True)
        job["step"] = "copy"
        _add_to_ollama(job, target, filename, delete_after=True)

    threading.Thread(target=run, daemon=True).start()

    return {k: v for k, v in job.items() if k != "cancel"}


# FUNCTION 29
def import_status(job_id):
    """An import job's state, or None for an unknown job."""

    job = _jobs.get(job_id)

    return {k: v for k, v in job.items() if k != "cancel"} if job else None


########################################################################
# ___ SECTION 2: CLOUD MODELS ___
# FUNCTION 30
def cloud_status(provider, model):
    """Whether a cloud model can answer right now, or why not (internet access, API key)."""

    var = KEY_VARS.get(provider)
    if not network.internet_allowed():
        usable, reason = False, "Internet access is off"
    elif network.why_blocked(network.PROVIDER_HOSTS.get(provider, "")):
        usable, reason = False, "Blocked by your Network rules"
    elif var and not os.environ.get(var):
        usable, reason = False, f"{var} isn't set"
    else:
        usable, reason = True, None

    return {"provider": provider, "model": model, "local": False, "usable": usable, "reason": reason}

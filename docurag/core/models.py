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
model ahead of a question, unload it to free its memory right away, and choose
how long Ollama keeps it loaded after use.

Ollama unloads a model a few minutes after its last request by default, and each
request can reset that timer. DocuRAG sends the chosen keep-alive with its own
requests too (see pipeline.build_llm), so the choice holds across answers. The
choice lasts until the API restarts.

P.S. File contains 2 sections and 8 functions.
"""


import os
from datetime import datetime, timezone

from . import network

KEEP_ALIVE = {"default": None, "30m": "30m", "2h": "2h", "until-unloaded": -1}   # choice -> Ollama keep_alive
KEY_VARS = {"anthropic": "ANTHROPIC_API_KEY", "openai": "OPENAI_API_KEY", "google": "GOOGLE_API_KEY",
            "mistral": "MISTRAL_API_KEY", "groq": "GROQ_API_KEY"}   # as in the API's provider list
_keep = {}                                           # Ollama model -> keep-alive choice, for this run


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


########################################################################
# ___ SECTION 2: CLOUD MODELS ___
# FUNCTION 8
def cloud_status(provider, model):
    """Whether a cloud model can answer right now, or why not (internet access, API key)."""

    var = KEY_VARS.get(provider)
    if not network.internet_allowed():
        usable, reason = False, "Internet access is off"
    elif var and not os.environ.get(var):
        usable, reason = False, f"{var} isn't set"
    else:
        usable, reason = True, None

    return {"provider": provider, "model": model, "local": False, "usable": usable, "reason": reason}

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
The network guard: an Internet access switch for DocuRAG, and a log of every
connection it makes to, or refuses from, the world outside this machine.

With internet access off, every connection and name lookup from this process
to anywhere but this machine is refused at the socket level, so no library can
get around it, and Hugging Face downloads are switched to offline. With it on,
outside connections are allowed and logged. Connections within this machine
(Ollama, the web app) are never blocked or logged.

Code with its own network stack (such as the Rust downloader some Hugging Face
versions use) isn't seen by a Python-level guard; the operating system's view
of this process's connections (os_view) shows those too.

P.S. File contains 3 sections, 1 class, and 19 functions.
"""


import contextlib
import contextvars
import errno
import ipaddress
import itertools
import json
import os
import socket
import threading
import time
from collections import deque
from pathlib import Path

from langchain_core.callbacks import BaseCallbackHandler

SETTINGS_FILE = Path(os.environ.get("DOCURAG_NETWORK_FILE", ".docurag/network.json"))
DEFAULT_INTERNET = os.environ.get("INTERNET", "on").strip().lower() not in ("0", "off", "false", "no")
LOCAL_NAMES = {"localhost", "localhost.localdomain", "ip6-localhost", "ip6-loopback"}
KNOWN_HOSTS = (                                 # host name ending -> what it is
    ("anthropic.com", "Anthropic (cloud model)"),
    ("openai.com", "OpenAI (cloud model)"),
    ("huggingface.co", "Hugging Face (model download)"),
    ("hf.co", "Hugging Face (model download)"),
    ("ollama.ai", "Ollama model registry"),
    ("ollama.com", "Ollama model registry"),
)
MAX_EVENTS = 300
MAX_TEXT = 20_000                               # characters of a request kept for the log

_state = {"internet": None, "installed": False, "offline_env": False}
_events = deque(maxlen=MAX_EVENTS)
_lock = threading.Lock()
_ids = itertools.count(1)
_names = {}                                     # address -> host name it was looked up as
_purpose = contextvars.ContextVar("docurag_network_purpose", default=None)
_tags = contextvars.ContextVar("docurag_request_tags", default=None)        # facts added to logged requests
_real = {}


########################################################################
# ___ SECTION 1: THE SWITCH ___
# FUNCTION 1
def internet_allowed():
    """Whether DocuRAG may connect outside this machine (saved setting, else INTERNET, else on)."""

    if _state["internet"] is None:
        try:
            _state["internet"] = bool(json.loads(SETTINGS_FILE.read_text(encoding="utf-8"))["internet"])
        except (OSError, ValueError, KeyError, TypeError):
            _state["internet"] = DEFAULT_INTERNET

    return _state["internet"]


# FUNCTION 2
def set_internet(allowed):
    """
    Turns internet access on or off for DocuRAG, saves the choice, and logs it.

    Args:
        allowed: True to allow outside connections, False to refuse them.
    """

    _state["internet"] = bool(allowed)
    SETTINGS_FILE.parent.mkdir(parents=True, exist_ok=True)
    SETTINGS_FILE.write_text(json.dumps({"internet": bool(allowed)}), encoding="utf-8")
    _apply_offline_env()
    record("setting", "allowed" if allowed else "blocked", purpose="Internet access turned " + ("on" if allowed else "off"))


# FUNCTION 3
def _apply_offline_env():
    """Keeps Hugging Face's own offline switch in step, so downloads can't even start when off."""

    if not internet_allowed():
        if os.environ.get("HF_HUB_OFFLINE") is None:
            os.environ["HF_HUB_OFFLINE"] = "1"
            _state["offline_env"] = True
    elif _state["offline_env"]:
        os.environ.pop("HF_HUB_OFFLINE", None)
        _state["offline_env"] = False
    try:
        import sys
        if "huggingface_hub.constants" in sys.modules:       # read once at import: keep it in step
            sys.modules["huggingface_hub.constants"].HF_HUB_OFFLINE = not internet_allowed() or \
                os.environ.get("HF_HUB_OFFLINE", "").upper() in ("1", "TRUE", "YES", "ON")
    except Exception:
        pass


# FUNCTION 4
def is_local(host):
    """Whether an address or host name is this machine (loopback), which is always allowed."""

    if host in (None, ""):
        return True
    name = str(host).strip("[]").lower()
    if name in LOCAL_NAMES or name.endswith(".localhost"):
        return True
    try:
        ip = ipaddress.ip_address(name.split("%")[0])
    except ValueError:
        return False                                         # any other name is outside
    if getattr(ip, "ipv4_mapped", None):
        ip = ip.ipv4_mapped

    return ip.is_loopback or ip.is_unspecified


########################################################################
# ___ SECTION 2: THE LOG ___
# FUNCTION 5
def describe(host):
    """What an outside host is, for the log ("Anthropic (cloud model)"), or None."""

    name = (_names.get(host) or host or "").lower()
    for ending, label in KNOWN_HOSTS:
        if name == ending or name.endswith("." + ending):
            return label

    return None


# FUNCTION 6
def record(kind, status, host=None, port=None, purpose=None, detail=None, size=None):
    """
    Adds an event to the log.

    Args:
        kind: "connection", "lookup", "request", "incoming", or "setting".
        status: "allowed", "blocked", or "refused".
        host, port: Where it went (or came from).
        purpose: Why, in words; defaults to what the current code says it's doing.
        detail: Extra data, such as the text sent to a cloud model.
        size: Characters sent, when known.
    """

    context = _purpose.get()
    event = {"id": next(_ids), "at": int(time.time() * 1000), "kind": kind, "status": status,
             "host": _names.get(host, host) if host else None, "address": host if host and _names.get(host) else None,
             "port": port, "purpose": purpose or (context or {}).get("label") or describe(host),
             "detail": detail, "size": size}
    with _lock:
        _events.append(event)


# FUNCTION 7
def events(limit=200):
    """The most recent events, newest first."""

    with _lock:
        items = list(_events)[-limit:]

    return list(reversed(items))


# FUNCTION 8
@contextlib.contextmanager
def tagged(**tags):
    """Adds facts to the requests logged inside the block (e.g. whose instructions were sent)."""

    token = _tags.set({**(_tags.get() or {}), **tags})
    try:
        yield
    finally:
        _tags.reset(token)


# FUNCTION 9
def clear():
    """Empties the log (the Internet access setting stays as it is)."""

    with _lock:
        _events.clear()


# FUNCTION 10
@contextlib.contextmanager
def purpose(label):
    """Labels the connections made inside the block ("Downloading model X")."""

    token = _purpose.set({"label": label})
    try:
        yield
    finally:
        _purpose.reset(token)


# CLASS 1
class RequestLog(BaseCallbackHandler):
    """Records exactly what is sent to a cloud model, one entry per request."""

    def __init__(self, provider, model):
        self.provider, self.model = provider, model

    def on_chat_model_start(self, serialized, messages, **kwargs):
        parts = []
        for batch in messages:
            for m in batch:
                text = m.content if isinstance(m.content, str) else json.dumps(m.content, ensure_ascii=False)
                parts.append({"role": getattr(m, "type", "message"), "text": text})
        total = sum(len(p["text"]) for p in parts)
        kept, shown = [], 0
        for p in parts:
            room = max(0, MAX_TEXT - shown)
            kept.append({"role": p["role"], "text": p["text"][:room], "cut": len(p["text"]) > room})
            shown += min(len(p["text"]), room)
        record("request", "allowed" if internet_allowed() else "blocked", host=self.provider,
               purpose=f"Sent to {self.provider}, {self.model}", detail={"messages": kept, **(_tags.get() or {})}, size=total)


########################################################################
# ___ SECTION 3: THE GUARD ___
# FUNCTION 11
def _refuse(host, port, kind):
    """Logs a refused connection or lookup and returns the error to raise."""

    record(kind, "blocked", host=host, port=port)
    return PermissionError(errno.EACCES, f"Internet access is off in DocuRAG (refused {host}:{port})")


# FUNCTION 12
def _target(address):
    """The host and port a socket address points at, or (None, None) for local sockets."""

    if isinstance(address, tuple) and len(address) >= 2:
        return address[0], address[1]

    return None, None


# FUNCTION 13
def _connect(sock, address):
    host, port = _target(address)
    if host is not None and not is_local(host):
        if not internet_allowed():
            raise _refuse(host, port, "connection")
        record("connection", "allowed", host=host, port=port)

    return _real["connect"](sock, address)


# FUNCTION 14
def _connect_ex(sock, address):
    host, port = _target(address)
    if host is not None and not is_local(host):
        if not internet_allowed():
            _refuse(host, port, "connection")
            return errno.EACCES
        record("connection", "allowed", host=host, port=port)

    return _real["connect_ex"](sock, address)


# FUNCTION 15
def _getaddrinfo(host, port, *args, **kwargs):
    name = host.decode() if isinstance(host, bytes) else host
    if name is not None and not is_local(name):
        try:
            ipaddress.ip_address(str(name).strip("[]").split("%")[0])
            literal = True
        except ValueError:
            literal = False
        if not literal:
            if not internet_allowed():                      # don't even ask the DNS server
                record("lookup", "blocked", host=name, port=port)
                raise socket.gaierror(socket.EAI_NONAME, f"Internet access is off in DocuRAG (no lookup of {name})")
            results = _real["getaddrinfo"](host, port, *args, **kwargs)
            for *_rest, sockaddr in results:
                if sockaddr:
                    _names[sockaddr[0]] = name
            return results

    return _real["getaddrinfo"](host, port, *args, **kwargs)


# FUNCTION 16
def install():
    """Puts the guard in place for this process (once) and applies the saved setting."""

    if _state["installed"]:
        _apply_offline_env()
        return
    _real.update(connect=socket.socket.connect, connect_ex=socket.socket.connect_ex, getaddrinfo=socket.getaddrinfo)
    socket.socket.connect = _connect
    socket.socket.connect_ex = _connect_ex
    socket.getaddrinfo = _getaddrinfo
    _state["installed"] = True
    _apply_offline_env()


# FUNCTION 17
def installed():
    """Whether the guard is in place in this process."""

    return _state["installed"] and socket.socket.connect is _connect


# FUNCTION 18
def os_view():
    """
    What the operating system reports for this process right now, independent of
    the guard's own log: where it listens, and any open connections outside.

    Returns:
        A dict with listening (addresses) and outside (connections, with the
        host name when known and whether the guard logged it).
    """

    try:
        import psutil
        conns = psutil.Process().net_connections(kind="inet")
    except Exception as e:
        return {"listening": [], "outside": [], "error": str(e)}
    logged = {e["address"] or e["host"] for e in events(MAX_EVENTS) if e["kind"] == "connection"}
    listening = sorted({f"{c.laddr.ip}:{c.laddr.port}" for c in conns if c.status == psutil.CONN_LISTEN})
    outside = []
    for c in conns:
        if c.raddr and not is_local(c.raddr.ip):
            outside.append({"address": f"{c.raddr.ip}:{c.raddr.port}", "host": _names.get(c.raddr.ip),
                            "what": describe(c.raddr.ip), "state": c.status,
                            "logged": c.raddr.ip in logged or _names.get(c.raddr.ip) in logged})

    return {"listening": listening, "outside": outside}


# FUNCTION 19
def summary():
    """Counts for the header indicator and the Network view."""

    items = events(MAX_EVENTS)

    def count(kind, status):
        return sum(1 for e in items if e["kind"] == kind and e["status"] == status)

    return {"internet": internet_allowed(), "guard": installed(),
            "connections": count("connection", "allowed"), "blocked": count("connection", "blocked") + count("lookup", "blocked"),
            "requests": count("request", "allowed"), "refused_incoming": count("incoming", "refused")}

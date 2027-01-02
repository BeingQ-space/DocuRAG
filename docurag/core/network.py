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
outside connections are allowed and logged, except where the user's rules say
otherwise: a rule allows or blocks one destination and everything under it
(a rule for googleapis.com covers storage.googleapis.com), and the default
policy decides destinations no rule covers. Internet access off beats every
rule. Connections within this machine (Ollama, the web app) are never blocked
or logged.

Code with its own network stack (such as the Rust downloader some Hugging Face
versions use) isn't seen by a Python-level guard; the operating system's view
of this process's connections (os_view) shows those too.

P.S. File contains 3 sections, 1 class, and 33 functions.
"""


import contextlib
import contextvars
import errno
import ipaddress
import itertools
import json
import os
import re
import socket
import sys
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
POLICIES = ("allow", "block")                  # what happens to destinations no rule covers
NAME_RULE = re.compile(r"^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,63}$")
PROVIDER_HOSTS = {                              # where each cloud provider's requests go
    "anthropic": "api.anthropic.com",
    "openai": "api.openai.com",
    "google": "generativelanguage.googleapis.com",
    "mistral": "api.mistral.ai",
    "groq": "api.groq.com",
}
MAX_EVENTS = 300
MAX_TEXT = 20_000                               # characters of a request kept for the log

_state = {"internet": None, "policy": "allow", "rules": {}, "installed": False, "offline_env": False}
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

    _load()
    return _state["internet"]


# FUNCTION 2
def _load():
    """Reads the saved switch, rules, and policy once; anything unreadable falls back to the defaults."""

    if _state["internet"] is not None:
        return
    try:
        saved = json.loads(SETTINGS_FILE.read_text(encoding="utf-8"))
        if not isinstance(saved, dict):
            raise ValueError
    except (OSError, ValueError):
        saved = {}
    _state["internet"] = bool(saved["internet"]) if isinstance(saved.get("internet"), bool) else DEFAULT_INTERNET
    _state["policy"] = saved.get("policy") if saved.get("policy") in POLICIES else "allow"
    rules = saved.get("rules") if isinstance(saved.get("rules"), dict) else {}
    _state["rules"] = {d: a for d, a in rules.items() if valid_rule(d) and a in POLICIES}


# FUNCTION 3
def _save():
    """Saves the switch, the rules, and the policy together (one never overwrites the others)."""

    SETTINGS_FILE.parent.mkdir(parents=True, exist_ok=True)
    SETTINGS_FILE.write_text(json.dumps({"internet": _state["internet"], "policy": _state["policy"],
                                         "rules": _state["rules"]}, indent=2, sort_keys=True), encoding="utf-8")


# FUNCTION 4
def set_internet(allowed):
    """
    Turns internet access on or off for DocuRAG, saves the choice, and logs it.

    Args:
        allowed: True to allow outside connections, False to refuse them.
    """

    _load()
    _state["internet"] = bool(allowed)
    _save()
    _apply_offline_env()
    record("setting", "allowed" if allowed else "blocked", purpose="Internet access turned " + ("on" if allowed else "off"))


# FUNCTION 5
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


# FUNCTION 6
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


# FUNCTION 7
def valid_rule(target):
    """Whether a rule target is a host name (example.com, api.example.com) or an IP address."""

    target = str(target or "").strip().lower()
    try:
        ipaddress.ip_address(target)
        return True
    except ValueError:
        return bool(NAME_RULE.match(target))


# FUNCTION 8
def rules():
    """The user's rules, {destination: "allow" | "block"}, and the default policy."""

    _load()
    return dict(_state["rules"]), _state["policy"]


# FUNCTION 9
def set_rule(target, action):
    """
    Allows or blocks one destination and everything under it, saved for next time.

    Raises:
        ValueError: If the target isn't a host name or an address, or the action isn't allow or block.
    """

    target = str(target or "").strip().lower().rstrip(".")
    if not valid_rule(target):
        raise ValueError(f"{target or 'That'} isn't a host name like example.com or an IP address.")
    if action not in POLICIES:
        raise ValueError("A rule either allows or blocks.")
    _load()
    _state["rules"][target] = action
    _save()
    record("setting", "allowed" if action == "allow" else "blocked", purpose=f"Rule: {action} {target}")


# FUNCTION 10
def remove_rule(target):
    """Removes a rule; the destination then follows the default policy. Returns whether one existed."""

    _load()
    target = str(target or "").strip().lower()
    existed = _state["rules"].pop(target, None) is not None
    if existed:
        _save()
        record("setting", "allowed", purpose=f"Rule removed: {target}")
    return existed


# FUNCTION 11
def set_policy(policy):
    """
    What happens to destinations no rule covers: "allow" (the default) or "block",
    which allows only the destinations with an allow rule.
    """

    if policy not in POLICIES:
        raise ValueError("The default is either allow or block.")
    _load()
    _state["policy"] = policy
    _save()
    record("setting", "allowed" if policy == "allow" else "blocked",
           purpose="Default: allow anything not blocked" if policy == "allow" else "Default: block anything not allowed")


# FUNCTION 12
def matching_rule(host):
    """The most specific rule covering a host (api.example.com, then example.com), or None."""

    _load()
    name = str(host or "").strip("[]").lower().rstrip(".")
    if name in _state["rules"]:
        return name
    try:
        ipaddress.ip_address(name.split("%")[0])
        return None                                          # an address matches only its own rule
    except ValueError:
        pass
    labels = name.split(".")
    for i in range(1, len(labels) - 1):
        parent = ".".join(labels[i:])
        if parent in _state["rules"]:
            return parent
    return None


# FUNCTION 13
def decide(host):
    """
    Whether DocuRAG may reach a host, and why.

    Args:
        host: A host name, or an address (looked up as a name earlier, when known).

    Returns:
        (allowed, reason): reason is None when allowed, else "internet" (access is
        off), "rule:<destination>" (the user's rule), or "policy" (no allow rule
        while the default is block).
    """

    if is_local(host):
        return True, None
    if not internet_allowed():
        return False, "internet"
    for name in (n for n in (_names.get(host), host) if n):
        rule = matching_rule(name)
        if rule:
            action = _state["rules"][rule]
            return action == "allow", (None if action == "allow" else f"rule:{rule}")
    return (True, None) if _state["policy"] == "allow" else (False, "policy")


# FUNCTION 14
def why_blocked(host):
    """A sentence saying why a host can't be reached, or None if it can."""

    allowed, reason = decide(host)
    if allowed:
        return None
    if reason == "internet":
        return "Internet access is off. Turn it on in Settings > Privacy or the Network tab."
    if reason == "policy":
        return f"{host} isn't on your allowed list. Allow it in the Network tab."
    return f"Your rule in the Network tab blocks {reason.split(':', 1)[1]}."


########################################################################
# ___ SECTION 2: THE LOG ___
# FUNCTION 15
def describe(host):
    """What an outside host is, for the log ("Anthropic (cloud model)"), or None."""

    name = (_names.get(host) or host or "").lower()
    for ending, label in KNOWN_HOSTS:
        if name == ending or name.endswith("." + ending):
            return label

    return None


# FUNCTION 16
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


# FUNCTION 17
def events(limit=200):
    """The most recent events, newest first."""

    with _lock:
        items = list(_events)[-limit:]

    return list(reversed(items))


# FUNCTION 18
@contextlib.contextmanager
def tagged(**tags):
    """Adds facts to the requests logged inside the block (e.g. whose instructions were sent)."""

    token = _tags.set({**(_tags.get() or {}), **tags})
    try:
        yield
    finally:
        _tags.reset(token)


# FUNCTION 19
def clear():
    """Empties the log (the Internet access setting stays as it is)."""

    with _lock:
        _events.clear()


# FUNCTION 20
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
        record("request", "allowed" if decide(PROVIDER_HOSTS.get(self.provider, self.provider))[0] else "blocked", host=self.provider,
               purpose=f"Sent to {self.provider}, {self.model}", detail={"messages": kept, **(_tags.get() or {})}, size=total)


########################################################################
# ___ SECTION 3: THE GUARD ___
# FUNCTION 21
def _refuse(host, port, kind, reason="internet"):
    """Logs a refused connection or lookup, with why, and returns the error to raise."""

    rule = reason.split(":", 1)[1] if reason.startswith("rule:") else None
    detail = {"rule": rule} if rule else ({"policy": "block"} if reason == "policy" else None)
    record(kind, "blocked", host=host, port=port, detail=detail)
    if reason == "internet":
        return PermissionError(errno.EACCES, f"Internet access is off in DocuRAG (refused {host}:{port})")
    why = f"your rule for {rule}" if rule else "your default, which blocks anything not allowed"
    return PermissionError(errno.EACCES, f"Blocked by {why} in DocuRAG's Network tab (refused {host}:{port})")


# FUNCTION 22
def _target(address):
    """The host and port a socket address points at, or (None, None) for local sockets."""

    if isinstance(address, tuple) and len(address) >= 2:
        return address[0], address[1]

    return None, None


# FUNCTION 23
def _connect(sock, address):
    host, port = _target(address)
    if host is not None and not is_local(host):
        allowed, reason = decide(host)
        if not allowed:
            raise _refuse(host, port, "connection", reason)
        record("connection", "allowed", host=host, port=port)

    return _real["connect"](sock, address)


# FUNCTION 24
def _connect_ex(sock, address):
    host, port = _target(address)
    if host is not None and not is_local(host):
        allowed, reason = decide(host)
        if not allowed:
            _refuse(host, port, "connection", reason)
            return errno.EACCES
        record("connection", "allowed", host=host, port=port)

    return _real["connect_ex"](sock, address)


# FUNCTION 25
def _getaddrinfo(host, port, *args, **kwargs):
    name = host.decode() if isinstance(host, bytes) else host
    if name is not None and not is_local(name):
        try:
            ipaddress.ip_address(str(name).strip("[]").split("%")[0])
            literal = True
        except ValueError:
            literal = False
        if not literal:
            allowed, reason = decide(name)
            if not allowed:                                 # don't even ask the DNS server
                _refuse(name, port, "lookup", reason)
                raise socket.gaierror(socket.EAI_NONAME, f"Blocked in DocuRAG (no lookup of {name}): "
                                      + ("internet access is off" if reason == "internet" else "see the Network tab"))
            results = _real["getaddrinfo"](host, port, *args, **kwargs)
            for *_rest, sockaddr in results:
                if sockaddr:
                    _names[sockaddr[0]] = name
            return results

    return _real["getaddrinfo"](host, port, *args, **kwargs)


# FUNCTION 26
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


# FUNCTION 27
def installed():
    """Whether the guard is in place in this process."""

    return _state["installed"] and socket.socket.connect is _connect


# FUNCTION 28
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


# FUNCTION 29
def local_details():
    """
    This machine's own network details, read locally (nothing leaves the machine):
    its addresses on each network, and the DNS servers the system uses.

    Returns:
        {"addresses": [{"interface", "family", "address", "private"}], "dns": [servers]}
    """

    addresses = []
    try:
        import psutil
        up = {name: s.isup for name, s in psutil.net_if_stats().items()}
        for name, items in psutil.net_if_addrs().items():
            if not up.get(name, True):
                continue
            for a in items:
                if a.family not in (socket.AF_INET, socket.AF_INET6):
                    continue
                address = a.address.split("%")[0]
                try:
                    ip = ipaddress.ip_address(address)
                except ValueError:
                    continue
                if ip.is_loopback or ip.is_link_local:
                    continue                                 # this machine only, or this cable only
                addresses.append({"interface": name, "family": "IPv4" if ip.version == 4 else "IPv6",
                                  "address": address, "private": ip.is_private})
    except Exception:
        pass

    return {"addresses": sorted(addresses, key=lambda a: (a["interface"], a["family"])), "dns": dns_servers()}


# FUNCTION 30
def dns_servers():
    """The DNS servers the system uses: from macOS's resolver, else /etc/resolv.conf."""

    found = []
    if sys.platform == "win32":
        try:
            import subprocess
            out = subprocess.run(["powershell", "-NoProfile", "-Command",
                                  "(Get-DnsClientServerAddress).ServerAddresses"],
                                 capture_output=True, text=True, timeout=5,
                                 creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)).stdout
            found = windows_dns(out)
        except Exception:
            pass
    elif sys.platform == "darwin":
        try:
            import subprocess
            out = subprocess.run(["scutil", "--dns"], capture_output=True, text=True, timeout=3).stdout
            for line in out.splitlines():
                line = line.strip()
                if line.startswith("nameserver[") and ":" in line:
                    found.append(line.split(":", 1)[1].strip())
        except Exception:
            pass
    if not found:
        try:
            for line in Path("/etc/resolv.conf").read_text().splitlines():
                parts = line.split()
                if len(parts) >= 2 and parts[0] == "nameserver":
                    found.append(parts[1])
        except OSError:
            pass

    return list(dict.fromkeys(found))                        # in order, once each


# FUNCTION 31
def windows_dns(text):
    """The DNS servers in PowerShell's list (one address per line), each once, without link-local ones."""

    out = []
    for line in (text or "").splitlines():
        value = line.strip()
        try:
            ip = ipaddress.ip_address(value.split("%")[0])
        except ValueError:
            continue
        if not ip.is_link_local and value not in out:
            out.append(value)

    return out


# FUNCTION 32
def public_ip():
    """
    Your public address, as websites see it. Only by asking an outside service
    (api.ipify.org), so only when you ask; it goes through the guard and your
    rules like any connection, and the answer isn't kept or logged.

    Raises:
        ValueError: If internet access or a rule blocks the service, or it can't be reached.
    """

    host = "api.ipify.org"
    blocked = why_blocked(host)
    if blocked:
        raise ValueError(f"Your public address can't be checked: {blocked}")
    import httpx
    try:
        with purpose("Checking your public address (you asked)"):
            reply = httpx.get(f"https://{host}?format=json", timeout=10).json()
        address = str(reply.get("ip", ""))
        ipaddress.ip_address(address)
    except Exception as e:
        raise ValueError(f"Your public address couldn't be checked: {e}")

    return address


# FUNCTION 33
def summary():
    """Counts for the header indicator and the Network view."""

    items = events(MAX_EVENTS)

    def count(kind, status):
        return sum(1 for e in items if e["kind"] == kind and e["status"] == status)

    current, policy = rules()
    return {"internet": internet_allowed(), "guard": installed(), "policy": policy, "rules": current,
            "connections": count("connection", "allowed"), "blocked": count("connection", "blocked") + count("lookup", "blocked"),
            "requests": count("request", "allowed"), "refused_incoming": count("incoming", "refused")}

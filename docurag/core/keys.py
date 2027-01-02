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
API keys for cloud models, kept in the operating system's secure store (the
macOS Keychain; Secret Service on Linux) rather than in the browser or a project
file. A key saved here is used instead of one in .env; removing it falls back to
.env. Keys leave this module only for the provider they belong to, or when the
person at this machine asks to see one (reveal); the status reports only where a
key comes from and its last four characters.

Where no secure store exists (as in a Docker container), keys come from .env.

P.S. File contains 2 sections and 12 functions.
"""


import os
import re
from pathlib import Path

from . import network

SERVICE = "DocuRAG"
PROVIDERS = {                                   # provider -> (environment variable, name)
    "anthropic": ("ANTHROPIC_API_KEY", "Anthropic"),
    "openai": ("OPENAI_API_KEY", "OpenAI"),
    "google": ("GOOGLE_API_KEY", "Google"),
    "mistral": ("MISTRAL_API_KEY", "Mistral"),
    "groq": ("GROQ_API_KEY", "Groq"),
}
CHECKS = {                                      # provider -> (URL listing its models, how the key is sent)
    "anthropic": ("https://api.anthropic.com/v1/models", lambda k: {"x-api-key": k, "anthropic-version": "2023-06-01"}),
    "openai": ("https://api.openai.com/v1/models", lambda k: {"Authorization": f"Bearer {k}"}),
    "google": ("https://generativelanguage.googleapis.com/v1beta/models", lambda k: {"x-goog-api-key": k}),
    "mistral": ("https://api.mistral.ai/v1/models", lambda k: {"Authorization": f"Bearer {k}"}),
    "groq": ("https://api.groq.com/openai/v1/models", lambda k: {"Authorization": f"Bearer {k}"}),
}
# Set outside DocuRAG (the shell, Docker), read when this module is first imported,
# which the package does before the .env file is loaded.
_shell = {var: os.environ.get(var) for var, _ in PROVIDERS.values()}
_from_store = set()                             # variables currently set from the secure store


########################################################################
# ___ SECTION 1: WHERE KEYS ARE KEPT ___
# FUNCTION 1
def env_file():
    """The .env file DocuRAG reads (the first one found above this package, as load_dotenv does), or None."""

    for folder in Path(__file__).resolve().parents:
        candidate = folder / ".env"
        if candidate.is_file():
            return candidate

    return None


# FUNCTION 2
def _in_env_file(var):
    """A variable's value in the .env file right now (read fresh), or None."""

    path = env_file()
    if path is None:
        return None
    try:
        from dotenv import dotenv_values
        return dotenv_values(path).get(var) or None
    except Exception:
        return None


# FUNCTION 3
def _fallback(var):
    """The key to use when none is stored: the .env file's, else one set outside DocuRAG."""

    return _in_env_file(var) or _shell.get(var) or None
# FUNCTION 4
def store():
    """
    The operating system's secure store, if there is one.

    Returns:
        (the keyring backend or None, a name for it, e.g. "macOS Keychain")
    """

    try:
        import keyring
        from keyring.backends import fail
        backend = keyring.get_keyring()
    except Exception:
        return None, None
    if isinstance(backend, fail.Keyring):
        return None, None
    name = type(backend).__module__
    label = "macOS Keychain" if "macOS" in name or "OS_X" in name else "your system's secure store"

    return backend, label


# FUNCTION 5
def load_into_environment():
    """At startup: puts keys from the secure store where the model libraries look for them."""

    backend, _ = store()
    if backend is None:
        return
    for provider, (var, _name) in PROVIDERS.items():
        try:
            key = backend.get_password(SERVICE, provider)
        except Exception:
            key = None
        if key:
            os.environ[var] = key
            _from_store.add(var)


# FUNCTION 6
def status():
    """
    Where each provider's key comes from, without the key itself.

    Returns:
        A dict: store (name or None) and providers, each with its source
        ("store", "env", or None), its last four characters, and whether a
        stored key is overriding one in .env.
    """

    _backend, label = store()
    rows = []
    for provider, (var, name) in PROVIDERS.items():
        key = os.environ.get(var) or ""
        if var in _from_store:
            source = "store"
        elif key and key == _in_env_file(var):
            source = "env"                                   # the .env file, which DocuRAG can edit
        elif key:
            source = "environment"                           # the shell or Docker: outside DocuRAG
        else:
            source = None
        rows.append({"provider": provider, "name": name, "variable": var, "source": source,
                     "ends": key[-4:] if len(key) >= 8 else None,
                     "overrides_env": source == "store" and bool(_fallback(var))})

    return {"store": label, "providers": rows}


# FUNCTION 7
def save(provider, key):
    """
    Saves a key in the secure store and uses it right away.

    Raises:
        ValueError: For an unknown provider, a key that can't be right, or no secure store.
    """

    if provider not in PROVIDERS:
        raise ValueError(f"Unknown provider: {provider}")
    key = (key or "").strip()
    if not (8 <= len(key) <= 500) or re.search(r"\s", key):
        raise ValueError("That doesn't look like an API key (it should be one unbroken line of characters).")
    backend, _ = store()
    if backend is None:
        raise ValueError("There's no secure store on this system; put the key in .env instead.")
    backend.set_password(SERVICE, provider, key)
    var = PROVIDERS[provider][0]
    os.environ[var] = key
    _from_store.add(var)


# FUNCTION 8
def remove(provider):
    """Removes a provider's key from the secure store; a key in .env, if any, is used again."""

    if provider not in PROVIDERS:
        raise ValueError(f"Unknown provider: {provider}")
    backend, _ = store()
    if backend is not None:
        try:
            backend.delete_password(SERVICE, provider)
        except Exception:
            pass                                             # wasn't stored
    var = PROVIDERS[provider][0]
    if var in _from_store:
        _from_store.discard(var)
        if _fallback(var):
            os.environ[var] = _fallback(var)
        else:
            os.environ.pop(var, None)


# FUNCTION 9
def reveal(provider):
    """
    The key in use for a provider, for the person at this machine to see or copy
    (the API only answers this machine). Never logged.

    Raises:
        ValueError: For an unknown provider or when there's no key.
    """

    if provider not in PROVIDERS:
        raise ValueError(f"Unknown provider: {provider}")
    key = os.environ.get(PROVIDERS[provider][0])
    if not key:
        raise ValueError("There's no key to show.")

    return key


# FUNCTION 10
def remove_from_env_file(provider):
    """
    Deletes a provider's key line from the .env file (the whole line, so the key
    isn't left behind in a comment) and stops using it, unless a stored key is in use.

    Raises:
        ValueError: If the key isn't in the .env file (it may be set in the shell or
            Docker), or the file can't be changed.
    """

    if provider not in PROVIDERS:
        raise ValueError(f"Unknown provider: {provider}")
    var = PROVIDERS[provider][0]
    path = env_file()
    if path is None or not _in_env_file(var):
        raise ValueError(f"{var} isn't in a .env file DocuRAG can change; if it's set in your shell or Docker, remove it there.")
    pattern = re.compile(rf"^\s*(export\s+)?{re.escape(var)}\s*=")
    try:
        lines = path.read_text(encoding="utf-8").splitlines(keepends=True)
        kept = [line for line in lines if not pattern.match(line)]
        tmp = path.with_name(path.name + ".docurag-tmp")
        tmp.write_text("".join(kept), encoding="utf-8")
        tmp.replace(path)                                    # all at once: no half-written .env
    except OSError as e:
        raise ValueError(f"Couldn't change {path.name} ({e.strerror}); delete the {var} line yourself.")
    if var not in _from_store:
        if _shell.get(var):
            os.environ[var] = _shell[var]
        else:
            os.environ.pop(var, None)


########################################################################
# ___ SECTION 2: CHECKING A KEY ___
# FUNCTION 11
def _describe(code):
    """What a provider's answer to the check means, in words."""

    if code == 200:
        return True, "The key works."
    if code in (401, 403):
        return False, "The provider rejected this key."
    if code == 429:
        return True, "The key works, but the provider says you're over a rate limit right now."

    return False, f"The provider answered with an error ({code})."


# FUNCTION 12
def check(provider):
    """
    Checks a provider's key by asking for its list of models: a minimal request,
    shown in the Network view, and refused when internet access is off.

    Returns:
        A dict: ok (True or False) and a message.
    """

    if provider not in CHECKS:
        return {"ok": False, "message": f"Unknown provider: {provider}"}
    key = os.environ.get(PROVIDERS[provider][0])
    if not key:
        return {"ok": False, "message": "There's no key to check."}
    if not network.internet_allowed():
        return {"ok": False, "message": "Internet access is off, so the key can't be checked."}
    import httpx
    from urllib.parse import urlparse
    url, headers = CHECKS[provider]
    if network.why_blocked(urlparse(url).hostname):
        return {"ok": False, "message": f"The key can't be checked: {network.why_blocked(urlparse(url).hostname)}"}
    try:
        with network.purpose(f"Checking your {PROVIDERS[provider][1]} API key"):
            code = httpx.get(url, headers=headers(key), timeout=10).status_code
    except Exception as e:
        return {"ok": False, "message": f"Couldn't reach {PROVIDERS[provider][1]} ({type(e).__name__})."}
    ok, message = _describe(code)

    return {"ok": ok, "message": message}

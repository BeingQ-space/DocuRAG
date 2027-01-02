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
Who may reach DocuRAG's data: an access key every API request must carry, and
files only your account can read.

The key is random, saved in a file only your account can read, and kept until
you make a new one. The launcher opens the web app with it in the link; other
programs and other accounts on this machine don't have it, so the API refuses
them. Malware running as your own account could read the file too: the
operating system's account boundary is where any app's protection ends.

Run `uv run python -m docurag.core.access` to print the link (add --new for a
new key, which signs out every browser that had the old one).

P.S. File contains 2 sections and 8 functions.
"""


import hmac
import os
import secrets
import stat
import sys
from pathlib import Path

KEY_FILE = Path(os.environ.get("DOCURAG_KEY_FILE", ".docurag/api-key"))
HEADER = "X-DocuRAG-Key"
WEB_APP = os.environ.get("DOCURAG_WEB_APP", "http://localhost:3000")
PRIVATE = ("pdf_db", "chroma_db", ".docurag", ".env")   # what holds your documents, index, settings, and keys
_cache = {"key": None}


########################################################################
# ___ SECTION 1: THE ACCESS KEY ___
# FUNCTION 1
def _write_private(path, text):
    """Writes a file only your account can read or write (its folder too)."""

    path.parent.mkdir(parents=True, exist_ok=True)
    os.chmod(path.parent, 0o700)
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        f.write(text)
    os.chmod(path, 0o600)                                    # in case it existed with wider permissions


# FUNCTION 2
def key():
    """DocuRAG's access key, made the first time it's needed and kept until you make a new one."""

    if _cache["key"]:
        return _cache["key"]
    try:
        saved = KEY_FILE.read_text(encoding="utf-8").strip()
    except OSError:
        saved = ""
    if len(saved) < 32:
        saved = secrets.token_urlsafe(32)
        _write_private(KEY_FILE, saved + "\n")
    _cache["key"] = saved

    return saved


# FUNCTION 3
def new_key():
    """A new access key: every browser with the old one has to open the new link."""

    _cache["key"] = secrets.token_urlsafe(32)
    _write_private(KEY_FILE, _cache["key"] + "\n")

    return _cache["key"]


# FUNCTION 4
def matches(candidate):
    """Whether a request's key is DocuRAG's (compared in constant time)."""

    return bool(candidate) and hmac.compare_digest(str(candidate), key())


# FUNCTION 5
def link():
    """The web app's address with the key, for opening it the first time in a browser."""

    return f"{WEB_APP}/#key={key()}"


########################################################################
# ___ SECTION 2: FILES ONLY YOUR ACCOUNT CAN READ ___
# FUNCTION 6
def _paths(root):
    """A folder and everything inside it (links are left alone), or just the file."""

    if root.is_symlink() or not root.exists():
        return []
    if root.is_file():
        return [root]
    out = [root]
    for folder, dirs, files in os.walk(root):
        for name in dirs + files:
            p = Path(folder) / name
            if not p.is_symlink():
                out.append(p)

    return out


# FUNCTION 7
def exposed(limit=50):
    """
    DocuRAG's files and folders that other accounts on this machine can read or enter.

    Returns:
        Paths (as text, relative to where DocuRAG runs), at most `limit` of them.
    """

    if os.name == "nt":
        return []                                            # Windows: access is set by the profile's permissions, not these bits
    found = []
    for name in PRIVATE:
        for p in _paths(Path(name)):
            if stat.S_IMODE(p.stat().st_mode) & 0o077:
                found.append(str(p))
                if len(found) >= limit:
                    return found

    return found


# FUNCTION 8
def lock_down():
    """
    Limits DocuRAG's files to your account: folders 700, files 600, and new files
    made that way from now on in this process.

    Returns:
        What's still readable by others afterwards (normally nothing).
    """

    if os.name == "nt":
        return []                                            # Windows: files in the user profile are already private to the account
    os.umask(0o077)
    for name in PRIVATE:
        for p in _paths(Path(name)):
            try:
                os.chmod(p, 0o700 if p.is_dir() else 0o600)
            except OSError:
                pass                                         # not ours to change; exposed() reports it

    return exposed()


if __name__ == "__main__":
    if "--new" in sys.argv:
        new_key()
        print("Made a new access key. Browsers that had the old one need this link:")
    print(link())

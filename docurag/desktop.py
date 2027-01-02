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
Runs DocuRAG's engine for the desktop app.

The app starts this as a child process. It keeps your data in a per-user
folder (not next to the code), takes a free port on this machine, prints one
line the app reads to connect ({"ready": true, "port": ..., "key": ...}), and
exits by itself when the app goes away, so a crash never leaves it running
and holding memory.

    uv run python -m docurag.desktop                     # your data folder, a free port
    uv run python -m docurag.desktop --import-from .     # first bring in a library from a project folder

P.S. File contains 1 section and 7 functions.
"""


import argparse
import json
import os
import shutil
import socket
import sys
import threading
import time
from pathlib import Path

APP_NAME = "DocuRAG"
COPIED = ("pdf_db", "chroma_db", ".docurag/network.json")   # what an import brings over (never the access key)


########################################################################
# ___ SECTION 1: STARTING THE ENGINE ___
# FUNCTION 1
def data_home(platform=None, env=None):
    """
    Where DocuRAG keeps your documents, index, and settings for the desktop app:
    DOCURAG_HOME if set, else the usual per-user folder for apps on this system.

    Returns:
        A Path (not created here).
    """

    platform = platform or sys.platform
    env = os.environ if env is None else env
    if env.get("DOCURAG_HOME"):
        return Path(env["DOCURAG_HOME"]).expanduser()
    home = Path(env.get("HOME") or env.get("USERPROFILE") or Path.home())
    if platform == "darwin":
        return home / "Library" / "Application Support" / APP_NAME
    if platform.startswith("win"):
        return Path(env.get("APPDATA") or home / "AppData" / "Roaming") / APP_NAME

    return Path(env.get("XDG_DATA_HOME") or home / ".local" / "share") / APP_NAME


# FUNCTION 2
def import_library(source, home):
    """
    Copies a library from a project folder (pdf_db, chroma_db, and the network
    settings) into the data folder, only when the data folder has no library yet.

    Returns:
        The names copied (empty if there was already a library or nothing to copy).
    """

    source, home = Path(source).expanduser().resolve(), Path(home)
    if (home / "pdf_db").exists() and any((home / "pdf_db").iterdir()):
        return []
    copied = []
    for name in COPIED:
        src, dst = source / name, home / name
        if not src.exists():
            continue
        dst.parent.mkdir(parents=True, exist_ok=True)
        if src.is_dir():
            shutil.copytree(src, dst, dirs_exist_ok=True)
        else:
            shutil.copy2(src, dst)
        copied.append(name)

    return copied


# FUNCTION 3
def free_socket(host="127.0.0.1", port=0):
    """A listening socket on this machine: the requested port, or a free one (no race with another program)."""

    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    if sys.platform != "win32":
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    sock.bind((host, port))
    sock.listen(128)
    sock.set_inheritable(True)

    return sock


# FUNCTION 4
def parent_alive(pid):
    """Whether the process that started the engine is still there."""

    try:
        import psutil
        return psutil.pid_exists(pid) and psutil.Process(pid).status() != psutil.STATUS_ZOMBIE
    except Exception:
        return True                                          # can't tell: don't shut down on a guess


# FUNCTION 5
def watch(stop, parent_pid=None, stdin=False, every=1.0):
    """
    Calls stop() when the app goes away: its process disappears, or (with stdin)
    the pipe it holds open closes, which happens even if the app is killed.
    """

    def on_parent():
        while parent_alive(parent_pid):
            time.sleep(every)
        stop("the app that started the engine has gone")

    def on_stdin():
        try:
            while sys.stdin.buffer.read(1024):
                pass                                         # the app may write; nothing to do with it
        except Exception:
            pass
        stop("the app closed its connection")

    if parent_pid:
        threading.Thread(target=on_parent, daemon=True).start()
    if stdin:
        threading.Thread(target=on_stdin, daemon=True).start()


# FUNCTION 6
def main(argv=None):
    parser = argparse.ArgumentParser(prog="python -m docurag.desktop", description="DocuRAG's engine, for the desktop app.")
    parser.add_argument("--home", help="data folder (default: DOCURAG_HOME, else the per-user app folder)")
    parser.add_argument("--port", type=int, default=0, help="port on this machine (default: a free one)")
    parser.add_argument("--parent-pid", type=int, help="exit when this process exits (the app)")
    parser.add_argument("--exit-with-stdin", action="store_true", help="exit when standard input closes")
    parser.add_argument("--import-from", help="first copy a library from this project folder, if the data folder is empty")
    args = parser.parse_args(argv)

    home = Path(args.home).expanduser() if args.home else data_home()
    home.mkdir(parents=True, exist_ok=True)
    if sys.platform != "win32":
        os.chmod(home, 0o700)                                # your account only (Windows: the user profile already is)
    imported = import_library(args.import_from, home) if args.import_from else []
    os.chdir(home)                                           # every data path is relative: they all land here
    os.environ["DOCURAG_HOME"] = str(home)
    if (home / ".env").is_file():
        from dotenv import load_dotenv
        load_dotenv(home / ".env")

    sock = free_socket(port=args.port)
    port = sock.getsockname()[1]
    os.environ["DOCURAG_READY"] = json.dumps({"port": port})   # the server's start-up prints the ready line

    import uvicorn

    from .api import server
    config = uvicorn.Config(server.app, log_level="warning", lifespan="on")
    engine = uvicorn.Server(config)

    def stop(reason):
        print(json.dumps({"stopping": reason}), flush=True)
        engine.should_exit = True
        threading.Timer(8.0, lambda: os._exit(0)).start()    # if it doesn't wind down in time

    watch(stop, args.parent_pid, args.exit_with_stdin)
    if imported:
        print(json.dumps({"imported": imported}), flush=True)
    engine.run(sockets=[sock])


# FUNCTION 7
def announce_ready():
    """Prints the ready line for the app once the server has started (called from the server's start-up)."""

    ready = os.environ.get("DOCURAG_READY")
    if not ready:
        return
    from .core import access
    print(json.dumps({"ready": True, "port": json.loads(ready)["port"], "key": access.key(),
                      "home": os.environ.get("DOCURAG_HOME")}), flush=True)


if __name__ == "__main__":
    main()

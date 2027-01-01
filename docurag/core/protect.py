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
Password protection for documents: a protected copy to download, or protecting
the stored file itself. Passwords are used in memory and never stored. Images
become single-page PDFs (images can't carry a password themselves).

Protecting in place protects the FILE: what was already indexed stays
searchable, and the index keeps that text unencrypted. After a full rebuild the
file needs unlocking again, like any password-protected PDF.

P.S. File contains 2 sections and 6 functions.
"""


import io
import os
from pathlib import Path

from . import library
from . import pipeline as rag

MAX_PASSWORD = 128


########################################################################
# ___ SECTION 1: MAKING A PROTECTED PDF ___
# FUNCTION 1
def _source(name):
    """
    The stored file for a document name, checked.

    Raises:
        ValueError: For an unusable name or password.
        FileNotFoundError: If there's no such file.
    """

    if library.safe_document_name(name) != name:
        raise ValueError("Not a document name.")
    if not (name.lower().endswith(".pdf") or rag.is_image(name)):
        raise ValueError("Password protection works for PDFs and images; this kind of file can't hold a password.")
    path = rag.PDF_PATH / name
    if not path.is_file():
        raise FileNotFoundError(name)

    return path


# FUNCTION 2
def _check_password(password):
    """Rejects empty or overly long passwords (the length limit guards the API)."""

    if not password or len(password) > MAX_PASSWORD:
        raise ValueError(f"Choose a password of 1 to {MAX_PASSWORD} characters.")


# FUNCTION 3
def protected_pdf_bytes(path, password, current_password=None):
    """
    A copy of a document as an AES-256 encrypted PDF that opens only with
    `password`. A PDF keeps its pages and text layer; an image becomes a
    one-page PDF. A PDF that already has a password needs that password.

    Args:
        path: The stored file.
        password: The new password.
        current_password: The PDF's existing password, if it has one.

    Returns:
        The encrypted PDF's bytes.

    Raises:
        ValueError: For a bad new password, or a missing or wrong current one.
    """

    from pypdf import PdfReader, PdfWriter
    _check_password(password)
    if rag.is_image(path):
        from PIL import Image
        buf = io.BytesIO()
        with Image.open(path) as im:
            im.convert("RGB").save(buf, "PDF", resolution=200)
        reader = PdfReader(io.BytesIO(buf.getvalue()))
    else:
        state = rag.pdf_lock_state(path, current_password or "")
        if state == "locked":
            raise ValueError("That isn't this PDF's current password." if current_password
                             else "This PDF already has a password: enter it to set a new one.")
        reader = PdfReader(str(path))
        if reader.is_encrypted:
            reader.decrypt(current_password or "")              # copy-protected PDFs open with ""

    writer = PdfWriter(clone_from=reader)
    writer.encrypt(user_password=password, owner_password=password, algorithm="AES-256")
    out = io.BytesIO()
    writer.write(out)

    return out.getvalue()


########################################################################
# ___ SECTION 2: THE TWO FEATURES ___
# FUNCTION 4
def protected_copy(name, password, current_password=None):
    """
    A protected copy to download; the library is unchanged.

    Returns:
        (suggested file name, PDF bytes).
    """

    path = _source(name)
    data = protected_pdf_bytes(path, password, current_password)

    return f"{Path(name).stem} (protected).pdf", data


# FUNCTION 5
def _relabel_chunks(old, new):
    """Points every indexed passage of `old` at `new` (an image that became a PDF)."""

    col = library._collection()
    if col is None:
        return 0
    found = col.get(where={"source": old}, include=["metadatas"])
    ids = found.get("ids") or []
    if ids:
        col.update(ids=ids, metadatas=[{**(m or {}), "source": new} for m in found["metadatas"]])

    return len(ids)


# FUNCTION 6
def protect_in_place(name, password, current_password=None):
    """
    Replaces the stored file with a password-protected PDF. A PDF keeps its
    name; an image becomes "<name>.pdf" and its indexed passages are relabeled
    (no re-reading). What was indexed stays searchable; the manifest records the
    new fingerprint, so nothing is re-indexed. The new file is written first and
    swapped in, so a failure can't leave a half-written file.

    Returns:
        The document's name afterwards.

    Raises:
        ValueError: For a bad password, or a missing or wrong current one.
        FileNotFoundError: If there's no such file.
        FileExistsError: If an image's new PDF name is already taken.
    """

    path = _source(name)
    data = protected_pdf_bytes(path, password, current_password)
    new = f"{name}.pdf" if rag.is_image(path) else name
    target = rag.PDF_PATH / new
    if new != name and target.exists():
        raise FileExistsError(new)

    tmp = target.with_name(f".{new}.protecting")
    tmp.write_bytes(data)
    os.replace(tmp, target)                                     # atomic on the same disk

    manifest = rag.load_manifest()
    entry = manifest.pop(name, None)
    if new != name:
        _relabel_chunks(name, new)
        path.unlink()
    if entry is not None:
        manifest[new] = {**entry, "password_protected": True,
                         "sha256": rag.sha256_file(target) if entry.get("sha256") else None}
    rag.save_manifest(manifest)

    return new

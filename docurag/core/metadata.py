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
Removes metadata from a file as it's added to the library (Settings >
Documents): who made it, with what, when, and where.

- PDFs: the document information (author, creator app, dates, title...) and XMP.
- JPEG: EXIF (camera, GPS location, date taken), XMP, IPTC, and comments, without
  re-encoding the picture (a photo stored sideways is turned upright first).
- PNG, WebP, TIFF, BMP: saved again without their metadata.
- Word files: the document properties (author, last edited by, company, dates).
- Text, Markdown, and web pages: nothing is changed.

The page contents are never touched, and a password-protected PDF is left as it is.

P.S. File contains 2 sections and 7 functions.
"""


import io
import re
import struct
import zipfile
from pathlib import Path

PDF_LABELS = {"/Author": "author", "/Creator": "creator app", "/Producer": "producing software",
              "/CreationDate": "date created", "/ModDate": "date modified", "/Title": "title",
              "/Subject": "subject", "/Keywords": "keywords"}
EXIF_LABELS = {0x010F: "camera details", 0x0110: "camera details", 0x0131: "software", 0x0132: "date",
               0x013B: "artist", 0x8298: "copyright", 0x8825: "GPS location", 0x9003: "date taken"}
DOCX_LABELS = {"creator": "author", "lastModifiedBy": "last edited by", "created": "date created",
               "modified": "date modified", "title": "title", "subject": "subject", "keywords": "keywords",
               "description": "comments", "category": "category", "Company": "company", "Manager": "manager",
               "Application": "app", "TotalTime": "editing time", "Template": "template"}


########################################################################
# ___ SECTION 1: BY KIND OF FILE ___
# FUNCTION 1
def _pdf(path):
    """A PDF without its document information or XMP. Returns what was removed."""

    import pypdf

    reader = pypdf.PdfReader(str(path))
    if reader.is_encrypted:
        return [], "password-protected, left as it is"
    found = [label for key, label in PDF_LABELS.items() if reader.metadata and reader.metadata.get(key)]
    writer = pypdf.PdfWriter(clone_from=reader)
    xmp = "/Metadata" in writer.root_object
    if not found and not xmp:
        return [], None
    writer.metadata = None
    if xmp:
        del writer.root_object["/Metadata"]
        found.append("XMP metadata")
    out = io.BytesIO()
    writer.write(out)
    path.write_bytes(out.getvalue())

    return found, None


# FUNCTION 2
def _exif_labels(exif):
    """Readable names for what an EXIF block holds."""

    found = [label for tag, label in EXIF_LABELS.items() if tag in exif]
    if 0x8769 in exif:                                       # the camera's own settings block
        found.append("camera settings")

    return found


# FUNCTION 3
def _jpeg(path):
    """
    A JPEG without EXIF, XMP, IPTC, or comments. The picture itself isn't
    re-encoded: the metadata segments are cut out. A photo stored sideways (an
    orientation tag) is turned upright and saved once at high quality, since
    without the tag it would show sideways.
    """

    from PIL import Image, ImageOps

    data = path.read_bytes()
    with Image.open(io.BytesIO(data)) as im:
        exif = im.getexif()
        found = _exif_labels(exif)
        if exif.get(0x0112, 1) not in (1, None):             # orientation
            upright = ImageOps.exif_transpose(im)
            out = io.BytesIO()
            upright.save(out, format="JPEG", quality=95, icc_profile=im.info.get("icc_profile"))
            path.write_bytes(out.getvalue())
            return sorted(set(found + ["orientation (turned upright)"])), None

    out, i = bytearray(data[:2]), 2                          # SOI
    removed = False
    while i + 4 <= len(data) and data[i] == 0xFF:
        marker = data[i + 1]
        if marker == 0xDA:                                   # start of scan: the rest is the picture
            out += data[i:]
            break
        length = struct.unpack(">H", data[i + 2:i + 4])[0]
        segment = data[i:i + 2 + length]
        body = segment[4:]
        drop = (marker == 0xE1                               # EXIF or XMP
                or marker == 0xED                            # IPTC (Photoshop)
                or marker == 0xFE)                           # comment
        if drop:
            removed = True
            if marker == 0xE1 and body.startswith(b"http://ns.adobe.com/xap/"):
                found.append("XMP metadata")
            elif marker == 0xED:
                found.append("IPTC details")
            elif marker == 0xFE:
                found.append("comment")
        else:
            out += segment
        i += 2 + length
    else:
        return [], "couldn't be read as a JPEG, left as it is"
    if removed:
        path.write_bytes(bytes(out))

    return sorted(set(found)) if removed else [], None


# FUNCTION 4
def _image(path):
    """PNG, WebP, TIFF, or BMP, saved again without metadata (the pixels are kept as they are)."""

    from PIL import Image

    with Image.open(path) as im:
        im.load()
        found = _exif_labels(im.getexif())
        text = [k for k in im.info if k not in ("dpi", "gamma", "transparency", "icc_profile", "aspect", "compression", "loop", "duration", "background")]
        if text:
            found.append("text notes (" + ", ".join(sorted(text))[:60] + ")")
        if not found:
            return [], None
        fmt = im.format
        options = {"icc_profile": im.info["icc_profile"]} if "icc_profile" in im.info else {}
        if fmt == "WEBP":
            options.update(lossless=True)                    # no quality lost on a second save
        clean = im.copy()
    out = io.BytesIO()
    clean.save(out, format=fmt, **options)
    path.write_bytes(out.getvalue())

    return sorted(set(found)), None


# FUNCTION 5
def _docx(path):
    """A Word file with its document properties emptied (the document's text is untouched)."""

    found, parts = [], {}
    with zipfile.ZipFile(path) as z:
        for info in z.infolist():
            parts[info.filename] = (info, z.read(info.filename))
    blank = {
        "docProps/core.xml": b'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
                             b'<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties"/>',
        "docProps/app.xml": b'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
                            b'<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"/>',
        "docProps/custom.xml": b'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
                               b'<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties"/>',
    }
    changed = False
    for name, empty in blank.items():
        if name not in parts:
            continue
        text = parts[name][1].decode("utf-8", "ignore")
        for tag, label in DOCX_LABELS.items():
            if re.search(rf"<(?:\w+:)?{tag}\b[^>]*>[^<]+</", text):
                found.append(label)
        if name == "docProps/custom.xml" and "<property" in text:
            found.append("custom properties")
        if parts[name][1] != empty:
            parts[name] = (parts[name][0], empty)
            changed = changed or bool(found)
    if not found:
        return [], None
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for info, data in parts.values():
            z.writestr(info, data)
    path.write_bytes(out.getvalue())

    return sorted(set(found)), None


########################################################################
# ___ SECTION 2: ANY FILE ___
# FUNCTION 6
def strip(path):
    """
    Removes a file's metadata in place.

    Args:
        path: The saved file.

    Returns:
        {"removed": [readable names of what was removed], "note": why nothing was, or None}
    """

    path = Path(path)
    suffix = path.suffix.lower()
    try:
        if suffix == ".pdf":
            removed, note = _pdf(path)
        elif suffix in (".jpg", ".jpeg"):
            removed, note = _jpeg(path)
        elif suffix in (".png", ".webp", ".tif", ".tiff", ".bmp"):
            removed, note = _image(path)
        elif suffix == ".docx":
            removed, note = _docx(path)
        else:
            removed, note = [], "this kind of file carries no metadata DocuRAG removes"
    except Exception as e:
        removed, note = [], f"left as it is ({type(e).__name__})"

    return {"removed": removed, "note": note}


# FUNCTION 7
def describe(result):
    """One line for the upload's result: what was removed, or why nothing was."""

    if result["removed"]:
        return "Removed " + ", ".join(result["removed"]) + "."
    return f"No metadata removed: {result['note']}." if result["note"] else "No metadata found."

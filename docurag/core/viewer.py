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
The source page viewer: a cited passage shown where it came from. For a PDF,
the page itself, with the passage's place on it marked; for an image, the
image; for text, Markdown, web pages, and Word files, the text around it.

Matching is done on letters and digits only, so line breaks, hyphenation,
spacing, and ligatures (the "fi" in one character) don't get in the way. When
the whole passage isn't found in one piece, its sentences are looked for one
by one, and whatever is found is marked.

P.S. File contains 2 sections and 8 functions.
"""


import base64
import io
import re
import unicodedata

from . import pipeline as rag

SCALE = 1.6                          # page rendering: about 115 dpi
MIN_PIECE = 16                       # letters and digits a sentence needs before it's looked for alone
CONTEXT = 1200                       # characters of text shown around a passage


########################################################################
# ___ SECTION 1: FINDING THE PASSAGE ___
# FUNCTION 1
def _folded(text):
    """
    Letters and digits only, lowercased and with ligatures spelled out, plus
    where each came from in the original text.

    Returns:
        (folded string, list of original character indexes, one per folded character)
    """

    out, where = [], []
    for i, ch in enumerate(text or ""):
        for c in unicodedata.normalize("NFKC", ch).lower():
            if c.isalnum():
                out.append(c)
                where.append(i)

    return "".join(out), where


# FUNCTION 2
def find_spans(haystack, passage):
    """
    Where a passage sits in a text, as (start, end) character ranges of the
    original text: the whole passage if it's there in one piece, otherwise each
    of its sentences that is.

    Args:
        haystack: The text to look in (a page, a document).
        passage: The passage's text, as the index stored it.

    Returns:
        A list of (start, end) pairs, possibly empty.
    """

    hay, where = _folded(haystack)
    if not hay:
        return []
    needle, _ = _folded(passage)
    pieces = [needle] if needle else []
    if needle and needle not in hay:
        pieces = [f for f in (_folded(s)[0] for s in re.split(r"(?<=[.!?;:])\s+|\n+", passage or "")) if len(f) >= MIN_PIECE]
    spans, start = [], 0
    for piece in pieces:
        k = hay.find(piece, start)
        if k < 0:
            k = hay.find(piece)
            if k < 0:
                continue
        spans.append((where[k], where[k + len(piece) - 1] + 1))
        start = k + len(piece)

    return sorted(spans)


# FUNCTION 3
def _boxes(textpage, spans, page_box):
    """
    Rectangles around the characters in the spans, one per line of text, as
    fractions of the page (left, top, width, height), so they fit any display size.
    """

    left0, bottom0, right0, top0 = page_box
    width, height = right0 - left0, top0 - bottom0
    rects = []
    for start, end in spans:
        current = None
        for i in range(start, end):
            x0, y0, x1, y1 = textpage.get_charbox(i)                  # left, bottom, right, top
            if x1 - x0 <= 0 or y1 - y0 <= 0:
                continue                                     # a space or a generated line break
            same_line = current and min(y1, current[3]) - max(y0, current[1]) > 0.5 * min(y1 - y0, current[3] - current[1])
            if same_line and x0 >= current[0] - 2:
                current = [min(current[0], x0), min(current[1], y0), max(current[2], x1), max(current[3], y1)]
            else:
                if current:
                    rects.append(current)
                current = [x0, y0, x1, y1]
        if current:
            rects.append(current)

    return [{"left": round((x0 - left0) / width, 5), "top": round((top0 - y1) / height, 5),
             "width": round((x1 - x0) / width, 5), "height": round((y1 - y0) / height, 5)} for x0, y0, x1, y1 in rects]


########################################################################
# ___ SECTION 2: SHOWING IT ___
# FUNCTION 4
def _document(name):
    """The file for a document name, refusing anything outside the library.

    Raises:
        FileNotFoundError: If there's no such document.
    """

    root = rag.PDF_PATH.resolve()
    path = (rag.PDF_PATH / name).resolve()
    if path.parent != root or not path.is_file():
        raise FileNotFoundError(f"There's no document called {name} in your library.")

    return path


# FUNCTION 5
def _pdf(path, page, passage, password):
    """A PDF page as a picture, with the passage marked on it."""

    import pypdfium2 as pdfium

    if rag.pdf_lock_state(path, password or "") == "locked":
        raise PermissionError("This PDF needs its password to show the page. It's used once and not kept.")
    pdf = pdfium.PdfDocument(str(path), password=password or None)
    try:
        total = len(pdf)
        number = max(1, min(int(page or 1), total))
        p = pdf[number - 1]
        image = p.render(scale=SCALE).to_pil()
        buffer = io.BytesIO()
        image.save(buffer, format="PNG", optimize=True)
        boxes = []
        if passage and p.get_rotation() == 0:
            textpage = p.get_textpage()
            count = textpage.count_chars()
            text = textpage.get_text_range(0, count)
            if len(text) != count:                           # one character per index, or nothing to mark
                text = "".join(textpage.get_text_range(i, 1) or " " for i in range(count))
            boxes = _boxes(textpage, find_spans(text, passage), p.get_cropbox())
        return {"kind": "pdf", "page": number, "pages": total, "width": image.width, "height": image.height,
                "image": "data:image/png;base64," + base64.b64encode(buffer.getvalue()).decode(),
                "boxes": boxes, "found": bool(boxes)}
    finally:
        pdf.close()


# FUNCTION 6
def _image(path):
    """An image document, as it is (its text was read with OCR, so there's nothing to mark)."""

    from PIL import Image

    with Image.open(path) as im:
        im = im.convert("RGB") if im.mode not in ("RGB", "RGBA", "L") else im
        buffer = io.BytesIO()
        im.save(buffer, format="PNG", optimize=True)
        width, height = im.size

    return {"kind": "image", "page": 1, "pages": 1, "width": width, "height": height,
            "image": "data:image/png;base64," + base64.b64encode(buffer.getvalue()).decode(), "boxes": [], "found": False}


# FUNCTION 7
def _text(path, passage):
    """A text, Markdown, web, or Word document: the text around the passage, with it marked."""

    suffix = path.suffix.lower()
    if suffix in rag.TEXT_EXTENSIONS:
        text = rag.read_text(path.read_bytes())
    elif suffix in rag.HTML_EXTENSIONS:
        text = rag.html_to_text(rag.read_text(path.read_bytes()))
    else:
        text = rag.docx_to_text(path)
    spans = find_spans(text, passage)
    if not spans:
        return {"kind": "text", "parts": [{"text": text[:CONTEXT * 2], "mark": False}], "found": False,
                "cut_start": False, "cut_end": len(text) > CONTEXT * 2}
    start, end = max(0, spans[0][0] - CONTEXT), min(len(text), spans[-1][1] + CONTEXT)
    parts, at = [], start
    for a, b in spans:
        parts.append({"text": text[at:a], "mark": False})
        parts.append({"text": text[a:b], "mark": True})
        at = b
    parts.append({"text": text[at:end], "mark": False})

    return {"kind": "text", "parts": [p for p in parts if p["text"]], "found": True,
            "cut_start": start > 0, "cut_end": end < len(text)}


# FUNCTION 8
def view(name, page=None, passage="", password=None):
    """
    Where a passage came from, for the viewer.

    Args:
        name: The document's file name in the library.
        page: The page number readers see (PDFs; 1-based).
        passage: The passage's text, to mark.
        password: A PDF's password, used for this one view and not kept.

    Returns:
        For a PDF or image: kind, page, pages, width, height, image (a PNG data
        URL), boxes (the passage's place as fractions of the page), found.
        For text: kind, parts ([{text, mark}]), found, cut_start, cut_end.

    Raises:
        FileNotFoundError: No such document.
        PermissionError: A PDF that needs its password.
    """

    path = _document(name)
    suffix = path.suffix.lower()
    if suffix == ".pdf":
        return _pdf(path, page, passage, password)
    if suffix in rag.IMAGE_EXTENSIONS:
        return _image(path)

    return _text(path, passage)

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
Exports a chat as a PDF: questions, answers with their sources, and the model
behind each answer, typeset in IBM Plex Sans (bundled under the SIL Open Font
License). The PDF carries no dates, in its pages or its metadata.

P.S. File contains 2 sections and 7 functions.
"""


import io
import re
import tempfile
from pathlib import Path

FONT_DIR = Path(__file__).resolve().parent.parent / "assets" / "fonts"
FONTS = {"Regular": "IBMPlexSans-Regular", "SemiBold": "IBMPlexSans-SemiBold",
         "Bold": "IBMPlexSans-Bold", "Italic": "IBMPlexSans-Italic"}
INK, MUTED, ACCENT, BOX = (29, 42, 35), (92, 109, 100), (76, 135, 96), (229, 238, 232)


########################################################################
# ___ SECTION 1: FONTS AND TEXT ___
# FUNCTION 1
def _font_paths():
    """
    TrueType copies of the bundled WOFF fonts (the PDF library needs TrueType),
    converted once into a cache folder.

    Returns:
        A dict of style -> .ttf path.
    """

    from fontTools.ttLib import TTFont
    cache = Path(tempfile.gettempdir()) / "docurag-fonts"
    cache.mkdir(exist_ok=True)
    paths = {}
    for style, name in FONTS.items():
        ttf = cache / f"{name}.ttf"
        if not ttf.exists():
            font = TTFont(FONT_DIR / f"{name}.woff")
            font.flavor = None
            font.save(ttf)
        paths[style] = ttf

    return paths


# FUNCTION 2
def _supported(path):
    """The set of characters a font can draw (others, like emoji, are dropped)."""

    from fontTools.ttLib import TTFont
    return {chr(c) for c in TTFont(path).getBestCmap()}


# FUNCTION 3
def _inline(text, glyphs):
    """
    Prepares one line for the PDF library's markdown: keeps **bold**, turns
    *italic* into its __italic__, shows `code` as plain text, and keeps "--"
    from being read as underline.
    """

    text = "".join(ch for ch in text if ch in glyphs or ch in "\t ")
    text = re.sub(r"(?<=\S) {2,}(?=\S)", " ", text)            # a dropped character can leave two spaces
    text = text.replace("--", "\u2013")
    text = re.sub(r"`([^`]+)`", r"\1", text)
    text = re.sub(r"(?<![*\w])\*(?!\s)([^*\n]+?)(?<!\s)\*(?![*\w])", r"__\1__", text)

    return text


########################################################################
# ___ SECTION 2: THE PDF ___
# FUNCTION 4
def _write_body(pdf, content, glyphs):
    """Writes an answer or question, handling headings, lists, and code blocks."""

    in_code = False
    for raw in content.replace("\r\n", "\n").split("\n"):
        line = raw.rstrip()
        if line.strip().startswith("```"):
            in_code = not in_code
            continue
        if not line.strip():
            pdf.ln(2)
            continue
        if in_code:
            pdf.set_font("Plex", "", 9.5)
            pdf.set_x(pdf.l_margin + 4)
            pdf.multi_cell(0, 5, "".join(ch for ch in line if ch in glyphs or ch == " "), align="L", new_x="LMARGIN", new_y="NEXT")
            pdf.set_font("Plex", "", 10.5)
            continue
        heading = re.match(r"^(#{1,6})\s+(.*)", line)
        bullet = re.match(r"^(\s*)[-*+]\s+(.*)", line)
        number = re.match(r"^(\s*)(\d+[.)])\s+(.*)", line)
        if heading:
            pdf.set_font("Plex", "B", 12 if len(heading.group(1)) <= 2 else 11)
            pdf.multi_cell(0, 6.5, _inline(heading.group(2), glyphs), markdown=True, align="L", new_x="LMARGIN", new_y="NEXT")
            pdf.set_font("Plex", "", 10.5)
        elif bullet or number:
            depth = len((bullet or number).group(1)) // 2
            mark = "\u2022" if bullet else number.group(2)
            text = bullet.group(2) if bullet else number.group(3)
            pdf.set_x(pdf.l_margin + 3 + depth * 5)
            pdf.cell(6, 5.6, mark)
            pdf.multi_cell(0, 5.6, _inline(text, glyphs), markdown=True, align="L", new_x="LMARGIN", new_y="NEXT")
        else:
            pdf.multi_cell(0, 5.6, _inline(line, glyphs), markdown=True, align="L", new_x="LMARGIN", new_y="NEXT")


# FUNCTION 5
def _strip_dates(data):
    """Removes the creation and modification dates the PDF library always adds."""

    from pypdf import PdfReader, PdfWriter
    from pypdf.generic import NameObject
    writer = PdfWriter(clone_from=PdfReader(io.BytesIO(data)))
    info = writer._info.get_object()
    for key in ("/CreationDate", "/ModDate"):
        if NameObject(key) in info:
            del info[NameObject(key)]
    out = io.BytesIO()
    writer.write(out)

    return out.getvalue()


# FUNCTION 6
def _label(pdf, text, color):
    """A small label above a message ("You", "DocuRAG, claude-sonnet-5"). Starts a
    new page when too little room is left, so a label never sits alone at the bottom."""

    if pdf.get_y() + 20 > pdf.page_break_trigger:
        pdf.add_page()
    pdf.set_font("PlexSemi", "", 9)
    pdf.set_text_color(*color)
    pdf.cell(0, 5, text, align="L", new_x="LMARGIN", new_y="NEXT")
    pdf.set_text_color(*INK)
    pdf.set_font("Plex", "", 10.5)


# FUNCTION 7
def chat_pdf(title, messages, exported=None):
    """
    Typesets a chat as a PDF.

    Args:
        title: The chat's title.
        messages: Dicts with role ("user", "assistant", or "error"), content,
            optionally when (the time it was sent, already written out), and for
            answers optionally citations [{index, label}], model, and freeform.
        exported: When it was exported, already written out, or None for no date.

    Returns:
        The PDF's bytes.
    """

    from fpdf import FPDF
    paths = _font_paths()
    glyphs = _supported(paths["Regular"])
    pdf = FPDF(format="letter", unit="mm")
    pdf.set_margins(20, 18, 20)
    pdf.set_auto_page_break(True, margin=18)
    pdf.add_font("Plex", "", paths["Regular"])
    pdf.add_font("Plex", "B", paths["Bold"])
    pdf.add_font("Plex", "I", paths["Italic"])
    pdf.add_font("Plex", "BI", paths["Bold"])
    pdf.add_font("PlexSemi", "", paths["SemiBold"])
    clean_title = "".join(ch for ch in (title or "Chat") if ch in glyphs).strip() or "Chat"
    pdf.set_title(clean_title)
    pdf.set_creator("DocuRAG")
    pdf.set_producer("DocuRAG")

    def footer():
        pdf.set_y(-12)
        pdf.set_font("Plex", "", 8)
        pdf.set_text_color(*MUTED)
        pdf.cell(0, 5, f"{clean_title}    Page {pdf.page_no()} of {{nb}}", align="R")
    pdf.footer = footer
    pdf.alias_nb_pages()
    pdf.add_page()

    pdf.set_font("Plex", "B", 18)
    pdf.set_text_color(*INK)
    pdf.multi_cell(0, 8.5, clean_title, align="L", new_x="LMARGIN", new_y="NEXT")
    pdf.set_font("Plex", "", 9)
    pdf.set_text_color(*MUTED)
    stamp = "".join(ch for ch in (exported or "") if ch in glyphs).strip()
    pdf.cell(0, 5, f"Exported from DocuRAG, {stamp}" if stamp else "Exported from DocuRAG",
             align="L", new_x="LMARGIN", new_y="NEXT")
    pdf.set_draw_color(*ACCENT)
    pdf.set_line_width(0.5)
    pdf.line(pdf.l_margin, pdf.get_y() + 2, pdf.w - pdf.r_margin, pdf.get_y() + 2)
    pdf.ln(7)

    for m in messages:
        role = m.get("role")
        content = m.get("content") or ""
        when = "".join(ch for ch in (m.get("when") or "") if ch in glyphs).strip()
        if role == "user":
            files = [str(f)[:300] for f in (m.get("files") or [])][:50]
            if files:
                pdf.set_font("Plex", "I", 8.5)
                pdf.set_text_color(*MUTED)
                pdf.multi_cell(0, 4.6, _inline("Files added: " + ", ".join(files), glyphs), align="L", new_x="LMARGIN", new_y="NEXT")
                pdf.ln(1)
            _label(pdf, f"You, {when}" if when else "You", ACCENT)
            pdf.set_fill_color(*BOX)
            pdf.multi_cell(0, 5.6, _inline(content, glyphs), markdown=True, fill=True, padding=(2.5, 3), align="L", new_x="LMARGIN", new_y="NEXT")
        elif role == "assistant":
            model = m.get("model")
            _label(pdf, ", ".join(x for x in ("DocuRAG", model, when) if x), MUTED)
            _write_body(pdf, content, glyphs)
            if m.get("freeform"):
                pdf.set_font("Plex", "I", 9)
                pdf.set_text_color(*MUTED)
                pdf.multi_cell(0, 5, "Freeform: the model's own knowledge, not your files", align="L", new_x="LMARGIN", new_y="NEXT")
                pdf.set_text_color(*INK)
            citations = m.get("citations") or []
            if citations:
                pdf.ln(1)
                pdf.set_font("Plex", "", 8.5)
                pdf.set_text_color(*MUTED)
                for c in citations:
                    pdf.multi_cell(0, 4.6, _inline(f"[{c.get('index')}] {c.get('label', '')}", glyphs), align="L", new_x="LMARGIN", new_y="NEXT")
                pdf.set_text_color(*INK)
        else:
            _label(pdf, "Error", (170, 60, 50))
            pdf.multi_cell(0, 5.6, _inline(content, glyphs), align="L", new_x="LMARGIN", new_y="NEXT")
        pdf.set_font("Plex", "", 10.5)
        pdf.ln(5)

    return _strip_dates(bytes(pdf.output()))

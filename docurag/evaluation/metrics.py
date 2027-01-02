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
Scoring functions for the evaluation set: no model and no index needed, so
they're fast and fully testable. The citation check mirrors the web app's
(frontend/src/components/citation-check.ts) so both report the same thing.

P.S. File contains 3 sections and 13 functions.
"""


import re

SUPPORT_THRESHOLD = 0.3 # share of a sentence's key words that must appear in its cited passages
MIN_KEY_WORDS = 3       # shorter sentences are too small to judge

_STOP = set((
    "about above after again against also although among another because been before being below between both "
    "cannot could does doing down during each either else even ever every from further have having here hers "
    "herself himself into itself just least less like made make many more most much must neither never none "
    "only other ours ourselves over same shall should since some such than that their theirs them themselves "
    "then there these they this those though through thus under until upon very were what when where whether "
    "which while whom whose will with within without would your yours yourself yourselves according provided "
    "context also generally include includes including mentioned states state said says based"
).split())

_ABSTAIN = (
    "i don't know", "i do not know", "don't have information", "do not have information", "does not contain",
    "doesn't contain", "do not contain", "don't contain", "no information", "not mentioned", "isn't mentioned",
    "not covered", "isn't covered", "couldn't find", "could not find", "cannot find", "can't find",
    "not in the provided", "not in the documents", "not included in", "insufficient", "unable to answer",
    "not able to answer", "doesn't say", "does not say", "doesn't address", "does not address",
)


########################################################################
# ___ SECTION 1: TEXT ___
# FUNCTION 1
def normalize_text(text):
    """
    Lowercases and evens out typography so facts match however they're written:
    curly quotes and dashes become plain ones, "13,990,000" becomes "13990000",
    and runs of whitespace become one space.

    Args:
        text: Any text.

    Returns:
        The normalized text.
    """

    text = (text or "").lower()
    text = text.translate(str.maketrans({"\u2019": "'", "\u2018": "'", "\u201c": '"', "\u201d": '"',
                                         "\u2013": "-", "\u2014": "-", "\u2011": "-", "\u00a0": " "}))
    text = re.sub(r"(?<=\d),(?=\d{3}\b)", "", text)

    return re.sub(r"\s+", " ", text).strip()


# FUNCTION 2
def normalize_source(name):
    """
    Reduces a PDF name to letters and digits, so "IRS Publication 559.pdf" and
    "IRS_Publication_559.pdf" count as the same document.

    Args:
        name: A file name.

    Returns:
        The comparable form of the name.
    """

    return re.sub(r"[^a-z0-9]", "", re.sub(r"\.pdf$", "", (name or "").lower()))


# FUNCTION 3
def fact_found(text, alternatives):
    """
    Checks whether any wording of one fact appears as whole words in the text,
    allowing a simple plural ("clearinghouse" matches "clearinghouses"; "150"
    matches "150 minutes" but not "1500").

    Args:
        text: Text to search (normalized or not).
        alternatives: Acceptable wordings of the fact, e.g. ["9 months", "nine months"].

    Returns:
        True if any wording appears.
    """

    haystack = normalize_text(text)
    for alt in alternatives:
        needle = re.escape(normalize_text(alt))
        if re.search(rf"(?<![a-z0-9]){needle}(?:e?s)?(?![a-z0-9])", haystack):
            return True

    return False


# FUNCTION 4
def abstained(answer):
    """
    Whether an answer declines to answer ("I don't know", "the documents don't
    contain...").

    Args:
        answer: The model's answer.

    Returns:
        True if it reads as declining.
    """

    text = normalize_text(answer)

    return any(phrase in text for phrase in _ABSTAIN)


# FUNCTION 5
def cited_indexes(answer):
    """
    The distinct [n] citation numbers used in an answer, in order of first use.

    Args:
        answer: The model's answer.

    Returns:
        A list of ints.
    """

    seen = []
    for m in re.finditer(r"\[(\d+)\]", answer or ""):
        n = int(m.group(1))
        if n not in seen:
            seen.append(n)

    return seen


########################################################################
# ___ SECTION 2: CITATION CHECK (same rules as the web app) ___
# FUNCTION 6
def _stem(word):
    """Light stemming: strips one common suffix if at least 4 letters remain."""

    for suffix in ("ing", "ies", "ied", "ed", "es", "s"):
        if word.endswith(suffix) and len(word) - len(suffix) >= 4:
            return word[: -len(suffix)]

    return word


# FUNCTION 7
def key_words(text):
    """
    Distinct meaningful words (and numbers like 60 or 1996), lightly stemmed.

    Args:
        text: Any text.

    Returns:
        A set of key words.
    """

    out = set()
    for raw in re.findall(r"[a-z0-9]+", (text or "").lower()):
        if re.fullmatch(r"\d{2,}", raw):
            out.add(raw)
        elif len(raw) >= 4 and raw not in _STOP:
            out.add(_stem(raw))

    return out


# FUNCTION 8
def cited_sentences(answer):
    """
    Splits an answer into sentences with the [n] markers each carries. A marker
    that opens a sentence ("... info. [1] It ...") belongs to the one before.

    Args:
        answer: The model's answer.

    Returns:
        A list of (sentence, [indexes]) pairs, uncited sentences included.
    """

    return [(u[0], u[1]) for u in _sentences_with_lines(answer)]


# FUNCTION 9
def _sentences_with_lines(answer):
    """
    The same split, as (sentence, [indexes], line, item, colon): which line it's on,
    whether that line is a list item, and whether the sentence ends with a colon.
    """

    list_line = re.compile(r"^\s*(?:[-*+•]|\d+[.)])\s+")
    units = [(u.strip(), n, bool(list_line.match(line))) for n, line in enumerate((answer or "").split("\n"))
             for u in re.split(r"(?<=[.!?])\s+", line) if u.strip()]
    out = []
    for unit, line, item in units:
        rest = unit
        lead = re.match(r"^((?:\[\d+\]\s*)+)(.*)$", unit)
        if lead and out:
            out[-1][1].extend(int(n) for n in re.findall(r"\[(\d+)\]", lead.group(1)))
            rest = lead.group(2)
        if not rest.strip():
            continue
        indexes = [int(n) for n in re.findall(r"\[(\d+)\]", rest)]
        sentence = re.sub(r"\s+", " ", re.sub(r"\*\*", "", re.sub(r"^[\s*+\-•#>]+", "", re.sub(r"\s*\[\d+\]", "", rest)))).strip()
        out.append((sentence, indexes, line, item, bool(re.search(r":\s*(?:\[\d+\]\s*)*$", rest.strip()))))

    return [u for u in out if u[0]]


# FUNCTION 10
def uncited_statements(answer, passages=None):
    """
    Substantive statements with no citation at all (they may come from the
    model's own training rather than the documents). Same rules as the web app:
    questions, first-person offers, and sentences about the sources don't count,
    and neither do short lines (fewer than 6 key words). A statement right next
    to a cited one, in the same paragraph or list item, counts as covered when
    enough of its key words are in that neighbor's passages ("A. B [1].").

    Args:
        answer: The model's answer.
        passages: Optional [{"index", "text"}] of the retrieved passages; without
            them no statement counts as covered.

    Returns:
        The uncited statements, in order.
    """

    def meta(sentence):
        return (sentence.endswith("?")
                or re.match(r"^(i|i'm|i’m|i'll|i’ll|let me|if you|would you|feel free|here is|here are|here's|here’s)\b",
                            sentence, re.IGNORECASE)
                or re.search(r"\b(context|documents?|passages?|sources?|pdfs?)\b", sentence, re.IGNORECASE))

    units = _sentences_with_lines(answer)
    pools = {p["index"]: key_words(p["text"]) for p in (passages or [])}

    def supports(unit, words):
        if not unit or not unit[1]:
            return False
        pool = set().union(*(pools.get(n, set()) for n in unit[1]))
        return bool(pool) and len(words & pool) / len(words) >= SUPPORT_THRESHOLD

    def lead_in(i):
        j = i - 1
        while j >= 0 and units[j][3]:
            j -= 1
        return units[j] if j >= 0 and units[j][4] and units[j][2] < units[i][2] else None

    def covered(i):
        words = key_words(units[i][0])
        if any(0 <= j < len(units) and units[j][2] == units[i][2] and supports(units[j], words) for j in (i - 1, i + 1)):
            return True
        return units[i][3] and supports(lead_in(i), words)   # a list item, covered by the cited line introducing it

    return [u[0] for i, u in enumerate(units)
            if not u[1] and not meta(u[0]) and len(key_words(u[0])) >= 6 and not covered(i)]


# FUNCTION 11
def check_citations(answer, passages):
    """
    Judges each cited sentence against the union of the passages it cites: the
    share of its key words found there must reach SUPPORT_THRESHOLD.

    Args:
        answer: The model's answer.
        passages: A dict of citation number -> passage text.

    Returns:
        A list of dicts (sentence, indexes, found, total, supported).
    """

    pools = {n: key_words(t) for n, t in passages.items()}
    checks = []
    for sentence, indexes in cited_sentences(answer):
        known = [n for n in dict.fromkeys(indexes) if n in pools]
        words = key_words(sentence)
        if not known or len(words) < MIN_KEY_WORDS:
            continue
        pool = set().union(*(pools[n] for n in known))
        found = len(words & pool)
        checks.append({"sentence": sentence, "indexes": known, "found": found, "total": len(words),
                       "supported": found / len(words) >= SUPPORT_THRESHOLD})

    return checks


########################################################################
# ___ SECTION 3: RETRIEVAL ___
# FUNCTION 12
def gold_match(source, page, gold):
    """
    Whether a retrieved passage comes from one of the expected pages.

    Args:
        source: The passage's PDF name.
        page: Its page number as readers see it (1-based).
        gold: The item's expected locations, [{"source": ..., "pages": [...]}, ...].

    Returns:
        True if it matches any expected document and page.
    """

    try:
        page = int(page)
    except (TypeError, ValueError):
        return False # page "unknown"
    s = normalize_source(source)

    return any(normalize_source(g["source"]) == s and page in g["pages"] for g in gold)


# FUNCTION 13
def first_gold_rank(retrieved, gold):
    """
    The 1-based rank of the first retrieved passage from an expected page.

    Args:
        retrieved: (source, page) pairs in ranked order.
        gold: The item's expected locations.

    Returns:
        The rank, or None if no expected page was retrieved.
    """

    for rank, (source, page) in enumerate(retrieved, start=1):
        if gold_match(source, page, gold):
            return rank

    return None

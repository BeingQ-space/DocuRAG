// A quick, transparent check that cited passages plausibly support their
// sentences: what share of a sentence's key words appear in the passages it
// cites. It can't prove a claim true, and heavy paraphrasing can be flagged,
// so the UI words its warnings softly.

export type CitationCheck = {
  indexes: number[]; // passages the sentence cites
  sentence: string; // the claim, without markers
  found: number; // key words found in the cited passages
  total: number; // key words in the claim
  supported: boolean;
};

export const SUPPORT_THRESHOLD = 0.3; // share of key words that must appear
const MIN_KEY_WORDS = 3; // shorter claims are too small to judge

const STOP = new Set(
  (
    "about above after again against also although among another because been before being below between both " +
    "cannot could does doing down during each either else even ever every from further have having here hers " +
    "herself himself into itself just least less like made make many more most much must neither never none " +
    "only other ours ourselves over same shall should since some such than that their theirs them themselves " +
    "then there these they this those though through thus under until upon very were what when where whether " +
    "which while whom whose will with within without would your yours yourself yourselves according provided " +
    "context also generally include includes including mentioned states state said says based"
  ).split(" ")
);

function stem(word: string): string {
  for (const suffix of ["ing", "ies", "ied", "ed", "es", "s"]) {
    if (word.endsWith(suffix) && word.length - suffix.length >= 4) return word.slice(0, -suffix.length);
  }
  return word;
}

// Distinct meaningful words (and numbers like 60 or 1996), lightly stemmed.
export function keyWords(text: string): Set<string> {
  const out = new Set<string>();
  for (const raw of text.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
    if (/^\d{2,}$/.test(raw)) out.add(raw);
    else if (raw.length >= 4 && !STOP.has(raw)) out.add(stem(raw));
  }
  return out;
}

// Splits an answer into sentences with the [n] markers each one carries (possibly none).
// A marker opening a sentence ("... info. [1] It ...") belongs to the one before.
type Unit = { sentence: string; indexes: number[]; line: number; item: boolean; colon: boolean }; // item: a list line; colon: ends with ":"

const LIST_LINE = /^\s*(?:[-*+•]|\d+[.)])\s+/;

// The same split, also saying which line (paragraph or list item) each sentence is on.
function sentencesWithLines(answer: string): Unit[] {
  const units = answer
    .split(/\n+/)
    .flatMap((line, n) => line.split(/(?<=[.!?])\s+/).map((u) => ({ text: u.trim(), line: n, item: LIST_LINE.test(line) })))
    .filter((u) => u.text);

  const out: Unit[] = [];
  for (const { text: unit, line, item } of units) {
    let rest = unit;
    const lead = unit.match(/^((?:\[\d+\]\s*)+)(.*)$/);
    if (lead && out.length > 0) {
      for (const m of lead[1].matchAll(/\[(\d+)\]/g)) out[out.length - 1].indexes.push(Number(m[1]));
      rest = lead[2];
    }
    if (!rest.trim()) continue;
    const indexes = [...rest.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1]));
    const sentence = rest
      .replace(/\s*\[\d+\]/g, "") // drop markers with the space before them ("them [5]." -> "them.")
      .replace(/^[\s*+\-•#>]+/, "")
      .replace(/\*\*/g, "") // bold markers left inside ("Exclusion Limits:** There are...")
      .replace(/\s+/g, " ")
      .trim();
    out.push({ sentence, indexes, line, item, colon: /:\s*(?:\[\d+\]\s*)*$/.test(rest.trim()) });
  }
  return out.filter((s) => s.sentence.length > 0);
}

export function citedSentences(answer: string): { sentence: string; indexes: number[] }[] {
  return sentencesWithLines(answer).map(({ sentence, indexes }) => ({ sentence, indexes }));
}

// Checks each cited sentence against the union of the passages it cites.
export function checkCitations(answer: string, passages: { index: number; text: string }[]): CitationCheck[] {
  const byIndex = new Map(passages.map((p) => [p.index, keyWords(p.text)]));
  const checks: CitationCheck[] = [];
  for (const { sentence, indexes } of citedSentences(answer)) {
    if (indexes.length === 0) continue;
    const known = [...new Set(indexes)].filter((n) => byIndex.has(n)); // unknown numbers are flagged elsewhere
    const words = keyWords(sentence);
    if (known.length === 0 || words.size < MIN_KEY_WORDS) continue;
    const pool = new Set(known.flatMap((n) => [...(byIndex.get(n) ?? [])]));
    const found = [...words].filter((w) => pool.has(w)).length;
    checks.push({ indexes: known, sentence, found, total: words.size, supported: found / words.size >= SUPPORT_THRESHOLD });
  }
  return checks;
}

const MIN_UNCITED_KEY_WORDS = 6; // short lines (headings, list labels) aren't claims worth flagging

// Sentences about the conversation or the sources themselves, not factual claims.
function isMeta(sentence: string): boolean {
  return (
    sentence.endsWith("?") ||
    /^(i|i'm|i’m|i'll|i’ll|let me|if you|would you|feel free|here is|here are|here's|here’s)\b/i.test(sentence) ||
    /\b(context|documents?|passages?|sources?|pdfs?)\b/i.test(sentence)
  );
}

// Substantive statements with no citation at all: they may come from the
// model's own training rather than the user's documents. A statement right
// next to a cited one, in the same paragraph or list item, counts as covered
// when enough of its key words are in that neighbor's passages: models often
// put one citation after two sentences ("A. B [1].").
export function uncitedStatements(answer: string, passages: { index: number; text: string }[] = []): string[] {
  const units = sentencesWithLines(answer);
  const byIndex = new Map(passages.map((p) => [p.index, keyWords(p.text)]));
  const supports = (n: Unit | undefined, words: Set<string>) => {
    if (!n || n.indexes.length === 0) return false;
    const pool = new Set(n.indexes.flatMap((k) => [...(byIndex.get(k) ?? [])]));
    return pool.size > 0 && [...words].filter((w) => pool.has(w)).length / words.size >= SUPPORT_THRESHOLD;
  };
  // The line that introduces a list ("...built from several core elements [5]:").
  const leadIn = (i: number) => {
    let j = i - 1;
    while (j >= 0 && units[j].item) j--;
    return j >= 0 && units[j].colon && units[j].line < units[i].line ? units[j] : undefined;
  };
  const covered = (i: number) => {
    const words = keyWords(units[i].sentence);
    if ([i - 1, i + 1].some((j) => units[j]?.line === units[i].line && supports(units[j], words))) return true;
    return units[i].item && supports(leadIn(i), words); // a list item, covered by the cited line introducing it
  };
  return units
    .filter((s, i) => s.indexes.length === 0 && !isMeta(s.sentence) && keyWords(s.sentence).size >= MIN_UNCITED_KEY_WORDS && !covered(i))
    .map((s) => s.sentence);
}

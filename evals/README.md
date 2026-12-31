# Evaluation set

`questions.jsonl` holds questions with known answers from the demo PDFs, one JSON object per line. `uv run python -m docurag.evaluation` scores DocuRAG against it; see the main README's Evaluation section for commands.

## Question types

```json
{"id": "irs-706-due", "type": "answerable", "question": "When is the federal estate tax return, Form 706, due?",
 "gold": [{"source": "IRS Publication 559.pdf", "pages": [36, 37, 45]}], "facts": [["9 months", "nine months"]]}
{"id": "none-world-cup", "type": "unanswerable", "question": "Who won the 2022 FIFA World Cup?"}
{"id": "talk-hello", "type": "small_talk", "question": "Hi there!"}
```

- **answerable:** `gold` lists every page that states the answer (1-based, as the PDF viewer shows them). `facts` lists what a correct answer must contain; each inner list holds acceptable wordings of one fact, and an answer is correct when every fact appears.
- **unanswerable:** the documents don't contain the answer; the right response is to decline.
- **small_talk:** should be answered without searching (routing).

Questions whose documents aren't indexed are skipped and reported, so a partial library still gives honest scores.

## Adding a question

1. Find the answer in the PDF, then search the whole document for every page that states it (`pdftotext -f N -l N file.pdf -` prints one page). Retrieving any of those pages counts as a hit, so missing one would score a correct retrieval as a miss.
2. Write facts as short, distinctive wordings: numbers, names, key terms. Matching ignores case, commas in numbers, and simple plurals.
3. Run `uv run python -m docurag.evaluation --check` to validate the file.

## What's scored

| Measure | Meaning |
|---|---|
| Expected page retrieved (hit@k) | A passage from an expected page is among the top k |
| Answer retrieved (answer@k) | The expected pages' passages among the top k contain every expected fact. Stricter: a page holds several chunks, and the one retrieved may not be the one with the answer |
| MRR@10 | Average of 1/rank of the first hit (0 if not in the top 10), for each of the two above |
| Correct | Every expected fact appears in the answer |
| Cites an expected page | At least one cited passage comes from an expected page |
| Declined | The answer says it doesn't know, or that the documents don't cover it |
| Supported citations | Cited sentences pass the same word-overlap check the web app shows |
| Routing | Small talk skips search; everything else searches (single-pass only) |

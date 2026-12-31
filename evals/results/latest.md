# DocuRAG evaluation

| Setting | Value |
|---|---|
| Run | 2026-12-31 02:33 UTC, commit 5b1ca2a |
| Questions | 30 (0 skipped: document not indexed) |
| Model | claude-sonnet-5 (anthropic) |
| Mode | single-pass, top 5 passages, routing on |
| Embeddings | sentence-transformers/all-MiniLM-L6-v2 (onnx) |
| Chunking | 500 characters, 50 overlap |
| Index | 4 documents, 1,673 chunks |

## Retrieval

Pages hold several chunks, so two questions: did a passage from an expected page come back, and did the passages from expected pages contain every expected fact? (MRR: average of 1/rank, 0 if not in the top 10.)

| Within the top | 1 | 3 | 5 | MRR@10 |
|---|---|---|---|---|
| Expected page retrieved | 15 of 24 (62%) | 20 of 24 (83%) | 23 of 24 (96%) | 0.744 |
| Answer retrieved | 12 of 24 (50%) | 16 of 24 (67%) | 20 of 24 (83%) | 0.614 |

## Answers

| Measure | Result |
|---|---|
| Correct (every expected fact present) | 21 of 24 (88%) |
| Expected facts found | 33 of 36 (92%) |
| Cites an expected page | 22 of 24 (92%) |
| Declined although the answer is in the documents | 3 of 24 (12%) |
| Declined questions the documents can't answer | 3 of 3 (100%) |
| Cited sentences supported by their passages | 53 of 53 (100%) |
| Answers citing a passage that wasn't retrieved | 0 of 30 (0%) |
| Routing (small talk skips search, the rest searches) | 30 of 30 (100%) |
| Errors | 0 |
| Average time per answer | 2.5 s |
| Average tokens per answer | 2,305 |

## Per question

| ID | Type | Page rank | Answer rank | Facts | Cites expected page | Route | Notes |
|---|---|---|---|---|---|---|---|
| pa-adult-aerobic | answerable | 3 | 4 | 3/3 | yes | search |  |
| pa-adult-muscle | answerable | 5 | 5 | 1/1 | yes | search |  |
| pa-youth | answerable | 1 | 1 | 2/2 | yes | search |  |
| pa-preschool | answerable | 1 | 1 | 1/1 | yes | search |  |
| pa-pregnancy | answerable | 1 | 1 | 1/1 | yes | search |  |
| pa-older-balance | answerable | 2 | 2 | 1/1 | yes | search |  |
| pa-moderate-mets | answerable | 1 | 1 | 2/2 | yes | search |  |
| pa-sit-less | answerable | 1 | 1 | 1/1 | yes | search |  |
| irs-final-return-due | answerable | 1 | 1 | 1/1 | yes | search |  |
| irs-1041-threshold | answerable | 1 | 1 | 1/1 | yes | search |  |
| irs-refund-form | answerable | 1 | 1 | 1/1 | yes | search |  |
| irs-form-56 | answerable | 2 | 2 | 1/1 | yes | search |  |
| irs-personal-rep | answerable | 1 | 1 | 2/2 | yes | search |  |
| irs-706-due | answerable | 4 | miss | 0/1 | no | search | declined; answer wasn't in the passages |
| irs-exemption | answerable | 2 | 2 | 1/1 | yes | search |  |
| irs-exclusion-2025 | answerable | 1 | 3 | 1/1 | yes | search |  |
| hipaa-covered | answerable | 1 | 1 | 3/3 | yes | search |  |
| hipaa-phi | answerable | 3 | miss | 0/1 | yes | search | declined; answer wasn't in the passages |
| hipaa-deid | answerable | 1 | miss | 2/2 | yes | search |  |
| hipaa-minimum | answerable | 1 | 1 | 1/1 | yes | search |  |
| hipaa-civil | answerable | 1 | 1 | 2/2 | yes | search |  |
| hipaa-criminal | answerable | 1 | 5 | 2/2 | yes | search |  |
| hipaa-compliance | answerable | miss | miss | 0/1 | no | search | declined; answer wasn't in the passages; top hit: Summary of the HIPAA Privacy Rule.pdf p.17 |
| hipaa-tpo | answerable | 4 | 4 | 3/3 | yes | search |  |
| none-ibuprofen | unanswerable | - | - | - | - | search | declined |
| none-world-cup | unanswerable | - | - | - | - | search | declined |
| none-iron | unanswerable | - | - | - | - | search | declined |
| talk-hello | small talk | - | - | - | - | chat |  |
| talk-thanks | small talk | - | - | - | - | chat |  |
| talk-capabilities | small talk | - | - | - | - | chat |  |

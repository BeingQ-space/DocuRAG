# DocuRAG evaluation

| Setting | Value |
|---|---|
| Commit | 130044c |
| Questions | 30 (0 skipped: document not indexed) |
| Model | claude-sonnet-5 (anthropic) |
| Mode | single-pass, top 5 passages, routing on |
| Embeddings | sentence-transformers/all-MiniLM-L6-v2 (onnx) |
| Chunking | sentences, 500 characters, 50 overlap |
| Index | 4 documents, 1,832 chunks |

## Retrieval

Pages hold several chunks, so two questions: did a passage from an expected page come back, and did the passages from expected pages contain every expected fact? (MRR: average of 1/rank, 0 if not in the top 10.)

| Within the top | 1 | 3 | 5 | MRR@10 |
|---|---|---|---|---|
| Expected page retrieved | 18 of 24 (75%) | 23 of 24 (96%) | 24 of 24 (100%) | 0.851 |
| Answer retrieved | 16 of 24 (67%) | 20 of 24 (83%) | 22 of 24 (92%) | 0.769 |

## Answers

| Measure | Result |
|---|---|
| Correct (every expected fact present) | 22 of 24 (92%) |
| Expected facts found | 34 of 36 (94%) |
| Cites an expected page | 23 of 24 (96%) |
| Declined although the answer is in the documents | 0 of 24 (0%) |
| Declined questions the documents can't answer | 3 of 3 (100%) |
| Cited sentences supported by their passages | 55 of 55 (100%) |
| Answers citing a passage that wasn't retrieved | 0 of 30 (0%) |
| Routing (small talk skips search, the rest searches) | 30 of 30 (100%) |
| Errors | 0 |
| Average time per answer | 2.4 s |
| Average tokens per answer | 2,186 |

## Per question

| ID | Type | Page rank | Answer rank | Facts | Cites expected page | Route | Notes |
|---|---|---|---|---|---|---|---|
| pa-adult-aerobic | answerable | 3 | 8 | 2/3 | no | search |  |
| pa-adult-muscle | answerable | 3 | 3 | 1/1 | yes | search |  |
| pa-youth | answerable | 2 | 2 | 2/2 | yes | search |  |
| pa-preschool | answerable | 1 | 1 | 1/1 | yes | search |  |
| pa-pregnancy | answerable | 1 | 1 | 1/1 | yes | search |  |
| pa-older-balance | answerable | 4 | 4 | 1/1 | yes | search |  |
| pa-moderate-mets | answerable | 1 | 1 | 2/2 | yes | search |  |
| pa-sit-less | answerable | 1 | 1 | 1/1 | yes | search |  |
| irs-final-return-due | answerable | 1 | 1 | 1/1 | yes | search |  |
| irs-1041-threshold | answerable | 1 | 1 | 1/1 | yes | search |  |
| irs-refund-form | answerable | 1 | 1 | 1/1 | yes | search |  |
| irs-form-56 | answerable | 1 | 1 | 1/1 | yes | search |  |
| irs-personal-rep | answerable | 1 | 1 | 2/2 | yes | search |  |
| irs-706-due | answerable | 1 | 1 | 1/1 | yes | search |  |
| irs-exemption | answerable | 1 | 1 | 1/1 | yes | search |  |
| irs-exclusion-2025 | answerable | 1 | 1 | 1/1 | yes | search |  |
| hipaa-covered | answerable | 1 | 1 | 3/3 | yes | search |  |
| hipaa-phi | answerable | 2 | 4 | 1/1 | yes | search |  |
| hipaa-deid | answerable | 1 | 1 | 2/2 | yes | search |  |
| hipaa-minimum | answerable | 1 | 1 | 1/1 | yes | search |  |
| hipaa-civil | answerable | 1 | 2 | 2/2 | yes | search |  |
| hipaa-criminal | answerable | 1 | miss | 1/2 | yes | search |  |
| hipaa-compliance | answerable | 2 | 2 | 1/1 | yes | search |  |
| hipaa-tpo | answerable | 1 | 1 | 3/3 | yes | search |  |
| none-ibuprofen | unanswerable | - | - | - | - | search | declined |
| none-world-cup | unanswerable | - | - | - | - | search | declined |
| none-iron | unanswerable | - | - | - | - | search | declined |
| talk-hello | small talk | - | - | - | - | chat |  |
| talk-thanks | small talk | - | - | - | - | chat |  |
| talk-capabilities | small talk | - | - | - | - | chat |  |

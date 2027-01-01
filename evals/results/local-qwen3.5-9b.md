# DocuRAG evaluation

| Setting | Value |
|---|---|
| Commit | fc10264 |
| Questions | 36 (0 skipped: document not indexed) |
| Model | qwen3.5:9b (ollama) |
| Mode | single-pass, top 5 passages, routing on |
| Embeddings | sentence-transformers/all-MiniLM-L6-v2 (onnx) |
| Chunking | sentences, 500 characters, 50 overlap |
| Index | 10 documents, 1,885 chunks |

## Retrieval

Pages hold several chunks, so two questions: did a passage from an expected page come back, and did the passages from expected pages contain every expected fact? (MRR: average of 1/rank, 0 if not in the top 10.)

| Within the top | 1 | 3 | 5 | MRR@10 |
|---|---|---|---|---|
| Expected page retrieved | 25 of 30 (83%) | 28 of 30 (93%) | 30 of 30 (100%) | 0.887 |
| Answer retrieved | 21 of 30 (70%) | 26 of 30 (87%) | 28 of 30 (93%) | 0.802 |

## Answers

| Measure | Result |
|---|---|
| Correct (every expected fact present) | 30 of 30 (100%) |
| Expected facts found | 43 of 43 (100%) |
| Cites an expected page | 27 of 30 (90%) |
| Declined although the answer is in the documents | 0 of 30 (0%) |
| Declined questions the documents can't answer | 3 of 3 (100%) |
| Cited sentences supported by their passages | 74 of 75 (99%) |
| Answers citing a passage that wasn't retrieved | 0 of 36 (0%) |
| Routing (small talk skips search, the rest searches) | 36 of 36 (100%) |
| Errors | 0 |
| Average time per answer | 9.7 s |
| Average tokens per answer | 1,147 |

## Per question

| ID | Type | Page rank | Answer rank | Facts | Cites expected page | Route | Notes |
|---|---|---|---|---|---|---|---|
| pa-adult-aerobic | answerable | 3 | 3 | 3/3 | yes | search |  |
| pa-adult-muscle | answerable | 5 | 7 | 1/1 | no | search |  |
| pa-youth | answerable | 1 | 1 | 2/2 | yes | search |  |
| pa-preschool | answerable | 1 | 1 | 1/1 | yes | search |  |
| pa-pregnancy | answerable | 1 | 1 | 1/1 | yes | search |  |
| pa-older-balance | answerable | 1 | 1 | 1/1 | yes | search |  |
| pa-moderate-mets | answerable | 1 | 1 | 2/2 | yes | search |  |
| pa-sit-less | answerable | 1 | 1 | 1/1 | yes | search |  |
| irs-final-return-due | answerable | 1 | 1 | 1/1 | yes | search |  |
| irs-1041-threshold | answerable | 1 | 1 | 1/1 | yes | search |  |
| irs-refund-form | answerable | 1 | 1 | 1/1 | yes | search |  |
| irs-form-56 | answerable | 1 | 1 | 1/1 | yes | search |  |
| irs-personal-rep | answerable | 1 | 1 | 2/2 | yes | search |  |
| irs-706-due | answerable | 1 | 1 | 1/1 | yes | search |  |
| irs-exemption | answerable | 2 | 2 | 1/1 | yes | search |  |
| irs-exclusion-2025 | answerable | 1 | 1 | 1/1 | yes | search |  |
| hipaa-covered | answerable | 1 | 1 | 3/3 | yes | search |  |
| hipaa-phi | answerable | 3 | 8 | 1/1 | no | search |  |
| hipaa-deid | answerable | 1 | 1 | 2/2 | yes | search |  |
| hipaa-minimum | answerable | 1 | 1 | 1/1 | yes | search |  |
| hipaa-civil | answerable | 1 | 2 | 2/2 | yes | search |  |
| hipaa-criminal | answerable | 1 | 2 | 2/2 | yes | search |  |
| hipaa-compliance | answerable | 1 | 1 | 1/1 | yes | search |  |
| hipaa-tpo | answerable | 1 | 1 | 3/3 | yes | search |  |
| irs-form-4810 | answerable | 1 | 2 | 1/1 | yes | search |  |
| irs-form-5495 | answerable | 1 | 5 | 2/2 | yes | search |  |
| irs-form-4768 | answerable | 1 | 1 | 1/1 | yes | search |  |
| irs-form-8971-due | answerable | 1 | 1 | 1/1 | yes | search |  |
| hipaa-limited-data-set | answerable | 1 | 1 | 1/1 | yes | search |  |
| pa-move-your-way | answerable | 4 | 4 | 1/1 | no | search |  |
| none-ibuprofen | unanswerable | - | - | - | - | search | declined |
| none-world-cup | unanswerable | - | - | - | - | search | declined |
| none-iron | unanswerable | - | - | - | - | search | declined |
| talk-hello | small talk | - | - | - | - | chat |  |
| talk-thanks | small talk | - | - | - | - | chat |  |
| talk-capabilities | small talk | - | - | - | - | chat |  |

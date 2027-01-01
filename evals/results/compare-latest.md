# Retrieval comparison

Retrieval only (no answer-model calls). Each embedding model was built in a temporary index from the same PDFs; your real index wasn't changed. Exact-term questions hinge on a form number or name.

| Embedding model | Search | Page in top 5 | Answer in top 1 | Answer in top 3 | Answer in top 5 | Answer MRR@10 | Exact-term in top 5 | Time per question |
|---|---|---|---|---|---|---|---|---|
| all-MiniLM-L6-v2 | meaning | 28 of 30 (93%) | 18 of 30 (60%) | 22 of 30 (73%) | 24 of 30 (80%) | 0.682 | 2 of 6 (33%) | 11 ms |
| all-MiniLM-L6-v2 | meaning + keywords | 29 of 30 (97%) | 21 of 30 (70%) | 24 of 30 (80%) | 24 of 30 (80%) | 0.772 | 3 of 6 (50%) | 21 ms |
| all-MiniLM-L6-v2 | meaning + keywords + rerank (jina-reranker-v1-tiny-en) | 29 of 30 (97%) | 20 of 30 (67%) | 24 of 30 (80%) | 25 of 30 (83%) | 0.745 | 5 of 6 (83%) | 290 ms |
| all-MiniLM-L6-v2 | meaning + keywords + rerank (bge-reranker-base) (current) | 30 of 30 (100%) | 21 of 30 (70%) | 26 of 30 (87%) | 28 of 30 (93%) | 0.802 | 6 of 6 (100%) | 2460 ms |

## Index builds

| Embedding model | Chunks | Seconds to index |
|---|---|---|
| all-MiniLM-L6-v2 | 1,850 | 45 |

## Where they disagree

Rank at which each question's answer was retrieved (miss = not in the top 10).

| Question | all-MiniLM-L6-v2, meaning | all-MiniLM-L6-v2, meaning + keywords | all-MiniLM-L6-v2, meaning + keywords + rerank (jina-reranker-v1-tiny-en) | all-MiniLM-L6-v2, meaning + keywords + rerank (bge-reranker-base) |
|---|---|---|---|---|
| pa-adult-aerobic | 8 | 7 | 6 | 3 |
| pa-adult-muscle | 3 | 1 | 7 | 7 |
| pa-youth | 2 | 1 | 1 | 1 |
| pa-older-balance | 4 | 2 | 1 | 1 |
| irs-exemption | 1 | 1 | miss | 2 |
| hipaa-phi | 4 | 7 | miss | 8 |
| hipaa-criminal | miss | 8 | 2 | 2 |
| hipaa-compliance | 2 | 1 | 1 | 1 |
| hipaa-tpo | 1 | 1 | 2 | 1 |
| irs-form-4810 | miss | 7 | 3 | 2 |
| irs-form-5495 | miss | miss | miss | 5 |
| irs-form-4768 | miss | 2 | 1 | 1 |
| pa-move-your-way | miss | 9 | 5 | 4 |

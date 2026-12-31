# Chunking sweep

Retrieval only (no model calls). Each setting was built in a temporary index from the same PDFs; your real index wasn't changed.

| Chunking | Chunks | Page in top 5 | Answer in top 1 | Answer in top 3 | Answer in top 5 | Answer MRR@10 |
|---|---|---|---|---|---|---|
| lines 500/50 (current) | 1,673 | 23 of 24 (96%) | 12 of 24 (50%) | 16 of 24 (67%) | 20 of 24 (83%) | 0.614 |
| lines 800/100 | 1,109 | 21 of 24 (88%) | 16 of 24 (67%) | 18 of 24 (75%) | 21 of 24 (88%) | 0.74 |
| sentences 500/50 | 1,832 | 24 of 24 (100%) | 16 of 24 (67%) | 20 of 24 (83%) | 22 of 24 (92%) | 0.769 |
| sentences 800/120 | 1,147 | 22 of 24 (92%) | 15 of 24 (62%) | 20 of 24 (83%) | 21 of 24 (88%) | 0.73 |
| sentences 800/120 + headers | 1,147 | 21 of 24 (88%) | 14 of 24 (58%) | 17 of 24 (71%) | 19 of 24 (79%) | 0.685 |
| sentences 1000/150 + headers | 936 | 19 of 24 (79%) | 16 of 24 (67%) | 17 of 24 (71%) | 18 of 24 (75%) | 0.701 |

## Where the settings disagree

Rank at which each question's answer was retrieved (miss = not in the top 10).

| Question | lines 500/50 | lines 800/100 | sentences 500/50 | sentences 800/120 | sentences 800/120 + headers | sentences 1000/150 + headers |
|---|---|---|---|---|---|---|
| pa-adult-aerobic | 4 | 4 | 8 | 7 | 6 | 5 |
| pa-adult-muscle | 5 | 3 | 3 | 3 | 6 | 7 |
| pa-youth | 1 | 1 | 2 | 1 | 5 | miss |
| pa-older-balance | 2 | 1 | 4 | 1 | 2 | 1 |
| pa-sit-less | 1 | 4 | 1 | 5 | 4 | 7 |
| irs-1041-threshold | 1 | 2 | 1 | 1 | 1 | 1 |
| irs-refund-form | 1 | 1 | 1 | 2 | 2 | 1 |
| irs-form-56 | 2 | 1 | 1 | 1 | 1 | 1 |
| irs-personal-rep | 1 | 1 | 1 | 2 | 6 | 3 |
| irs-706-due | miss | 4 | 1 | 2 | 2 | 1 |
| irs-exemption | 2 | 1 | 1 | 1 | 1 | 1 |
| irs-exclusion-2025 | 3 | 1 | 1 | 1 | 1 | 1 |
| hipaa-covered | 1 | 6 | 1 | 1 | 1 | miss |
| hipaa-phi | miss | miss | 4 | miss | miss | miss |
| hipaa-deid | miss | 1 | 1 | 1 | 1 | 1 |
| hipaa-civil | 1 | 1 | 2 | 1 | 1 | 1 |
| hipaa-criminal | 5 | 1 | miss | 1 | 1 | 1 |
| hipaa-compliance | miss | miss | 2 | miss | miss | miss |
| hipaa-tpo | 4 | 1 | 1 | 3 | 1 | 1 |

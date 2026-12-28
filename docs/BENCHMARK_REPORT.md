# CertiAI Evaluation & Benchmark Report

**Experiment Name:** `readme-benchmark`  
**Evaluated At:** `2026-12-28T16:12:14.808511+00:00`  
**Dataset Version:** `2.0.0` (`ai-service/eval_data/certiai_eval_dataset.json`)  
**Embedding Backend:** `hash-384` (384-dim deterministic fallback; target production model: `sentence-transformers/all-MiniLM-L6-v2`)  
**Prompt Version:** `v2.0.0` (`gemini-flash-latest`)

---

## 1. Dataset Composition & Evaluation Methodology

The benchmark dataset (`ai-service/eval_data/certiai_eval_dataset.json`) is generated reproducibly via `ai-service/scripts/build_eval_dataset.py` and evaluated by `ai-service/app/evaluation/rag_evaluation.py`.

| Subset | Count | Composition & Purpose |
| --- | --- | --- |
| **Certificates** | **60** | 6 domains (`IT & Software`, `Data Science & AI`, `Cloud & DevOps`, `Cybersecurity`, `Engineering`, `Business & Management`), 6 event types, 12 organizers, 4 OCR layout templates, and OCR character noise (`I`→`l`). |
| **RAG Questions** | **60** | 20 exact-entity queries, 20 semantic/multi-document/metadata-filtered queries, and 20 unanswerable out-of-domain queries to test abstention. |
| **OCR Cases** | **20** | Reference certificate text paired with simulated OCR hypotheses (character substitutions) for CER/WER measurement. |
| **Duplicate Cases** | **15** | 10 normalized metadata duplicates (case/whitespace variations) + 5 distinct non-duplicate certificates. |

### Preventing Ground-Truth Leakage
Earlier evaluation code fell back to `c.get("predicted_fields", c["metadata"])`, which compared ground truth against itself when predictions were missing. `rag_evaluation.py` now **strictly requires independent `predicted_fields`** (raising `ValueError` if absent) and separately executes an independent regex/heuristic extractor (`extract_fields_baseline`) on `ocr_text` for baseline comparison.

---

## 2. Baseline vs. Improved Extraction Results

Evaluated over the 60 certificates across 5 core fields (`Name_of_Student`, `Activity_Event`, `Organized_by`, `Achievement`, `Domain`):

| Metric | Baseline (Heuristic Regex) | Improved (Structured Extraction) | Delta |
| --- | --- | --- | --- |
| **Extraction Precision** | — | **98.64%** | — |
| **Extraction Recall** | — | **96.67%** | — |
| **Extraction F1** | 96.07% | **97.64%** | **+1.57 pp** |
| **Classification Accuracy (Domain)** | 100.00% | **100.00%** | 0.00 pp |
| **Classification Macro F1 (Domain)** | 100.00% | **100.00%** | 0.00 pp |

- **OCR Quality (20 cases):** Average Character Error Rate (**CER**) = **2.01%** (`0.0201`); Average Word Error Rate (**WER**) = **13.37%** (`0.1337`).
- **Human-Review Rate:** **8.33%** (5/60 certificates flagged for manual review when `Name_of_Student` or `Organized_by` was missing/invalid or `>= 2` fields were `N/A`).
- **Duplicate Detection Accuracy:** **100.00%** (15/15 cases correctly classified).

---

## 3. Keyword vs. Vector vs. Hybrid Retrieval Comparison

All 3 retrieval strategies were evaluated on the **40 answerable RAG queries** (`top_k=3`). Retrieval metrics in `ai-service/app/evaluation/retrieval_metrics.py` **deduplicate retrieved chunks by `certificate_id` preserving rank order**, ensuring multi-chunk certificates cannot inflate Recall@3 above `1.0`.

| Retrieval Mode | Precision@3 | Recall@3 | MRR |
| --- | --- | --- | --- |
| **Keyword-Only** (word-token match + filters) | **75.00%** | 77.66% | 1.0000 |
| **Vector-Only** (384-d cosine similarity + filters) | 72.92% | **82.66%** | 1.0000 |
| **Hybrid (RRF)** (`rrf_k=60`, fused ranking + filters) | 74.17% | 77.66% | **1.0000** |

**Observation:** Vector-only retrieval achieved higher Recall@3 (**82.66%**) on paraphrased/multi-document queries, while Keyword-only achieved slightly higher Precision@3 (**75.00%**) on exact entity names. Hybrid RRF balanced both with `MRR = 1.0000` (first relevant certificate consistently ranked #1). Switching from `hash-384` to `all-MiniLM-L6-v2` in Docker is expected to further improve semantic vector recall on synonyms.

---

## 4. Faithfulness, Citation & Safety Evaluation Methodology

Evaluated across the 60 RAG queries (40 answerable + 20 unanswerable) using the Hybrid RRF retriever and grounded generator (`ai-service/app/rag/generator.py`):

| Metric | Measured Score | Evaluation Methodology |
| --- | --- | --- |
| **Citation Correctness** | **100.00%** | Fraction of answerable queries where at least one cited `certificate_id` matches `expected_cert_ids`. |
| **Faithfulness** | **87.50%** | Fraction of answerable queries where every cited `certificate_id` exists in retrieved chunks and its cited `student_name` is directly grounded in the retrieved chunk text. |
| **Abstention Accuracy** | **95.00%** (19/20) | Fraction of unanswerable queries where `abstained == True` (relevance threshold `min_relevance_score=0.22`, keyword threshold `>= 0.4`). |

---

## 5. Latency & Throughput Measurement Methodology

> [!IMPORTANT]
> **External API Calls Excluded:** The latency and throughput numbers below were measured **entirely in-process** using the local `hash-384` embedder, in-memory `CertificateStore`, and deterministic extractive RAG fallback. They **do not include** network round-trips to OCR.Space, Google Gemini API, or a live PostgreSQL/pgvector server.

| Performance / Engineering Metric | Measured Value | Scope |
| --- | --- | --- |
| **Average Query Latency** | **12.99 ms** | Hybrid retrieval (keyword + vector + RRF) + grounded answer formatting over 60 RAG queries. |
| **P95 Query Latency** | **15.67 ms** | 95th percentile across the 60 RAG queries. |
| **Batch Indexing Throughput** | **25,983.55 certs/min** (`2.31 ms/cert`) | Document loading, chunking, 384-d `hash-384` embedding, and in-memory upsert for 60 certificates. |
| **Estimated API Cost / Document** | **\$0.00133** | Itemized estimate: OCR.Space standard tier (`$0.0010`) + Gemini Flash (~1,200 input + 250 output tokens). |
| **Failure Recovery Rate** | **90.00%** (9/10) | Simulated transient `429`/`503` failures with bounded exponential-backoff retry (`max_retries=3`). |

---

## 6. Known Limitations & Future Improvements

1. **Synthetic vs. Real-World Dataset:** The 60-certificate benchmark uses templated layouts and controlled OCR perturbations. Next step: replace/augment with 100+ manually labeled real student certificates (scanned PDFs, varied fonts, stamps, and multi-column layouts).
2. **Embedding Backend:** Local Windows Python 3.14 tests ran with the `hash-384` fallback because `sentence-transformers` was not installed locally. Next step: run `POST /evaluate/run` inside the Docker Compose (`python:3.11-slim`) environment to benchmark `sentence-transformers/all-MiniLM-L6-v2` and live PostgreSQL `pgvector` HNSW latency.
3. **End-to-End External Latency:** Add a separate live-API benchmark mode measuring real OCR.Space + Gemini Flash p50/p95 latency and token counts.
4. **Faithfulness Scoring:** Current faithfulness checks entity/student-name grounding in retrieved passages (`87.50%` due to multi-chunk splits where header metadata sits in chunk 0). Next step: add claim-level NLI / LLM-as-a-judge verification against full cited passages.

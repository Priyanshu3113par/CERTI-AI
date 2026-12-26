# CertiAI — Applied AI + LLM + RAG Certificate Intelligence Platform

**CertiAI** transforms unstructured student/employee certificate images and Google Drive links into verified structured records, searchable vector knowledge, grounded RAG answers with citations, and formatted Excel reports.

---

## Architecture Overview

| Layer | Technology |
| --- | --- |
| Frontend | HTML, CSS (Glassmorphism UI), Vanilla JS |
| Application Backend | Node.js + Express (`backend/`) |
| AI / RAG Service | Python + FastAPI (`ai-service/`) |
| Primary Database | PostgreSQL + `pgvector` (`backend/db/schema.sql`) |
| Offline / Export Store | ExcelJS (`downloads/certificates.xlsx`) |
| OCR | OCR.Space API |
| LLM | Google Gemini API (with regex fallback when key unset) |
| Embeddings | Sentence Transformers (`all-MiniLM-L6-v2`, 384-dim) |
| Background Jobs | BullMQ + Redis (tracked async fallback when Redis disabled) |
| Testing & CI | Jest, Supertest, Pytest, GitHub Actions |
| Deployment | Docker & Docker Compose |

```mermaid
flowchart LR
    UI["Frontend SPA (public/)"] --> Node["Node.js / Express (backend/)"]
    Node --> OCR["OCR.Space API"]
    Node --> Gemini["Gemini Structured Extraction + Zod"]
    Node --> PG[("PostgreSQL + pgvector")]
    Node --> Redis["BullMQ + Redis"]
    Node --> FastAPI["Python FastAPI AI Service (ai-service/)"]
    FastAPI --> PG
    FastAPI --> Emb["Sentence Transformers (384-d)"]
    FastAPI --> GeminiRAG["Gemini Grounded RAG & Tools"]
```

---

## Key Capabilities

1. **Validated Extraction Pipeline (`POST /api/extract`)**
   - MIME/extension check, 5MB limit, and magic-byte file verification (PNG, JPEG, WEBP, PDF).
   - SHA-256 file hash + Google Drive link + metadata fingerprint duplicate detection (`409 Conflict`).
   - OCR.Space text extraction -> Gemini structured JSON extraction + Zod schema validation (or regex fallback if `GEMINI_API_KEY` is omitted).
   - Field-level evidence confidence scoring, missing field detection, prompt version tracking, and human-review flagging.

2. **PostgreSQL + pgvector Schema (`backend/db/schema.sql`)**
   - Tables: `users`, `students`, `certificates`, `extraction_results`, `skills`, `certificate_skills`, `document_chunks` (`VECTOR(384)` + `tsvector` GIN index + HNSW index), `ai_jobs`, `conversations`, `messages`, `audit_logs`, `prompt_versions`, `eval_datasets`, `eval_runs`.
   - Includes Excel-to-PostgreSQL migration script: `node backend/scripts/migrate_excel_to_postgres.js`.

3. **Hybrid RAG & Controlled Tools (`ai-service/`)**
   - Document chunking + 384-dim embeddings + `pgvector` cosine search + PostgreSQL `tsvector` keyword search fused via Reciprocal Rank Fusion (RRF) with metadata filters (`domain`, `level`, `student_name`, `achievement`, `organized_by`).
   - Grounded answers with inline `[C1]` citations distinguishing **exact** vs **semantic** matches, and explicit abstention when evidence is missing.
   - Canonical skill normalization (`app/agents/skill_normalizer.py`), portfolio summarization (`app/agents/summarizer.py`), and allowlisted analytics/export tools (`app/agents/tool_runner.py`).

4. **Evaluation Suite (`ai-service/app/evaluation/`)**
   - Measures OCR CER/WER, extraction Precision/Recall/F1, classification Accuracy/Macro F1, retrieval Precision@K/Recall@K/MRR, citation correctness, abstention accuracy, and query latency against `ai-service/eval_data/certiai_eval_dataset.json`.

5. **Review Queue, Monitor & Auth/RBAC**
   - `GET /api/certificates/review-queue`, `PATCH /api/certificates/:id/review`, `GET /api/jobs`, `POST /api/export/excel`.
   - `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me` with `admin` / `reviewer` / `viewer` roles (`AUTH_REQUIRED=true` enforces RBAC).

---

## Quick Start

### Local Development (without Docker)
1. Copy `.env.example` to `.env` and fill in your API keys (`GEMINI_API_KEY`, `OCR_SPACE_API_KEY`, and optionally `DATABASE_URL`).
2. Install Node dependencies and start the backend:
   ```bash
   npm install
   npm start
   ```
3. Install Python dependencies and start the AI service:
   ```bash
   cd ai-service
   pip install -r requirements.txt
   uvicorn app.main:app --host 0.0.0.0 --port 8000
   ```
4. Open `http://localhost:5000` (or the `PORT` configured in `.env`).

### Full Stack with Docker Compose
```bash
cp .env.example .env
# Add GEMINI_API_KEY and OCR_SPACE_API_KEY to .env
docker compose up --build
```
This starts PostgreSQL (`pgvector/pgvector:pg16` with `schema.sql` auto-applied), Redis, `ai-service` on port `8000`, and `backend` on port `5000`.

### Migrate Existing Excel Records to PostgreSQL
```bash
node backend/scripts/migrate_excel_to_postgres.js
```

---

## Running Automated Tests

- **Backend (Jest + Supertest):**
  ```bash
  npm test
  ```
- **AI Service (Pytest):**
  ```bash
  cd ai-service
  python -m pytest -v
  ```

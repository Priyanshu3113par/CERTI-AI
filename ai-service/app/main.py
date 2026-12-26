import time
from pathlib import Path
from typing import Any, Dict, List
from fastapi import FastAPI

from .config import get_settings
from .database import CertificateStore
from .embeddings.embedding_service import EmbeddingService
from .ingestion.document_loader import load_certificate_document
from .ingestion.chunking import chunk_document
from .retrieval.hybrid_search import run_hybrid_search
from .rag.generator import generate_rag_answer
from .agents.skill_normalizer import normalize_skills
from .agents.summarizer import summarize_portfolio
from .agents.tool_runner import detect_tool_intent, execute_controlled_tool
from .evaluation.rag_evaluation import run_evaluation_suite
from .schemas.models import (
    CertificateIngestRequest,
    EvalRunRequest,
    RagQueryRequest,
    RagQueryResponse,
    SkillNormalizeRequest,
    SummarizeRequest,
)


def create_app(store_override: CertificateStore | None = None, embedder_override: EmbeddingService | None = None) -> FastAPI:
    settings = get_settings()
    store = store_override or CertificateStore(settings.database_url)
    embedder = embedder_override or EmbeddingService(
        model_name=settings.embedding_model,
        backend=settings.embedding_backend,
        dim=settings.embedding_dim,
    )

    app = FastAPI(title="CertiAI RAG & AI Service", version="2.0.0")

    def _sync_records_into_memory(records: List[Dict[str, Any]] | None) -> None:
        if not records or store.mode != "in-memory":
            return
        for idx, rec in enumerate(records):
            cid = str(rec.get("id") or rec.get("certificate_id") or f"rec-{idx + 1}")
            ocr_text = str(rec.get("ocr_text") or "")
            doc = load_certificate_document(cid, ocr_text, rec)
            chunks = chunk_document(doc["text"], doc["metadata"])
            vecs = embedder.embed_texts([c["chunk_text"] for c in chunks])
            store.upsert_chunks(cid, chunks, vecs)

    @app.get("/health")
    def health() -> Dict[str, Any]:
        return {
            "status": "ok",
            "store_mode": store.mode,
            "embedding_backend": embedder.active_backend,
            "embedding_dim": embedder.dim,
        }

    @app.post("/ingest/certificate")
    def ingest_certificate(req: CertificateIngestRequest) -> Dict[str, Any]:
        doc = load_certificate_document(req.certificate_id, req.ocr_text, req.metadata)
        chunks = chunk_document(doc["text"], doc["metadata"])
        vecs = embedder.embed_texts([c["chunk_text"] for c in chunks])
        count = store.upsert_chunks(req.certificate_id, chunks, vecs)
        return {
            "certificate_id": req.certificate_id,
            "chunks_indexed": count,
            "store_mode": store.mode,
        }

    @app.post("/rag/query", response_model=RagQueryResponse)
    async def rag_query(req: RagQueryRequest) -> RagQueryResponse:
        t0 = time.perf_counter()
        _sync_records_into_memory(req.records)

        history = store.get_messages(req.conversation_id)
        conv_id = store.save_message(req.conversation_id, "user", req.question)

        tool_intent = detect_tool_intent(req.question)
        if tool_intent:
            records_pool = req.records if req.records is not None else store.list_all_metadata()
            tool_res = execute_controlled_tool(tool_intent, req.question, records_pool)
            store.save_message(conv_id, "assistant", tool_res["answer"], tool_calls=[{"tool": tool_intent}])
            return RagQueryResponse(
                answer=tool_res["answer"],
                abstained=False,
                citations=[],
                conversation_id=conv_id,
                retrieval_mode="controlled_tool",
                latency_ms=int((time.perf_counter() - t0) * 1000),
                tool_used=tool_intent,
            )

        filters_dict = req.filters.model_dump(exclude_none=True)
        hits = run_hybrid_search(
            req.question,
            store,
            embedder,
            filters=filters_dict,
            top_k=req.top_k,
        )

        rag_out = await generate_rag_answer(
            req.question,
            hits,
            history=history,
            gemini_api_key=settings.gemini_api_key,
            gemini_model=settings.gemini_model,
            min_relevance_score=settings.min_relevance_score,
        )

        citations_dicts = [c.model_dump() for c in rag_out["citations"]]
        store.save_message(conv_id, "assistant", rag_out["answer"], citations=citations_dicts)

        return RagQueryResponse(
            answer=rag_out["answer"],
            abstained=rag_out["abstained"],
            citations=rag_out["citations"],
            conversation_id=conv_id,
            retrieval_mode=f"hybrid ({store.mode})",
            latency_ms=int((time.perf_counter() - t0) * 1000),
        )

    @app.post("/agents/summarize")
    async def summarize(req: SummarizeRequest) -> Dict[str, Any]:
        _sync_records_into_memory(req.records)
        records_pool = req.records if req.records is not None else store.list_all_metadata()
        return await summarize_portfolio(
            records_pool,
            student_name=req.student_name,
            certificate_id=req.certificate_id,
            gemini_api_key=settings.gemini_api_key,
            gemini_model=settings.gemini_model,
        )

    @app.post("/agents/normalize-skills")
    def normalize(req: SkillNormalizeRequest) -> Dict[str, Any]:
        normalized = normalize_skills(req.skills, context_text=req.context_text)
        return {"normalized_skills": normalized}

    @app.post("/evaluate/run")
    async def evaluate(req: EvalRunRequest) -> Dict[str, Any]:
        default_dataset = Path(__file__).resolve().parent.parent / "eval_data" / "certiai_eval_dataset.json"
        dataset_path = req.dataset_path or str(default_dataset)
        return await run_evaluation_suite(dataset_path, experiment_name=req.experiment_name)

    return app


app = create_app()

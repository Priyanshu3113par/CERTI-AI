import asyncio
from app.database import CertificateStore
from app.embeddings.embedding_service import EmbeddingService
from app.ingestion.document_loader import load_certificate_document
from app.ingestion.chunking import chunk_document
from app.retrieval.hybrid_search import run_hybrid_search
from app.rag.generator import generate_rag_answer, ABSTENTION_MESSAGE


def test_rag_grounded_citations_and_abstention():
    embedder = EmbeddingService(backend="hash-384")
    store = CertificateStore(database_url="")

    doc = load_certificate_document(
        "c-ml",
        "Awarded to Priya Nair for Applied Machine Learning Hackathon Winner at IEEE India.",
        {
            "Name_of_Student": "Priya Nair",
            "Activity_Event": "Hackathon",
            "Details": "Applied Machine Learning",
            "Organized_by": "IEEE India",
            "Achievement": "Winner",
            "Domain": "IT & Software",
        },
    )
    chunks = chunk_document(doc["text"], doc["metadata"])
    store.upsert_chunks("c-ml", chunks, embedder.embed_texts([c["chunk_text"] for c in chunks]))

    hits = run_hybrid_search("Who won Applied Machine Learning Hackathon?", store, embedder, top_k=3)
    res = asyncio.run(generate_rag_answer("Who won Applied Machine Learning Hackathon?", hits, min_relevance_score=0.2))
    assert res["abstained"] is False
    assert "Priya Nair" in res["answer"]
    assert len(res["citations"]) == 1
    assert res["citations"][0].certificate_id == "c-ml"

    unans_hits = run_hybrid_search("Quantum Cryptography PhD at CERN", store, embedder, top_k=3)
    unans_res = asyncio.run(
        generate_rag_answer("Quantum Cryptography PhD at CERN", unans_hits, min_relevance_score=0.35)
    )
    assert unans_res["abstained"] is True
    assert unans_res["answer"] == ABSTENTION_MESSAGE
    assert unans_res["citations"] == []

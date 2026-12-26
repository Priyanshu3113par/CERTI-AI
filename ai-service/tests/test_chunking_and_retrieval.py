from app.database import CertificateStore
from app.embeddings.embedding_service import EmbeddingService
from app.ingestion.document_loader import load_certificate_document
from app.ingestion.chunking import chunk_document
from app.retrieval.hybrid_search import run_hybrid_search


def test_chunking_and_hybrid_search_with_filters():
    embedder = EmbeddingService(backend="hash-384")
    store = CertificateStore(database_url="")

    certs = [
        (
            "c1",
            "Awarded to Aarav Sharma for Machine Learning Fundamentals with Python at Coursera.",
            {"Name_of_Student": "Aarav Sharma", "Details": "Machine Learning Fundamentals", "Domain": "IT & Software", "Level": "International", "Achievement": "Completion"},
        ),
        (
            "c2",
            "Awarded to Meera Iyer for Business Leadership Workshop at IIM Bangalore.",
            {"Name_of_Student": "Meera Iyer", "Details": "Business Leadership", "Domain": "Business", "Level": "National", "Achievement": "Merit"},
        ),
    ]

    for cid, text, meta in certs:
        doc = load_certificate_document(cid, text, meta)
        chunks = chunk_document(doc["text"], doc["metadata"], chunk_size=120, overlap=20)
        assert len(chunks) >= 1
        vecs = embedder.embed_texts([c["chunk_text"] for c in chunks])
        assert all(len(v) == 384 for v in vecs)
        store.upsert_chunks(cid, chunks, vecs)

    hits = run_hybrid_search("machine learning Python", store, embedder, top_k=3)
    assert len(hits) >= 1
    assert hits[0]["certificate_id"] == "c1"
    assert hits[0]["match_type"] == "exact"

    filtered_hits = run_hybrid_search("Workshop", store, embedder, filters={"domain": "Business"}, top_k=3)
    assert all(h["metadata"]["domain"] == "Business" for h in filtered_hits)

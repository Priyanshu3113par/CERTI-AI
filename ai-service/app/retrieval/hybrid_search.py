import re
from typing import Any, Dict, List, Optional
from ..database import CertificateStore
from ..embeddings.embedding_service import EmbeddingService
from .vector_search import run_vector_search
from .keyword_search import run_keyword_search

STOP_WORDS = {
    "the", "and", "for", "with", "who", "what", "which", "have", "has", "find",
    "all", "are", "from", "related", "about", "students", "student", "certificate",
    "certificates", "completed", "in", "on", "to", "of", "a", "an", "show", "me"
}


def _query_terms(query: str) -> List[str]:
    return [
        t for t in re.findall(r"[a-z0-9]+", (query or "").lower())
        if len(t) >= 2 and t not in STOP_WORDS
    ]


def run_hybrid_search(
    query: str,
    store: CertificateStore,
    embedder: EmbeddingService,
    filters: Optional[Dict[str, Any]] = None,
    top_k: int = 5,
    rrf_k: int = 60,
) -> List[Dict[str, Any]]:
    """
    Combine pgvector/cosine similarity search with PostgreSQL/BM25 keyword search
    using Reciprocal Rank Fusion (RRF), and classify each match as exact vs semantic.
    """
    vec_hits = run_vector_search(query, store, embedder, filters=filters, top_k=max(top_k * 2, 10))
    kw_hits = run_keyword_search(query, store, filters=filters, top_k=max(top_k * 2, 10))

    fused: Dict[tuple[str, int], Dict[str, Any]] = {}

    for rank, hit in enumerate(vec_hits, start=1):
        key = (hit["certificate_id"], hit["chunk_index"])
        entry = fused.setdefault(
            key,
            {
                **hit,
                "vector_score": hit.get("score", 0.0),
                "keyword_score": 0.0,
                "rrf_score": 0.0,
            },
        )
        entry["vector_score"] = hit.get("score", 0.0)
        entry["rrf_score"] += 1.0 / (rrf_k + rank)

    for rank, hit in enumerate(kw_hits, start=1):
        key = (hit["certificate_id"], hit["chunk_index"])
        entry = fused.setdefault(
            key,
            {
                **hit,
                "vector_score": 0.0,
                "keyword_score": hit.get("score", 0.0),
                "rrf_score": 0.0,
            },
        )
        entry["keyword_score"] = hit.get("score", 0.0)
        entry["rrf_score"] += 1.0 / (rrf_k + rank)

    terms = _query_terms(query)
    results = list(fused.values())
    for item in results:
        text_lower = item["chunk_text"].lower()
        exact_term_hits = sum(1 for t in terms if t in text_lower)
        item["match_type"] = "exact" if (item["keyword_score"] >= 0.5 or (terms and exact_term_hits == len(terms))) else "semantic"
        item["combined_score"] = round(
            0.6 * float(item.get("vector_score", 0.0)) + 0.4 * float(item.get("keyword_score", 0.0)),
            4,
        )

    results.sort(key=lambda x: (x["rrf_score"], x["combined_score"]), reverse=True)
    return results[:top_k]

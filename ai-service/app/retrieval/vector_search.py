from typing import Any, Dict, List, Optional
from ..database import CertificateStore
from ..embeddings.embedding_service import EmbeddingService


def run_vector_search(
    query: str,
    store: CertificateStore,
    embedder: EmbeddingService,
    filters: Optional[Dict[str, Any]] = None,
    top_k: int = 5,
) -> List[Dict[str, Any]]:
    query_vec = embedder.embed_query(query)
    return store.vector_search(query_vec, filters=filters, top_k=top_k)

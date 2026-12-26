from typing import Any, Dict, List, Optional
from ..database import CertificateStore


def run_keyword_search(
    query: str,
    store: CertificateStore,
    filters: Optional[Dict[str, Any]] = None,
    top_k: int = 5,
) -> List[Dict[str, Any]]:
    return store.keyword_search(query, filters=filters, top_k=top_k)

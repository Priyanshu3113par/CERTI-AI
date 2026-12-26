from typing import Any, Dict, List
from ..schemas.models import CitationItem


def build_citations(retrieved_chunks: List[Dict[str, Any]]) -> List[CitationItem]:
    citations: List[CitationItem] = []
    seen_certs = set()

    for idx, chunk in enumerate(retrieved_chunks, start=1):
        cert_id = str(chunk.get("certificate_id", ""))
        if cert_id in seen_certs:
            continue
        seen_certs.add(cert_id)

        meta = chunk.get("metadata", {})
        citations.append(
            CitationItem(
                citation_id=f"C{len(citations) + 1}",
                certificate_id=cert_id,
                student_name=str(meta.get("student_name", "N/A")),
                title=str(meta.get("title", "N/A")),
                organized_by=str(meta.get("organized_by", "N/A")),
                domain=str(meta.get("domain", "N/A")),
                achievement=str(meta.get("achievement", "N/A")),
                passage=str(chunk.get("chunk_text", ""))[:320],
                match_type="exact" if chunk.get("match_type") == "exact" else "semantic",
                score=round(float(chunk.get("combined_score", chunk.get("score", 0.0))), 4),
            )
        )

    return citations

from typing import Any, Dict, List


def chunk_document(
    text: str,
    metadata: Dict[str, Any],
    chunk_size: int = 350,
    overlap: int = 60,
) -> List[Dict[str, Any]]:
    cleaned = (text or "").strip()
    if not cleaned:
        return []

    if len(cleaned) <= chunk_size:
        return [
            {
                "certificate_id": metadata.get("certificate_id", ""),
                "chunk_index": 0,
                "chunk_text": cleaned,
                "page_number": 1,
                "metadata": metadata,
            }
        ]

    chunks: List[Dict[str, Any]] = []
    start = 0
    idx = 0
    step = max(1, chunk_size - overlap)

    while start < len(cleaned):
        end = min(len(cleaned), start + chunk_size)
        if end < len(cleaned):
            split_pos = cleaned.rfind(" ", start + step // 2, end)
            if split_pos > start:
                end = split_pos

        piece = cleaned[start:end].strip()
        if piece:
            chunks.append(
                {
                    "certificate_id": metadata.get("certificate_id", ""),
                    "chunk_index": idx,
                    "chunk_text": piece,
                    "page_number": 1,
                    "metadata": metadata,
                }
            )
            idx += 1

        if end >= len(cleaned):
            break
        start = max(start + 1, end - overlap)

    return chunks

from typing import List, Sequence


def _dedupe_preserve_order(ids: Sequence[str]) -> List[str]:
    seen = set()
    out: List[str] = []
    for cid in ids:
        if cid not in seen:
            seen.add(cid)
            out.append(cid)
    return out


def precision_at_k(retrieved_ids: Sequence[str], relevant_ids: Sequence[str], k: int) -> float:
    if k <= 0:
        return 0.0
    top_k = _dedupe_preserve_order(retrieved_ids)[:k]
    if not top_k:
        return 0.0
    rel = set(relevant_ids)
    hits = sum(1 for cid in top_k if cid in rel)
    return hits / len(top_k)


def recall_at_k(retrieved_ids: Sequence[str], relevant_ids: Sequence[str], k: int) -> float:
    rel = set(relevant_ids)
    if not rel:
        return 1.0 if not retrieved_ids else 0.0
    top_k = _dedupe_preserve_order(retrieved_ids)[:k]
    hits = sum(1 for cid in top_k if cid in rel)
    return hits / len(rel)


def reciprocal_rank(retrieved_ids: Sequence[str], relevant_ids: Sequence[str]) -> float:
    rel = set(relevant_ids)
    for idx, cid in enumerate(_dedupe_preserve_order(retrieved_ids), start=1):
        if cid in rel:
            return 1.0 / idx
    return 0.0


def mean_reciprocal_rank(all_retrieved: Sequence[Sequence[str]], all_relevant: Sequence[Sequence[str]]) -> float:
    if not all_retrieved:
        return 0.0
    scores = [reciprocal_rank(r, g) for r, g in zip(all_retrieved, all_relevant)]
    return sum(scores) / len(scores)

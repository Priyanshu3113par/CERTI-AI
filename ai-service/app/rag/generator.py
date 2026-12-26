from typing import Any, Dict, List, Optional
import httpx

from .prompt_builder import build_rag_prompt
from .citation_builder import build_citations
from ..schemas.models import CitationItem


ABSTENTION_MESSAGE = (
    "I could not find supporting certificate evidence in the dataset to answer this question."
)


def _build_extractive_answer(question: str, citations: List[CitationItem]) -> str:
    students = []
    for c in citations:
        if c.student_name not in students and c.student_name != "N/A":
            students.append(c.student_name)

    lines = [
        f"I found {len(citations)} matching certificate(s) across {max(1, len(students))} student(s) for \"{question}\":",
        "",
        "Matching evidence:",
    ]
    for c in citations:
        lines.append(
            f"- [{c.citation_id}] {c.student_name} — {c.title} ({c.organized_by}, {c.achievement}) [{c.match_type} match]"
        )
    return "\n".join(lines)


async def generate_rag_answer(
    question: str,
    retrieved_chunks: List[Dict[str, Any]],
    history: Optional[List[Dict[str, Any]]] = None,
    gemini_api_key: str = "",
    gemini_model: str = "gemini-flash-latest",
    min_relevance_score: float = 0.18,
    http_client: Optional[httpx.AsyncClient] = None,
) -> Dict[str, Any]:
    relevant = [
        c for c in retrieved_chunks
        if float(c.get("combined_score", c.get("score", 0.0))) >= min_relevance_score
        or float(c.get("keyword_score", 0.0)) >= 0.4
    ]

    if not relevant:
        return {
            "answer": ABSTENTION_MESSAGE,
            "abstained": True,
            "citations": [],
        }

    citations = build_citations(relevant)
    prompt = build_rag_prompt(question, relevant, history=history)

    if gemini_api_key:
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{gemini_model}:generateContent?key={gemini_api_key}"
        payload = {"contents": [{"parts": [{"text": prompt}]}]}
        try:
            if http_client is not None:
                resp = await http_client.post(url, json=payload, timeout=30.0)
            else:
                async with httpx.AsyncClient() as client:
                    resp = await client.post(url, json=payload, timeout=30.0)
            resp.raise_for_status()
            data = resp.json()
            answer_text = data["candidates"][0]["content"]["parts"][0]["text"].strip()
            return {
                "answer": answer_text,
                "abstained": False,
                "citations": citations,
            }
        except Exception:
            # Graceful fallback to extractive grounded summary if Gemini call fails
            pass

    return {
        "answer": _build_extractive_answer(question, citations),
        "abstained": False,
        "citations": citations,
    }

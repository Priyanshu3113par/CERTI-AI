from typing import Any, Dict, List


def build_rag_prompt(
    question: str,
    retrieved_chunks: List[Dict[str, Any]],
    history: Optional[List[Dict[str, Any]]] = None,
) -> str:
    evidence_blocks = []
    for idx, chunk in enumerate(retrieved_chunks, start=1):
        meta = chunk.get("metadata", {})
        evidence_blocks.append(
            f"[C{idx}] Certificate ID: {chunk.get('certificate_id')} | "
            f"Student: {meta.get('student_name', 'N/A')} | "
            f"Title: {meta.get('title', 'N/A')} | "
            f"Organizer: {meta.get('organized_by', 'N/A')} | "
            f"Achievement: {meta.get('achievement', 'N/A')} | "
            f"Match Type: {chunk.get('match_type', 'semantic')}\n"
            f"Passage: {chunk.get('chunk_text', '')}"
        )

    history_text = ""
    if history:
        turns = [f"{m['role'].upper()}: {m['content']}" for m in history[-4:]]
        history_text = "Recent Conversation:\n" + "\n".join(turns) + "\n\n"

    evidence_text = "\n\n".join(evidence_blocks) if evidence_blocks else "No retrieved evidence."

    return f"""You are CertiAI Assistant, a strict evidence-grounded academic credential assistant.

Rules:
1. Answer ONLY using facts explicitly present in the retrieved certificate evidence below.
2. Cite supporting certificates inline using [C1], [C2], etc.
3. Explicitly distinguish between an exact factual match and a semantic match when relevant.
4. NEVER claim a student holds a skill, award, or certification unless the retrieved evidence directly supports it.
5. If the evidence does not answer the question, explicitly state that no supporting certificate evidence was found.

{history_text}Question: {question}

Retrieved Evidence:
{evidence_text}

Provide a clear, concise, grounded answer with citations:"""

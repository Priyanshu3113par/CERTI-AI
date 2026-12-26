from typing import Any, Dict, List, Optional
import httpx
from .skill_normalizer import normalize_skills


async def summarize_portfolio(
    records: List[Dict[str, Any]],
    student_name: Optional[str] = None,
    certificate_id: Optional[str] = None,
    gemini_api_key: str = "",
    gemini_model: str = "gemini-flash-latest",
    http_client: Optional[httpx.AsyncClient] = None,
) -> Dict[str, Any]:
    filtered = list(records)
    if certificate_id:
        filtered = [r for r in filtered if str(r.get("id", r.get("certificate_id", ""))) == str(certificate_id)]
    if student_name:
        target = student_name.strip().lower()
        filtered = [
            r for r in filtered
            if target in str(r.get("Name_of_Student", r.get("student_name", ""))).lower()
        ]

    if not filtered:
        return {
            "summary": "No matching certificates found to summarize.",
            "record_count": 0,
            "skills": [],
        }

    text_blob = " ".join(
        f"{r.get('Activity_Event', '')} {r.get('Details', '')} {r.get('Domain', '')}"
        for r in filtered
    )
    detected_skills = normalize_skills([], context_text=text_blob)

    bullets = [
        f"- {r.get('Name_of_Student', 'N/A')}: {r.get('Details') if r.get('Details') not in (None, 'N/A') else r.get('Activity_Event', 'Event')} "
        f"(Organized by {r.get('Organized_by', 'N/A')}, Level: {r.get('Level', 'N/A')}, Achievement: {r.get('Achievement', 'N/A')})"
        for r in filtered[:15]
    ]

    if gemini_api_key:
        prompt = (
            "Summarize the following verified student certificate records concisely in 2-4 sentences, "
            "highlighting domains, achievements, and skill areas without inventing facts:\n\n"
            + "\n".join(bullets)
        )
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{gemini_model}:generateContent?key={gemini_api_key}"
        try:
            if http_client is not None:
                resp = await http_client.post(url, json={"contents": [{"parts": [{"text": prompt}]}]}, timeout=25.0)
            else:
                async with httpx.AsyncClient() as client:
                    resp = await client.post(url, json={"contents": [{"parts": [{"text": prompt}]}]}, timeout=25.0)
            resp.raise_for_status()
            summary_text = resp.json()["candidates"][0]["content"]["parts"][0]["text"].strip()
            return {
                "summary": summary_text,
                "record_count": len(filtered),
                "skills": detected_skills,
            }
        except Exception:
            pass

    domains = sorted({str(r.get("Domain", "N/A")) for r in filtered if r.get("Domain") not in (None, "N/A")})
    skill_names = ", ".join(s["canonical_name"] for s in detected_skills) or "General"
    subject = student_name or "the dataset"
    fallback_summary = (
        f"Portfolio summary for {subject}: {len(filtered)} verified certificate record(s) across "
        f"domain(s): {', '.join(domains) if domains else 'General'}. "
        f"Identified canonical skills: {skill_names}."
    )
    return {
        "summary": fallback_summary,
        "record_count": len(filtered),
        "skills": detected_skills,
    }

import re
from typing import Any, Dict


def clean_ocr_text(text: str) -> str:
    if not text:
        return ""
    cleaned = re.sub(r"[ \t]+", " ", text)
    cleaned = re.sub(r"\r\n?", "\n", cleaned)
    cleaned = re.sub(r"\n{3,}", "\n\n", cleaned)
    return cleaned.strip()


def load_certificate_document(certificate_id: str, ocr_text: str, metadata: Dict[str, Any]) -> Dict[str, Any]:
    student = metadata.get("Name_of_Student") or metadata.get("student_name") or "N/A"
    event = metadata.get("Activity_Event") or metadata.get("activity_event") or "N/A"
    details = metadata.get("Details") or metadata.get("details") or "N/A"
    organizer = metadata.get("Organized_by") or metadata.get("organized_by") or "N/A"
    domain = metadata.get("Domain") or metadata.get("domain") or "N/A"
    level = metadata.get("Level") or metadata.get("level") or "N/A"
    achievement = metadata.get("Achievement") or metadata.get("achievement") or "N/A"
    from_date = metadata.get("From_Date") or metadata.get("from_date") or "N/A"
    to_date = metadata.get("To_Date") or metadata.get("to_date") or "N/A"
    venue = metadata.get("Venue") or metadata.get("venue") or "N/A"

    header = (
        f"Student: {student} | Event: {event} | Title/Details: {details} | "
        f"Organized by: {organizer} | Domain: {domain} | Level: {level} | "
        f"Achievement: {achievement} | Dates: {from_date} to {to_date} | Venue: {venue}"
    )

    body = clean_ocr_text(ocr_text)
    full_text = f"{header}\n\n{body}".strip() if body else header

    normalized_meta = {
        "certificate_id": str(certificate_id),
        "student_name": str(student),
        "title": str(details if details != "N/A" else event),
        "activity_event": str(event),
        "organized_by": str(organizer),
        "domain": str(domain),
        "level": str(level),
        "achievement": str(achievement),
        "from_date": str(from_date),
        "to_date": str(to_date),
        "venue": str(venue),
        "status": str(metadata.get("status", "pending_review")),
    }

    return {
        "certificate_id": str(certificate_id),
        "text": full_text,
        "metadata": normalized_meta,
    }

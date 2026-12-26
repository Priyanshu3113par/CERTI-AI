from typing import Any, Dict, List


ALLOWED_TOOLS = {
    "get_analytics_metrics",
    "prepare_excel_export",
    "search_certificates",
}


def detect_tool_intent(question: str) -> str | None:
    q = (question or "").lower()
    if any(k in q for k in ("excel", "export", "spreadsheet", "download report", "generate a report", "generate an excel")):
        return "prepare_excel_export"
    if any(k in q for k in ("how many", "count", "total certificates", "total students", "analytics", "breakdown", "statistics")):
        return "get_analytics_metrics"
    return None


def execute_controlled_tool(tool_name: str, question: str, records: List[Dict[str, Any]]) -> Dict[str, Any]:
    if tool_name not in ALLOWED_TOOLS:
        raise ValueError(f"Tool '{tool_name}' is not in the approved allowlist.")

    if tool_name == "get_analytics_metrics":
        students = {
            str(r.get("Name_of_Student", "")).strip()
            for r in records
            if r.get("Name_of_Student") and str(r.get("Name_of_Student")).lower() != "n/a"
        }
        domain_counts: Dict[str, int] = {}
        for r in records:
            dom = str(r.get("Domain") or "N/A")
            domain_counts[dom] = domain_counts.get(dom, 0) + 1

        top_domains = ", ".join(f"{k} ({v})" for k, v in sorted(domain_counts.items(), key=lambda x: -x[1])[:5])
        return {
            "tool": tool_name,
            "data": {
                "total_certificates": len(records),
                "total_students": len(students),
                "domain_counts": domain_counts,
            },
            "answer": (
                f"Analytics Summary: There are {len(records)} certificate(s) across {len(students)} student(s). "
                f"Domain breakdown: {top_domains or 'None'}."
            ),
        }

    if tool_name == "prepare_excel_export":
        q_lower = question.lower()
        keyword = ""
        for candidate in ("ai", "machine learning", "python", "data science", "cloud", "hackathon", "internship"):
            if candidate in q_lower:
                keyword = candidate
                break

        matched = [
            r for r in records
            if not keyword
            or keyword in f"{r.get('Activity_Event', '')} {r.get('Details', '')} {r.get('Domain', '')}".lower()
        ]
        export_url = f"/api/export/excel?keyword={keyword}" if keyword else "/api/export/excel"
        return {
            "tool": tool_name,
            "data": {
                "matched_count": len(matched),
                "keyword": keyword or "all",
                "export_url": export_url,
            },
            "answer": (
                f"Prepared a filtered Excel export covering {len(matched)} matching certificate(s) "
                f"(filter: '{keyword or 'all'}'). Download URL: {export_url}"
            ),
        }

    return {"tool": tool_name, "data": {}, "answer": ""}

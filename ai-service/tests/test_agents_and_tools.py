import asyncio
import pytest
from app.agents.skill_normalizer import normalize_skills
from app.agents.summarizer import summarize_portfolio
from app.agents.tool_runner import detect_tool_intent, execute_controlled_tool


def test_skill_normalization_and_summarizer():
    normalized = normalize_skills(["ML", "python 3", "Docker", "N/A"])
    names = [s["canonical_name"] for s in normalized]
    assert "Machine Learning" in names
    assert "Python" in names
    assert "DevOps & Containers" in names

    records = [
        {
            "id": "1",
            "Name_of_Student": "Aarav Sharma",
            "Activity_Event": "Course/Certification",
            "Details": "Python for Data Science",
            "Organized_by": "Coursera",
            "Level": "International",
            "Achievement": "Completion",
            "Domain": "IT & Software",
        }
    ]
    summary = asyncio.run(summarize_portfolio(records, student_name="Aarav Sharma"))
    assert summary["record_count"] == 1
    assert "Aarav Sharma" in summary["summary"]


def test_controlled_tool_calling_and_allowlist():
    records = [
        {"Name_of_Student": "A", "Activity_Event": "Hackathon", "Details": "AI Challenge", "Domain": "IT & Software"},
        {"Name_of_Student": "B", "Activity_Event": "Workshop", "Details": "Business Ethics", "Domain": "Business"},
    ]

    assert detect_tool_intent("Generate an Excel report of all students with AI certificates") == "prepare_excel_export"
    export_res = execute_controlled_tool("prepare_excel_export", "export AI certificates", records)
    assert export_res["data"]["matched_count"] == 1
    assert "/api/export/excel" in export_res["data"]["export_url"]

    assert detect_tool_intent("How many total certificates are there?") == "get_analytics_metrics"
    analytics_res = execute_controlled_tool("get_analytics_metrics", "how many certificates", records)
    assert analytics_res["data"]["total_certificates"] == 2

    with pytest.raises(ValueError):
        execute_controlled_tool("run_raw_sql", "DROP TABLE students", records)

import asyncio
import json
from pathlib import Path
import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from app.database import CertificateStore
from app.embeddings.embedding_service import EmbeddingService
from app.evaluation.rag_evaluation import run_evaluation_suite


def test_fastapi_endpoints_and_evaluation_suite(tmp_path):
    app = create_app(
        store_override=CertificateStore(database_url=""),
        embedder_override=EmbeddingService(backend="hash-384"),
    )
    client = TestClient(app)

    health = client.get("/health")
    assert health.status_code == 200
    assert health.json()["status"] == "ok"
    assert health.json()["embedding_dim"] == 384

    ingest = client.post(
        "/ingest/certificate",
        json={
            "certificate_id": "c-100",
            "ocr_text": "Awarded to Sneha Rao for Machine Learning Workshop at IIT Madras.",
            "metadata": {
                "Name_of_Student": "Sneha Rao",
                "Activity_Event": "Workshop",
                "Details": "Machine Learning",
                "Organized_by": "IIT Madras",
                "Domain": "IT & Software",
                "Achievement": "Completion",
            },
        },
    )
    assert ingest.status_code == 200
    assert ingest.json()["chunks_indexed"] >= 1

    rag = client.post("/rag/query", json={"question": "Who attended Machine Learning Workshop at IIT Madras?"})
    assert rag.status_code == 200
    body = rag.json()
    assert body["abstained"] is False
    assert "Sneha Rao" in body["answer"]
    assert len(body["citations"]) >= 1
    assert body["conversation_id"]

    dataset_path = str(Path(__file__).resolve().parent.parent / "eval_data" / "certiai_eval_dataset.json")
    eval_res = client.post("/evaluate/run", json={"dataset_path": dataset_path, "experiment_name": "pytest-run"})
    assert eval_res.status_code == 200
    data = eval_res.json()

    assert data["dataset_summary"]["certificates"] >= 60
    assert data["dataset_summary"]["rag_cases"] >= 60
    assert "retrieval_comparison" in data
    assert set(data["retrieval_comparison"].keys()) == {"keyword_only", "vector_only", "hybrid_rrf"}
    assert "extraction_comparison" in data
    assert "engineering_metrics" in data
    assert "p95_latency_ms" in data["metrics"]
    assert data["metrics"]["abstention_accuracy"] >= 0.85

    # Verify missing predicted_fields is rejected rather than falling back to ground truth
    bad_dataset = tmp_path / "bad_eval.json"
    bad_dataset.write_text(
        json.dumps({"certificates": [{"id": "c1", "ocr_text": "test", "metadata": {"Domain": "IT"}}], "rag_cases": []}),
        encoding="utf-8",
    )
    with pytest.raises(ValueError, match="predicted_fields"):
        asyncio.run(run_evaluation_suite(str(bad_dataset)))

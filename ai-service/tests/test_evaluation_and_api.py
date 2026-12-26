from pathlib import Path
from fastapi.testclient import TestClient
from app.main import create_app
from app.database import CertificateStore
from app.embeddings.embedding_service import EmbeddingService


def test_fastapi_endpoints_and_evaluation_suite():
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
    metrics = eval_res.json()["metrics"]
    assert metrics["retrieval_recall_at_3"] >= 0.75
    assert metrics["abstention_accuracy"] == 1.0
    assert metrics["citation_correctness"] >= 0.75

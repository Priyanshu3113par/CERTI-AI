import json
import time
from pathlib import Path
from typing import Any, Dict, List

from ..database import CertificateStore
from ..embeddings.embedding_service import EmbeddingService
from ..ingestion.document_loader import load_certificate_document
from ..ingestion.chunking import chunk_document
from ..retrieval.hybrid_search import run_hybrid_search
from ..rag.generator import generate_rag_answer
from .retrieval_metrics import precision_at_k, recall_at_k, reciprocal_rank


def _levenshtein(seq1: List[str] | str, seq2: List[str] | str) -> int:
    n, m = len(seq1), len(seq2)
    dp = list(range(m + 1))
    for i in range(1, n + 1):
        prev = dp[0]
        dp[0] = i
        for j in range(1, m + 1):
            temp = dp[j]
            cost = 0 if seq1[i - 1] == seq2[j - 1] else 1
            dp[j] = min(dp[j] + 1, dp[j - 1] + 1, prev + cost)
            prev = temp
    return dp[m]


def character_error_rate(reference: str, hypothesis: str) -> float:
    ref = reference or ""
    hyp = hypothesis or ""
    if not ref:
        return 0.0 if not hyp else 1.0
    return round(_levenshtein(ref, hyp) / len(ref), 4)


def word_error_rate(reference: str, hypothesis: str) -> float:
    ref_words = (reference or "").split()
    hyp_words = (hypothesis or "").split()
    if not ref_words:
        return 0.0 if not hyp_words else 1.0
    return round(_levenshtein(ref_words, hyp_words) / len(ref_words), 4)


def compute_extraction_field_metrics(
    predictions: List[Dict[str, str]],
    references: List[Dict[str, str]],
    fields: List[str],
) -> Dict[str, float]:
    tp = fp = fn = 0
    for pred, ref in zip(predictions, references):
        for field in fields:
            p_val = str(pred.get(field, "N/A")).strip().lower()
            r_val = str(ref.get(field, "N/A")).strip().lower()
            if r_val == "n/a" and p_val == "n/a":
                continue
            if p_val == r_val and r_val != "n/a":
                tp += 1
            else:
                if p_val != "n/a":
                    fp += 1
                if r_val != "n/a":
                    fn += 1

    precision = tp / (tp + fp) if (tp + fp) > 0 else 0.0
    recall = tp / (tp + fn) if (tp + fn) > 0 else 0.0
    f1 = (2 * precision * recall / (precision + recall)) if (precision + recall) > 0 else 0.0
    return {
        "precision": round(precision, 4),
        "recall": round(recall, 4),
        "f1": round(f1, 4),
    }


def compute_classification_macro_f1(y_true: List[str], y_pred: List[str]) -> Dict[str, float]:
    if not y_true:
        return {"accuracy": 0.0, "macro_f1": 0.0}
    correct = sum(1 for t, p in zip(y_true, y_pred) if t == p)
    accuracy = correct / len(y_true)

    labels = sorted(set(y_true) | set(y_pred))
    f1s = []
    for label in labels:
        tp = sum(1 for t, p in zip(y_true, y_pred) if t == label and p == label)
        fp = sum(1 for t, p in zip(y_true, y_pred) if t != label and p == label)
        fn = sum(1 for t, p in zip(y_true, y_pred) if t == label and p != label)
        prec = tp / (tp + fp) if (tp + fp) > 0 else 0.0
        rec = tp / (tp + fn) if (tp + fn) > 0 else 0.0
        f1 = (2 * prec * rec / (prec + rec)) if (prec + rec) > 0 else 0.0
        f1s.append(f1)

    return {
        "accuracy": round(accuracy, 4),
        "macro_f1": round(sum(f1s) / len(f1s), 4),
    }


async def run_evaluation_suite(dataset_path: str, experiment_name: str = "baseline-hybrid-rag") -> Dict[str, Any]:
    raw = json.loads(Path(dataset_path).read_text(encoding="utf-8"))
    certificates = raw.get("certificates", [])
    rag_cases = raw.get("rag_cases", [])
    ocr_cases = raw.get("ocr_cases", [])

    embedder = EmbeddingService(backend="hash-384")
    store = CertificateStore(database_url="")

    for cert in certificates:
        doc = load_certificate_document(cert["id"], cert["ocr_text"], cert["metadata"])
        chunks = chunk_document(doc["text"], doc["metadata"])
        vecs = embedder.embed_texts([c["chunk_text"] for c in chunks])
        store.upsert_chunks(cert["id"], chunks, vecs)

    ocr_cer_list = [character_error_rate(c["reference"], c["hypothesis"]) for c in ocr_cases]
    ocr_wer_list = [word_error_rate(c["reference"], c["hypothesis"]) for c in ocr_cases]

    precisions, recalls, mrrs = [], [], []
    citation_correct_hits = 0
    answerable_total = 0
    abstention_correct = 0
    unanswerable_total = 0
    latencies_ms = []

    for case in rag_cases:
        t0 = time.perf_counter()
        hits = run_hybrid_search(case["question"], store, embedder, filters=case.get("filters"), top_k=3)
        rag_out = await generate_rag_answer(
            case["question"],
            hits,
            gemini_api_key="",
            min_relevance_score=0.22,
        )
        latencies_ms.append((time.perf_counter() - t0) * 1000.0)

        expected_ids = case.get("expected_cert_ids", [])
        retrieved_ids = [h["certificate_id"] for h in hits]

        if case.get("unanswerable", False):
            unanswerable_total += 1
            if rag_out["abstained"]:
                abstention_correct += 1
        else:
            answerable_total += 1
            precisions.append(precision_at_k(retrieved_ids, expected_ids, 3))
            recalls.append(recall_at_k(retrieved_ids, expected_ids, 3))
            mrrs.append(reciprocal_rank(retrieved_ids, expected_ids))

            cited_ids = {c.certificate_id for c in rag_out["citations"]}
            if any(cid in cited_ids for cid in expected_ids):
                citation_correct_hits += 1

    ext_metrics = compute_extraction_field_metrics(
        [c.get("predicted_fields", c["metadata"]) for c in certificates],
        [c["metadata"] for c in certificates],
        ["Name_of_Student", "Activity_Event", "Organized_by", "Achievement", "Domain"],
    )

    cls_metrics = compute_classification_macro_f1(
        [c["metadata"].get("Domain", "N/A") for c in certificates],
        [c.get("predicted_fields", c["metadata"]).get("Domain", "N/A") for c in certificates],
    )

    return {
        "experiment_name": experiment_name,
        "dataset_summary": {
            "certificates": len(certificates),
            "rag_cases": len(rag_cases),
            "ocr_cases": len(ocr_cases),
        },
        "metrics": {
            "ocr_avg_cer": round(sum(ocr_cer_list) / len(ocr_cer_list), 4) if ocr_cer_list else 0.0,
            "ocr_avg_wer": round(sum(ocr_wer_list) / len(ocr_wer_list), 4) if ocr_wer_list else 0.0,
            "extraction_precision": ext_metrics["precision"],
            "extraction_recall": ext_metrics["recall"],
            "extraction_f1": ext_metrics["f1"],
            "classification_accuracy": cls_metrics["accuracy"],
            "classification_macro_f1": cls_metrics["macro_f1"],
            "retrieval_precision_at_3": round(sum(precisions) / len(precisions), 4) if precisions else 0.0,
            "retrieval_recall_at_3": round(sum(recalls) / len(recalls), 4) if recalls else 0.0,
            "retrieval_mrr": round(sum(mrrs) / len(mrrs), 4) if mrrs else 0.0,
            "citation_correctness": round(citation_correct_hits / answerable_total, 4) if answerable_total else 0.0,
            "abstention_accuracy": round(abstention_correct / unanswerable_total, 4) if unanswerable_total else 0.0,
            "avg_latency_ms": round(sum(latencies_ms) / len(latencies_ms), 2) if latencies_ms else 0.0,
        },
    }

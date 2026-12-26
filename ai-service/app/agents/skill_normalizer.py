from typing import Dict, List, Optional


CANONICAL_TAXONOMY: Dict[str, Dict[str, object]] = {
    "Python": {
        "category": "Programming & Software",
        "aliases": ["python", "python 3", "py", "python programming", "python for data science"],
    },
    "Machine Learning": {
        "category": "Artificial Intelligence",
        "aliases": ["ml", "machine learning", "applied machine learning", "machine learning fundamentals", "scikit-learn", "sklearn"],
    },
    "Deep Learning": {
        "category": "Artificial Intelligence",
        "aliases": ["dl", "deep learning", "neural networks", "pytorch", "tensorflow", "cnn", "transformers"],
    },
    "Generative AI & LLMs": {
        "category": "Artificial Intelligence",
        "aliases": ["genai", "generative ai", "llm", "large language models", "rag", "prompt engineering", "langchain"],
    },
    "Data Science & Analytics": {
        "category": "Data & Analytics",
        "aliases": ["data science", "data analytics", "pandas", "numpy", "power bi", "tableau", "statistics"],
    },
    "Cloud Computing": {
        "category": "Cloud & Infrastructure",
        "aliases": ["aws", "amazon web services", "azure", "gcp", "google cloud", "cloud computing"],
    },
    "Web Development": {
        "category": "Programming & Software",
        "aliases": ["html", "css", "javascript", "js", "react", "node.js", "nodejs", "express", "full stack", "web development"],
    },
    "Database Systems": {
        "category": "Data & Infrastructure",
        "aliases": ["sql", "postgresql", "postgres", "pgvector", "mysql", "mongodb", "database"],
    },
    "Cybersecurity": {
        "category": "Security",
        "aliases": ["cybersecurity", "cyber security", "network security", "ethical hacking", "cisco security", "infosec"],
    },
    "DevOps & Containers": {
        "category": "Cloud & Infrastructure",
        "aliases": ["docker", "kubernetes", "ci/cd", "github actions", "devops", "linux"],
    },
}


def normalize_skills(skills: List[str], context_text: Optional[str] = None) -> List[Dict[str, str]]:
    results: List[Dict[str, str]] = []
    seen = set()

    candidates = list(skills)
    if context_text:
        lower_ctx = context_text.lower()
        for canonical, spec in CANONICAL_TAXONOMY.items():
            for alias in spec["aliases"]:  # type: ignore[index]
                if alias in lower_ctx and canonical not in seen:
                    seen.add(canonical)
                    results.append(
                        {
                            "raw": alias,
                            "canonical_name": canonical,
                            "category": str(spec["category"]),
                            "matched_via": "context_taxonomy",
                        }
                    )
                    break

    for raw in candidates:
        cleaned = (raw or "").strip()
        if not cleaned or cleaned.lower() == "n/a":
            continue
        lower = cleaned.lower()
        matched_canonical = None
        matched_category = "General"

        for canonical, spec in CANONICAL_TAXONOMY.items():
            aliases = spec["aliases"]  # type: ignore[index]
            if lower == canonical.lower() or any(alias == lower or alias in lower for alias in aliases):
                matched_canonical = canonical
                matched_category = str(spec["category"])
                break

        canonical_out = matched_canonical or cleaned.title()
        if canonical_out not in seen:
            seen.add(canonical_out)
            results.append(
                {
                    "raw": cleaned,
                    "canonical_name": canonical_out,
                    "category": matched_category,
                    "matched_via": "canonical_taxonomy" if matched_canonical else "normalized_passthrough",
                }
            )

    return results

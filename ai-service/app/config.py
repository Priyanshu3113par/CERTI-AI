import os
from dataclasses import dataclass


@dataclass(frozen=True)
class Settings:
    database_url: str = os.getenv("DATABASE_URL", "").strip()
    gemini_api_key: str = os.getenv("GEMINI_API_KEY", "").strip()
    gemini_model: str = os.getenv("GEMINI_MODEL", "gemini-flash-latest").strip()
    embedding_model: str = os.getenv("EMBEDDING_MODEL", "sentence-transformers/all-MiniLM-L6-v2").strip()
    embedding_backend: str = os.getenv("EMBEDDING_BACKEND", "auto").strip()
    embedding_dim: int = int(os.getenv("EMBEDDING_DIM", "384"))
    min_relevance_score: float = float(os.getenv("MIN_RELEVANCE_SCORE", "0.18"))


def get_settings() -> Settings:
    return Settings(
        database_url=os.getenv("DATABASE_URL", "").strip(),
        gemini_api_key=os.getenv("GEMINI_API_KEY", "").strip(),
        gemini_model=os.getenv("GEMINI_MODEL", "gemini-flash-latest").strip(),
        embedding_model=os.getenv("EMBEDDING_MODEL", "sentence-transformers/all-MiniLM-L6-v2").strip(),
        embedding_backend=os.getenv("EMBEDDING_BACKEND", "auto").strip(),
        embedding_dim=int(os.getenv("EMBEDDING_DIM", "384")),
        min_relevance_score=float(os.getenv("MIN_RELEVANCE_SCORE", "0.18")),
    )

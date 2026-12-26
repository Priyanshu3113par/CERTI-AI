import hashlib
import math
import re
from typing import List, Optional

try:
    from sentence_transformers import SentenceTransformer  # type: ignore
except ImportError:
    SentenceTransformer = None  # type: ignore


class EmbeddingService:
    """
    Produces 384-dimensional L2-normalized vectors.
    Uses sentence-transformers/all-MiniLM-L6-v2 when installed and enabled,
    with a deterministic 384-dim hashed n-gram embedder fallback for offline/CI runs.
    """

    def __init__(self, model_name: str = "sentence-transformers/all-MiniLM-L6-v2", backend: str = "auto", dim: int = 384):
        self.model_name = model_name
        self.dim = dim
        self._st_model: Optional[object] = None
        self.active_backend = "hash-384"

        if backend in ("auto", "sentence-transformers") and SentenceTransformer is not None:
            try:
                self._st_model = SentenceTransformer(model_name)
                self.active_backend = "sentence-transformers"
            except Exception:
                self._st_model = None
                self.active_backend = "hash-384"

    def embed_texts(self, texts: List[str]) -> List[List[float]]:
        if not texts:
            return []
        if self._st_model is not None:
            vectors = self._st_model.encode(texts, normalize_embeddings=True)
            return [vec.tolist() for vec in vectors]
        return [self._hash_embed(text) for text in texts]

    def embed_query(self, query: str) -> List[float]:
        return self.embed_texts([query])[0]

    def _hash_embed(self, text: str) -> List[float]:
        vec = [0.0] * self.dim
        normalized = (text or "").lower()
        words = re.findall(r"[a-z0-9]+", normalized)

        features: List[tuple[str, float]] = []
        for w in words:
            features.append((f"w:{w}", 2.0))
            if len(w) >= 4:
                for i in range(len(w) - 2):
                    features.append((f"g:{w[i:i+3]}", 0.5))

        for i in range(len(words) - 1):
            features.append((f"b:{words[i]}_{words[i+1]}", 1.5))

        for feat, weight in features:
            digest = hashlib.sha256(feat.encode("utf-8")).digest()
            idx = int.from_bytes(digest[:4], "little") % self.dim
            sign = 1.0 if (digest[4] & 1) == 0 else -1.0
            vec[idx] += sign * weight

        norm = math.sqrt(sum(v * v for v in vec))
        if norm > 0:
            vec = [v / norm for v in vec]
        return vec


def cosine_similarity(a: List[float], b: List[float]) -> float:
    if not a or not b or len(a) != len(b):
        return 0.0
    return float(sum(x * y for x, y in zip(a, b)))

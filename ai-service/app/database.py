import json
import re
import uuid
from typing import Any, Dict, List, Optional

from .embeddings.embedding_service import cosine_similarity

try:
    import psycopg  # type: ignore
    from psycopg.rows import dict_row  # type: ignore
except ImportError:
    psycopg = None  # type: ignore
    dict_row = None  # type: ignore


def _matches_filters(meta: Dict[str, Any], filters: Dict[str, Any]) -> bool:
    if not filters:
        return True
    mapping = {
        "student_name": "student_name",
        "domain": "domain",
        "level": "level",
        "organized_by": "organized_by",
        "achievement": "achievement",
        "status": "status",
    }
    for f_key, m_key in mapping.items():
        val = filters.get(f_key)
        if val:
            target = str(meta.get(m_key, "")).lower()
            if str(val).lower() not in target:
                return False
    return True


def _format_pgvector(vec: List[float]) -> str:
    return "[" + ",".join(f"{x:.6f}" for x in vec) + "]"


class CertificateStore:
    """
    Unified store for document chunks, embeddings, conversation memory, and eval runs.
    Uses PostgreSQL + pgvector when DATABASE_URL is configured and psycopg is available;
    falls back cleanly to an in-memory store for Excel/local mode and automated tests.
    """

    def __init__(self, database_url: str = ""):
        self.database_url = database_url.strip()
        self._chunks: List[Dict[str, Any]] = []
        self._conversations: Dict[str, List[Dict[str, Any]]] = {}
        self._eval_runs: List[Dict[str, Any]] = []

    @property
    def mode(self) -> str:
        if self.database_url and psycopg is not None:
            return "postgres-pgvector"
        return "in-memory"

    def upsert_chunks(self, certificate_id: str, chunks: List[Dict[str, Any]], embeddings: List[List[float]]) -> int:
        if self.mode == "postgres-pgvector":
            with psycopg.connect(self.database_url) as conn:
                with conn.cursor() as cur:
                    cur.execute("DELETE FROM document_chunks WHERE certificate_id = %s", (certificate_id,))
                    for chunk, emb in zip(chunks, embeddings):
                        cur.execute(
                            """
                            INSERT INTO document_chunks
                                (certificate_id, chunk_index, chunk_text, page_number, metadata, embedding)
                            VALUES (%s, %s, %s, %s, %s::jsonb, %s::vector)
                            """,
                            (
                                certificate_id,
                                chunk["chunk_index"],
                                chunk["chunk_text"],
                                chunk.get("page_number", 1),
                                json.dumps(chunk.get("metadata", {})),
                                _format_pgvector(emb),
                            ),
                        )
                conn.commit()
            return len(chunks)

        self._chunks = [c for c in self._chunks if c["certificate_id"] != str(certificate_id)]
        for chunk, emb in zip(chunks, embeddings):
            self._chunks.append({**chunk, "embedding": emb})
        return len(chunks)

    def vector_search(
        self,
        query_embedding: List[float],
        filters: Optional[Dict[str, Any]] = None,
        top_k: int = 5,
    ) -> List[Dict[str, Any]]:
        filters = filters or {}
        if self.mode == "postgres-pgvector":
            clauses = []
            params: List[Any] = [_format_pgvector(query_embedding)]
            filter_cols = {
                "student_name": "metadata->>'student_name'",
                "domain": "metadata->>'domain'",
                "level": "metadata->>'level'",
                "organized_by": "metadata->>'organized_by'",
                "achievement": "metadata->>'achievement'",
                "status": "metadata->>'status'",
            }
            for key, expr in filter_cols.items():
                if filters.get(key):
                    params.append(f"%{filters[key]}%")
                    clauses.append(f"LOWER({expr}) LIKE LOWER(${len(params)})")

            # Use psycopg %s placeholders cleanly
            where_sql = ""
            if clauses:
                where_sql = "WHERE " + " AND ".join(re.sub(r"\$\d+", "%s", c) for c in clauses)

            sql = f"""
                SELECT certificate_id::text, chunk_index, chunk_text, metadata,
                       1 - (embedding <=> %s::vector) AS score
                FROM document_chunks
                {where_sql}
                ORDER BY embedding <=> %s::vector
                LIMIT %s
            """
            pg_params = [params[0], *params[1:], params[0], top_k]
            with psycopg.connect(self.database_url, row_factory=dict_row) as conn:
                with conn.cursor() as cur:
                    cur.execute(sql, pg_params)
                    return [dict(r) for r in cur.fetchall()]

        scored = []
        for chunk in self._chunks:
            if not _matches_filters(chunk.get("metadata", {}), filters):
                continue
            sim = cosine_similarity(query_embedding, chunk.get("embedding", []))
            scored.append(
                {
                    "certificate_id": chunk["certificate_id"],
                    "chunk_index": chunk["chunk_index"],
                    "chunk_text": chunk["chunk_text"],
                    "metadata": chunk.get("metadata", {}),
                    "score": float(sim),
                }
            )
        scored.sort(key=lambda x: x["score"], reverse=True)
        return scored[:top_k]

    def keyword_search(
        self,
        query: str,
        filters: Optional[Dict[str, Any]] = None,
        top_k: int = 5,
    ) -> List[Dict[str, Any]]:
        filters = filters or {}
        if self.mode == "postgres-pgvector":
            clauses = ["tsv @@ plainto_tsquery('english', %s)"]
            params: List[Any] = [query, query]
            filter_cols = {
                "student_name": "metadata->>'student_name'",
                "domain": "metadata->>'domain'",
                "level": "metadata->>'level'",
                "organized_by": "metadata->>'organized_by'",
                "achievement": "metadata->>'achievement'",
                "status": "metadata->>'status'",
            }
            for key, expr in filter_cols.items():
                if filters.get(key):
                    params.append(f"%{filters[key]}%")
                    clauses.append(f"LOWER({expr}) LIKE LOWER(%s)")

            sql = f"""
                SELECT certificate_id::text, chunk_index, chunk_text, metadata,
                       ts_rank(tsv, plainto_tsquery('english', %s)) AS score
                FROM document_chunks
                WHERE {' AND '.join(clauses)}
                ORDER BY score DESC
                LIMIT %s
            """
            with psycopg.connect(self.database_url, row_factory=dict_row) as conn:
                with conn.cursor() as cur:
                    cur.execute(sql, [*params, top_k])
                    return [dict(r) for r in cur.fetchall()]

        stop_words = {
            "the", "and", "for", "with", "who", "what", "which", "have", "has",
            "find", "all", "are", "from", "related", "about", "students", "student",
            "certificate", "certificates", "completed", "in", "on", "at", "to", "of", "a", "an",
        }
        tokens = [t for t in re.findall(r"[a-z0-9]+", (query or "").lower()) if len(t) >= 2 and t not in stop_words]
        if not tokens:
            tokens = re.findall(r"[a-z0-9]+", (query or "").lower())

        scored = []
        for chunk in self._chunks:
            if not _matches_filters(chunk.get("metadata", {}), filters):
                continue
            chunk_words = set(re.findall(r"[a-z0-9]+", chunk["chunk_text"].lower()))
            hits = sum(1 for tok in tokens if tok in chunk_words)
            if hits > 0:
                score = hits / max(1, len(tokens))
                scored.append(
                    {
                        "certificate_id": chunk["certificate_id"],
                        "chunk_index": chunk["chunk_index"],
                        "chunk_text": chunk["chunk_text"],
                        "metadata": chunk.get("metadata", {}),
                        "score": float(score),
                        "keyword_hits": hits,
                    }
                )
        scored.sort(key=lambda x: x["score"], reverse=True)
        return scored[:top_k]

    def save_message(
        self,
        conversation_id: Optional[str],
        role: str,
        content: str,
        citations: Optional[List[Dict[str, Any]]] = None,
        tool_calls: Optional[List[Dict[str, Any]]] = None,
    ) -> str:
        conv_id = conversation_id or str(uuid.uuid4())
        citations = citations or []
        tool_calls = tool_calls or []

        if self.mode == "postgres-pgvector":
            with psycopg.connect(self.database_url) as conn:
                with conn.cursor() as cur:
                    cur.execute(
                        "INSERT INTO conversations (id, title) VALUES (%s, %s) ON CONFLICT (id) DO NOTHING",
                        (conv_id, content[:80] if role == "user" else "CertiAI Chat"),
                    )
                    cur.execute(
                        """
                        INSERT INTO messages (conversation_id, role, content, citations, tool_calls)
                        VALUES (%s, %s, %s, %s::jsonb, %s::jsonb)
                        """,
                        (conv_id, role, content, json.dumps(citations), json.dumps(tool_calls)),
                    )
                conn.commit()
            return conv_id

        self._conversations.setdefault(conv_id, []).append(
            {
                "role": role,
                "content": content,
                "citations": citations,
                "tool_calls": tool_calls,
            }
        )
        return conv_id

    def get_messages(self, conversation_id: Optional[str], limit: int = 8) -> List[Dict[str, Any]]:
        if not conversation_id:
            return []
        if self.mode == "postgres-pgvector":
            with psycopg.connect(self.database_url, row_factory=dict_row) as conn:
                with conn.cursor() as cur:
                    cur.execute(
                        """
                        SELECT role, content, citations, tool_calls
                        FROM messages
                        WHERE conversation_id = %s
                        ORDER BY created_at DESC
                        LIMIT %s
                        """,
                        (conversation_id, limit),
                    )
                    rows = [dict(r) for r in cur.fetchall()]
                    rows.reverse()
                    return rows

        return list(self._conversations.get(conversation_id, [])[-limit:])

    def list_all_metadata(self) -> List[Dict[str, Any]]:
        if self.mode == "postgres-pgvector":
            with psycopg.connect(self.database_url, row_factory=dict_row) as conn:
                with conn.cursor() as cur:
                    cur.execute(
                        """
                        SELECT c.id::text AS id,
                               COALESCE(s.name, 'N/A') AS "Name_of_Student",
                               c.activity_event AS "Activity_Event",
                               c.details AS "Details",
                               c.organized_by AS "Organized_by",
                               c.from_date AS "From_Date",
                               c.to_date AS "To_Date",
                               c.venue AS "Venue",
                               c.level AS "Level",
                               c.achievement AS "Achievement",
                               c.domain AS "Domain",
                               c.proficiency AS "Proficiency",
                               c.status
                        FROM certificates c
                        LEFT JOIN students s ON s.id = c.student_id
                        ORDER BY c.created_at DESC
                        """
                    )
                    return [dict(r) for r in cur.fetchall()]

        seen: Dict[str, Dict[str, Any]] = {}
        for chunk in self._chunks:
            cid = chunk["certificate_id"]
            if cid not in seen:
                seen[cid] = chunk.get("metadata", {})
        return list(seen.values())

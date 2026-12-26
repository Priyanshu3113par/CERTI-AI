from typing import Any, Dict, List, Literal, Optional
from pydantic import BaseModel, Field


class CertificateIngestRequest(BaseModel):
    certificate_id: str
    ocr_text: str = ""
    metadata: Dict[str, Any] = Field(default_factory=dict)


class SearchFilters(BaseModel):
    student_name: Optional[str] = None
    domain: Optional[str] = None
    level: Optional[str] = None
    organized_by: Optional[str] = None
    achievement: Optional[str] = None
    status: Optional[str] = None


class RagQueryRequest(BaseModel):
    question: str
    filters: SearchFilters = Field(default_factory=SearchFilters)
    top_k: int = Field(default=5, ge=1, le=20)
    conversation_id: Optional[str] = None
    records: Optional[List[Dict[str, Any]]] = None


class CitationItem(BaseModel):
    citation_id: str
    certificate_id: str
    student_name: str
    title: str
    organized_by: str
    domain: str
    achievement: str
    passage: str
    match_type: Literal["exact", "semantic"]
    score: float


class RagQueryResponse(BaseModel):
    answer: str
    abstained: bool
    citations: List[CitationItem] = Field(default_factory=list)
    conversation_id: Optional[str] = None
    retrieval_mode: str
    latency_ms: int
    tool_used: Optional[str] = None


class SummarizeRequest(BaseModel):
    student_name: Optional[str] = None
    certificate_id: Optional[str] = None
    records: Optional[List[Dict[str, Any]]] = None


class SkillNormalizeRequest(BaseModel):
    skills: List[str] = Field(default_factory=list)
    context_text: Optional[str] = None


class EvalRunRequest(BaseModel):
    dataset_path: Optional[str] = None
    experiment_name: str = "baseline-hybrid-rag"

"""FastAPI entrypoint for the SpendWise AI & Data Service.

Strict Guardrail (Phase 3):
- This service operates strictly in READ-ONLY mode against deterministic ledger endpoints.
- It never computes authoritative balances or mutates ledger tables directly.
"""

from datetime import datetime, timezone
from fastapi import FastAPI
from pydantic import BaseModel


class HealthResponse(BaseModel):
    status: str
    service: str
    version: str
    mode: str
    timestamp: str


app = FastAPI(
    title="SpendWise AI & Data Service",
    version="0.1.0",
    description="Read-only financial Q&A, categorization suggestions, anomaly detection, and document RAG.",
)


@app.get("/health", response_model=HealthResponse, tags=["health"])
async def health_check() -> HealthResponse:
    """Return service liveness and guardrail mode."""
    return HealthResponse(
        status="ok",
        service="spendwise-ai",
        version="0.1.0",
        mode="read_only_guardrailed",
        timestamp=datetime.now(timezone.utc).isoformat(),
    )

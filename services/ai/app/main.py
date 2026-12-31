"""FastAPI entrypoint for the SpendWise AI & Data Service.

Strict Guardrail (Phase 3):
- This service operates strictly in READ-ONLY mode against deterministic ledger endpoints.
- It never computes authoritative balances or mutates ledger tables directly.
"""

import os
from datetime import datetime, timezone
from uuid import UUID

from fastapi import FastAPI, Form, HTTPException, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field

from . import analysis, ocr, search
from .provider import Unavailable, synthetic
from .tools import User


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


app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        o.strip() for o in os.getenv("CORS_ORIGINS", "http://localhost:3000").split(",")
    ],
    allow_methods=["POST"],
    allow_headers=["Authorization", "Content-Type"],
)


@app.exception_handler(Unavailable)
async def offline(request, exc):
    return JSONResponse({"detail": "Assistant unavailable. No draft was saved."}, status_code=503)


@app.exception_handler(RequestValidationError)
async def invalid(request, exc):
    return JSONResponse({"detail": "Invalid request"}, status_code=422)


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class Period(Strict):
    month: str = Field(
        default_factory=lambda: datetime.now(timezone.utc).strftime("%Y-%m"),
        pattern=r"^(19|20)\d\d-(0[1-9]|1[0-2])$",
    )


class Question(Period):
    question: str = Field(min_length=1, max_length=800)
    documents: bool = False
    synthetic: bool = Field(default=False, strict=True)


class Synthetic(Strict):
    synthetic: bool = Field(strict=True)


class Index(Synthetic):
    documentId: UUID


@app.post("/chat")
def chat(body: Question, user: User):
    return analysis.answer(user, body.question, body.month, body.documents, body.synthetic)


@app.post("/analytics/anomalies")
def anomalies(body: Period, user: User):
    return analysis.anomalies(user, body.month)


@app.post("/rag/index-document")
def index(body: Index, user: User):
    synthetic(body.synthetic)
    return search.index(user, body.documentId)


@app.post("/categorize/suggest")
def suggestions(body: Synthetic, user: User):
    synthetic(body.synthetic)
    return analysis.suggest(user)


@app.post("/ocr/extract-draft", response_model=analysis.Extraction)
def draft(user: User, file: UploadFile, synthetic_data: bool = Form(alias="synthetic")):
    synthetic(synthetic_data)
    data = file.file.read(search.MAX_BYTES + 1)
    if len(data) > search.MAX_BYTES:
        raise HTTPException(413, "Maximum size 5 MiB")
    return ocr.extract(data)

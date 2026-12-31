import os
from contextlib import contextmanager
from io import BytesIO
from urllib.parse import unquote, urlsplit
from uuid import UUID

import httpx
import psycopg
from fastapi import HTTPException
from pgvector import Vector
from pypdf import PdfReader

from .provider import Unavailable, embed, mask_pii
from .tools import Reader

MAX_BYTES = 5 * 1024 * 1024


def download(reader: Reader, document: UUID):
    result = reader.get("document", document=document)
    meta = result["document"]
    if (
        meta["id"] != str(document)
        or meta["userId"] != str(reader.uid)
        or meta["mimeType"] != "application/pdf"
        or not 0 < meta["sizeBytes"] <= MAX_BYTES
    ):
        raise HTTPException(422, "Expected an owned PDF up to 5 MiB")
    url = result["downloadUrl"]
    parsed = urlsplit(url)
    origin = os.getenv("AI_STORAGE_ORIGIN", "http://localhost:9000").rstrip("/")
    prefix = f"users/{reader.uid}/documents/{document}/"
    if (
        f"{parsed.scheme}://{parsed.netloc}" != origin
        or not meta["s3Key"].startswith(prefix)
        or not unquote(parsed.path).endswith("/" + meta["s3Key"])
    ):
        raise HTTPException(502, "Unexpected object location")
    try:
        with httpx.stream("GET", url, follow_redirects=False, trust_env=False, timeout=12) as r:
            r.raise_for_status()
            data = bytearray()
            for part in r.iter_bytes(65536):
                data.extend(part)
                if len(data) > meta["sizeBytes"]:
                    raise HTTPException(422, "Object size changed")
            if len(data) != meta["sizeBytes"]:
                raise HTTPException(422, "Incomplete PDF")
            return bytes(data)
    except httpx.HTTPError:
        raise HTTPException(502, "Document unavailable") from None


def pdf_text(data: bytes):
    try:
        if not data.startswith(b"%PDF-"):
            raise ValueError()
        pdf = PdfReader(BytesIO(data))
        if pdf.is_encrypted or len(pdf.pages) > 40:
            raise ValueError()
        text = "\n".join(page.extract_text() for page in pdf.pages).strip()
        if not 0 < len(text) <= 60000:
            raise ValueError()
        return text
    except Exception:
        raise HTTPException(
            422, "Provide a readable text PDF of up to 40 pages and 60,000 characters"
        ) from None


def split(text: str):
    chunks = []
    for i in range(0, len(text), 500):
        chunks.append(text[i : i + 600])
        if i + 600 >= len(text):
            break
    return chunks


@contextmanager
def scoped(uid: UUID):
    dsn = os.getenv("AI_VECTOR_DSN")
    if not dsn:
        raise Unavailable()
    try:
        with psycopg.connect(dsn, connect_timeout=4) as conn:
            # Reject owner/admin credentials and unintended financial table grants.
            unsafe = conn.execute("""SELECT rolsuper OR rolbypassrls OR EXISTS (
                SELECT FROM pg_class c WHERE c.relnamespace='public'::regnamespace
                AND c.relkind IN ('r','p','v','m','f') AND
                (c.relowner=r.oid OR CASE WHEN c.oid='public.document_chunks'::regclass
                  THEN has_table_privilege(c.oid,'UPDATE,TRUNCATE')
                  ELSE has_table_privilege(c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') END))
                FROM pg_roles r WHERE rolname=current_user""").fetchone()
            if not unsafe or unsafe[0]:
                raise Unavailable()
            conn.execute("SELECT set_config('spendwise.user_id',%s,true)", (str(uid),))
            yield conn
    except psycopg.Error:
        raise Unavailable() from None


def replace(uid: UUID, doc: UUID, chunks: list[str], vectors: list[list[float]]):
    with scoped(uid) as db:
        db.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s,0))", (f"{uid}/{doc}",))
        db.execute("DELETE FROM document_chunks WHERE user_id=%s AND document_id=%s", (uid, doc))
        with db.cursor() as cur:
            cur.executemany(
                """INSERT INTO document_chunks(user_id,document_id,chunk_index,content_text,embedding)
               VALUES (%s,%s,%s,%s,%s::vector)""",
                [
                    (uid, doc, i, chunk, Vector(vectors[i]).to_text())
                    for i, chunk in enumerate(chunks)
                ],
            )


def index(reader: Reader, doc: UUID):
    chunks = split(mask_pii(pdf_text(download(reader, doc))))
    if not chunks or len(chunks) > 120:
        raise HTTPException(422, "No indexable text or too many chunks")
    vectors = []
    for i in range(0, len(chunks), 32):
        vectors.extend(embed(chunks[i : i + 32]))
    replace(reader.uid, doc, chunks, vectors)
    return {"documentId": doc, "chunks": len(chunks)}


def retrieve(uid: UUID, question: str):
    vector = Vector(embed([question], query=True)[0]).to_text()
    with scoped(uid) as db:
        # Exact scan within a materialized tenant subset. A global ANN limit could
        # otherwise drop all of a small tenant's neighbors.
        rows = db.execute(
            """WITH owned AS MATERIALIZED (
            SELECT document_id,chunk_index,content_text,embedding FROM document_chunks
            WHERE user_id=%(uid)s)
            SELECT document_id,chunk_index,content_text FROM owned
            ORDER BY embedding <=> %(query)s::vector, document_id,chunk_index LIMIT 5""",
            {"uid": uid, "query": vector},
        ).fetchall()
    return [{"documentId": str(doc), "chunkIndex": i, "excerpt": text} for doc, i, text in rows]

import json
import os
import shutil
import time
from contextlib import contextmanager
from io import BytesIO
from types import SimpleNamespace
from uuid import uuid4

import httpx
import jwt
import psycopg
import pytest
from fastapi.testclient import TestClient
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject

from app import provider, search
from app.main import app
from app.tools import ROUTES

client = TestClient(app)
SECRET = "synthetic-fixture-only-" * 3
UID = uuid4()
DOC = uuid4()
TX = uuid4()
PII = "Alex Example ALEX EXAMPLE alex@example.test 998877665544 ABCDE1234F 1234 5678 9123 +91-9876543210"
VECTOR = [1.0] + [0.0] * 767


def auth(uid=UID, secret=SECRET, alg="HS256", **fields):
    payload = {"sub": str(uid), "exp": int(time.time()) + 300, "type": "access", **fields}
    return {"Authorization": "Bearer " + jwt.encode(payload, secret, algorithm=alg)}


@pytest.fixture(autouse=True)
def config(monkeypatch):
    monkeypatch.setenv("JWT_SECRET", SECRET)
    monkeypatch.setenv("AI_API_URL", "http://localhost:4000/api/v1")
    monkeypatch.setenv("AI_STORAGE_ORIGIN", "http://localhost:9000")
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.delenv("AI_VECTOR_DSN", raising=False)


def pdf():
    w = PdfWriter()
    page = w.add_blank_page(width=600, height=600)
    font = DictionaryObject(
        {
            NameObject("/Type"): NameObject("/Font"),
            NameObject("/Subtype"): NameObject("/Type1"),
            NameObject("/BaseFont"): NameObject("/Helvetica"),
        }
    )
    page[NameObject("/Resources")] = DictionaryObject(
        {NameObject("/Font"): DictionaryObject({NameObject("/F1"): font})}
    )
    stream = DecodedStreamObject()
    stream.set_data(
        f"BT /F1 10 Tf 12 550 Td ({PII}) Tj 0 -20 Td (Receipt coffee 2026-11-02 Total 340.00) Tj ET".encode()
    )
    page[NameObject("/Contents")] = w._add_object(stream)
    out = BytesIO()
    w.write(out)
    return out.getvalue()


@pytest.fixture
def api(monkeypatch):
    calls = []

    def get(url, *, headers, params, follow_redirects, **kwargs):
        assert not follow_redirects and headers["Authorization"].startswith("Bearer ")
        path = url.removeprefix("http://localhost:4000/api/v1")
        calls.append(path)
        month = params.get("month")
        if path == ROUTES["monthly"]:
            amount = "250.00" if month == "2026-11" else "100.00"
            data = {
                "currency": "INR",
                "totalExpense": amount,
                "month": month,
                "categories": [{"categoryId": "a", "categoryName": "Transit", "spent": amount}],
            }
        elif path == ROUTES["expenses"]:
            item = {
                "id": str(TX),
                "userId": str(UID),
                "transactionType": "EXPENSE",
                "categoryId": None,
                "merchantRaw": "coffee " + PII,
                "merchantReviewStatus": "NEEDS_REVIEW",
            }
            data = (
                {"items": [item], "hasMore": False}
                if "cursor" in params
                else {
                    "items": [
                        {**item, "merchantReviewStatus": "CONFIRMED"},
                        {**item, "categoryId": "known"},
                        {**item, "userId": str(uuid4())},
                    ],
                    "hasMore": True,
                    "nextCursor": "next",
                }
            )
        else:
            assert path == f"/documents/{DOC}/presigned-download"
            key = f"users/{UID}/documents/{DOC}/demo.pdf"
            data = {
                "document": {
                    "userId": str(UID),
                    "id": str(DOC),
                    "s3Key": key,
                    "mimeType": "application/pdf",
                    "sizeBytes": len(pdf()),
                },
                "downloadUrl": "http://localhost:9000/" + key,
            }
        return httpx.Response(200, json={"data": data}, request=httpx.Request("GET", url))

    @contextmanager
    def stream(method, url, **kwargs):
        assert method == "GET" and not kwargs.get("headers") and not kwargs["follow_redirects"]
        yield httpx.Response(200, content=pdf(), request=httpx.Request("GET", url))

    monkeypatch.setattr(httpx, "get", get)
    monkeypatch.setattr(httpx, "stream", stream)
    return calls


@pytest.fixture
def model(monkeypatch):
    sent = []

    class Fake:
        def generate_content(self, contents, config, **kwargs):
            sent.append(contents)
            response = {
                "Choice": {"metric": "spending", "excerpt": 1},
                "Batch": {
                    "drafts": [
                        {
                            "index": 0,
                            "proposedCategory": "Dining & Coffee",
                            "confidence": 0.8,
                            "reason": "Coffee",
                        }
                    ]
                },
                "Pick": {"kind": "receipt", "line": 0, "confidence": 0.95},
            }
            return SimpleNamespace(text=json.dumps(response[config.response_json_schema["title"]]))

        def embed_content(self, contents, config, **kwargs):
            assert config.output_dimensionality == 768
            sent.extend(contents)
            return SimpleNamespace(embeddings=[SimpleNamespace(values=VECTOR) for _ in contents])

    monkeypatch.setattr(provider, "_request", lambda m, f: f(Fake()))
    return sent


@pytest.mark.parametrize(
    "args",
    [
        {"exp": 1},
        {"type": "refresh"},
        {"secret": "invalid" * 8},
        {"alg": "HS384"},
        {"sub": "not-id"},
        {"exp": None},
    ],
)
def test_auth(args, api):
    assert (
        client.post(
            "/chat", headers=auth(**args), json={"synthetic": True, "question": "spend"}
        ).status_code
        == 401
    )
    assert not api


def test_injection(api):
    assert (
        client.post(
            "/chat",
            headers=auth(),
            json={"synthetic": True, "question": "spend", "user_id": str(uuid4())},
        ).status_code
        == 422
    )
    assert not api


def test_spike(api):
    result = client.post("/analytics/anomalies", headers=auth(), json={"month": "2026-11"})
    assert result.json() == [
        {"category": "Transit", "month": "2026-11", "spent": "250.00", "currency": "INR"}
    ]
    assert api == [ROUTES["monthly"]] * 7
    assert (
        client.post("/analytics/anomalies", headers=auth(), json={"month": "2026-10"}).json() == []
    )


def upload():
    return client.post(
        "/ocr/extract-draft",
        headers=auth(),
        files={"file": ("test.pdf", pdf())},
        data={"synthetic": "true"},
    )


def test_payloads_and_decline(api, model, monkeypatch):
    stored = []
    monkeypatch.setattr(search, "replace", lambda u, d, c, v: stored.extend(c))
    result = client.post(
        "/rag/index-document", headers=auth(), json={"documentId": str(DOC), "synthetic": True}
    )
    assert result.status_code == 200, result.text
    assert stored and "coffee" in stored[0]
    assert (
        client.post(
            "/chat", headers=auth(), json={"synthetic": True, "question": "spend " + PII}
        ).json()["degraded"]
        is False
    )
    provider.embed([PII], query=True)
    drafts = client.post("/categorize/suggest", headers=auth(), json={"synthetic": True}).json()
    assert len(drafts) == 1 and drafts[0]["transactionId"] == str(TX)
    draft = upload()
    assert draft.json()["amount"] == "340.00", draft.text
    assert len(model) == 5
    for payload in model + stored:
        assert "[masked]" in payload
        for token in PII.lower().split() + [str(UID), str(TX), "340.00", "bearer"]:
            assert token not in payload.lower()
    assert api == [
        f"/documents/{DOC}/presigned-download",
        ROUTES["monthly"],
        ROUTES["expenses"],
        ROUTES["expenses"],
    ]


@pytest.mark.parametrize(
    "error",
    [
        httpx.TimeoutException("timeout"),
        httpx.HTTPStatusError(
            "429",
            request=httpx.Request("POST", "https://example.test"),
            response=httpx.Response(429),
        ),
    ],
)
def test_outage(api, monkeypatch, error):
    monkeypatch.setenv("AI_SYNTHETIC_ONLY", "true")
    monkeypatch.setenv("AI_REQUESTS_PER_MINUTE", "100")
    monkeypatch.setenv("GEMINI_API_KEY", "synthetic")

    def fail(**kwargs):
        raise error

    monkeypatch.setattr(provider.genai, "Client", fail)
    response = client.post(
        "/chat",
        headers=auth(),
        json={"synthetic": True, "question": "spending", "month": "2026-11"},
    ).json()
    assert response["degraded"] and "250.00" in response["answer"]
    assert upload().status_code == 503
    assert api == [ROUTES["monthly"]]


def test_chunk_overlap():
    text = "a" * 500 + "b" * 100 + "c" * 500
    chunks = search.split(text)
    assert len(chunks) == 2 and chunks[0][-100:] == chunks[1][:100] == "b" * 100


@pytest.mark.skipif(not os.getenv("TEST_VECTOR_DSN"), reason="Requires disposable pgvector fixture")
def test_vector_isolation(monkeypatch, model, api):
    admin = os.environ["TEST_DATABASE_URL"]
    dsn = os.environ["TEST_VECTOR_DSN"]
    for url in (admin, dsn):
        params = psycopg.conninfo.conninfo_to_dict(url)
        assert params["dbname"].startswith("spendwise_test_")
        assert not {"hostaddr", "service"}.intersection(params)
        assert params["host"] in ("localhost", "127.0.0.1", "::1") or (
            params["host"].startswith("/tmp/") and "," not in params["host"]
        )
    monkeypatch.setenv("AI_VECTOR_DSN", dsn)
    other = uuid4()
    other_doc = uuid4()
    with psycopg.connect(admin, autocommit=True) as c:
        try:
            for uid, doc, text in [(UID, DOC, "insurance"), (other, other_doc, "coffee")]:
                c.execute(
                    "insert into users(id,email,display_name,password_hash) values(%s,%s,'demo','demo')",
                    (uid, f"{uid}@example.test"),
                )
                c.execute(
                    "insert into documents(id,user_id,category,s3_key,original_filename,mime_type,size_bytes) values(%s,%s,'INSURANCE',%s,'demo','application/pdf',42)",
                    (doc, uid, str(doc)),
                )
                search.replace(uid, doc, [text] * 7, [VECTOR] * 7)
            for uid, doc in [(UID, DOC), (other, other_doc)]:
                result = client.post(
                    "/chat",
                    headers=auth(uid),
                    json={"synthetic": True, "question": "health " + PII, "documents": True},
                ).json()
                assert len(result["citations"]) == 5 and all(
                    r["documentId"] == str(doc) for r in result["citations"]
                )
            with search.scoped(UID) as db:
                assert db.execute("select count(*) from document_chunks").fetchone() == (7,)
                assert not db.execute(
                    "select has_table_privilege('transactions','SELECT,UPDATE,INSERT,DELETE')"
                ).fetchone()[0]
            with pytest.raises(provider.Unavailable):
                search.replace(UID, other_doc, ["insurance"], [VECTOR])
            search.replace(UID, DOC, ["policy"], [VECTOR])
            assert len(search.retrieve(UID, "policy")) == 1
            monkeypatch.setenv("AI_VECTOR_DSN", admin)
            with pytest.raises(provider.Unavailable):
                search.retrieve(UID, "policy")
        finally:
            c.execute("delete from users where id in (%s,%s)", (UID, other))


def test_consent_and_quota_fail_closed(api, model):
    assert client.post("/chat", headers=auth(), json={"question": PII}).json()["degraded"]
    assert (
        client.post("/categorize/suggest", headers=auth(), json={"synthetic": False}).status_code
        == 422
    )
    assert not model
    assert api == [ROUTES["monthly"]]


def test_no_provider_call_when_budget_exhausted(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "fixture")
    monkeypatch.setenv("AI_SYNTHETIC_ONLY", "true")
    monkeypatch.setenv("AI_REQUESTS_PER_MINUTE", "0")
    monkeypatch.setattr(provider.genai, "Client", lambda **kw: pytest.fail("quota bypass"))
    with pytest.raises(provider.Unavailable):
        provider.embed(["coffee"])


@pytest.mark.parametrize("count", [25, 50, 55])
def test_batch_boundaries(monkeypatch, count):
    from app import analysis, tools

    ids = [str(uuid4()) for _ in range(count)]
    monkeypatch.setattr(
        tools.Reader,
        "misses",
        lambda user: iter({"merchantRaw": "coffee " + PII, "id": key} for key in ids),
    )

    def generate(_, descriptions, schema, *, lite):
        assert lite and len(descriptions) == min(50, count)
        return schema(
            drafts=[
                {
                    "index": i,
                    "proposedCategory": "Dining & Coffee",
                    "reason": "coffee",
                    "confidence": 0.7,
                }
                for i in range(len(descriptions))
            ]
        )

    monkeypatch.setattr(analysis, "generate", generate)
    drafts = client.post("/categorize/suggest", headers=auth(), json={"synthetic": True}).json()
    assert [row["transactionId"] for row in drafts] == ids[:50]


@pytest.mark.parametrize(
    "drafts",
    [
        [],
        [
            {
                "index": 1,
                "confidence": 0.7,
                "reason": "coffee",
                "proposedCategory": "Dining & Coffee",
            }
        ],
        [
            {
                "index": 0,
                "confidence": 1.7,
                "reason": "coffee",
                "proposedCategory": "Dining & Coffee",
            }
        ],
        [{"index": 0, "confidence": 0.8, "reason": "coffee", "proposedCategory": "Invented"}],
    ],
)
def test_untrusted_model_cannot_create_or_redirect_drafts(api, monkeypatch, drafts):
    monkeypatch.setattr(
        provider, "_request", lambda *a: SimpleNamespace(text=json.dumps({"drafts": drafts}))
    )
    assert (
        client.post("/categorize/suggest", headers=auth(), json={"synthetic": True}).status_code
        == 503
    )
    assert api == [ROUTES["expenses"]] * 2


def test_wrong_owner_rejected_before_download(api, model, monkeypatch):
    monkeypatch.setattr(httpx, "stream", lambda *a, **kw: pytest.fail("foreign download"))
    assert (
        client.post(
            "/rag/index-document",
            headers=auth(uuid4()),
            json={"synthetic": True, "documentId": str(DOC)},
        ).status_code
        == 422
    )
    assert not model


def test_wrong_origin_rejected_before_download(api, model, monkeypatch):
    monkeypatch.setenv("AI_STORAGE_ORIGIN", "https://objects.example.test")
    monkeypatch.setattr(httpx, "stream", lambda *a, **kw: pytest.fail("unexpected download"))
    assert (
        client.post(
            "/rag/index-document", headers=auth(), json={"synthetic": True, "documentId": str(DOC)}
        ).status_code
        == 502
    )
    assert not model


@pytest.mark.parametrize(
    "q,tool,key",
    [
        ("what did I earn", "monthly", "totalIncome"),
        ("net worth", "accounts", "netWorth"),
        ("safe to spend", "safe", "dailySafeToSpend"),
        ("survival baseline", "strategy", "monthlySurvivalBaseline"),
        ("EMI", "credit", "monthlyEmiTotal"),
    ],
)
def test_offline_tools(monkeypatch, q, tool, key):
    headers = auth()

    def get(url, **kw):
        assert url == "http://localhost:4000/api/v1" + ROUTES[tool]
        assert kw["headers"] == headers and kw["follow_redirects"] is False
        return httpx.Response(
            200,
            request=httpx.Request("GET", url),
            json={"data": {"currency": "INR", key: "123.45"}},
        )

    monkeypatch.setattr(httpx, "get", get)
    assert (
        "INR 123.45" in client.post("/chat", headers=headers, json={"question": q}).json()["answer"]
    )


@pytest.mark.skipif(not shutil.which("tesseract"), reason="Local Tesseract required")
def test_local_image_ocr(monkeypatch):
    from PIL import Image, ImageDraw, ImageFont
    from app import ocr

    img = Image.new("RGB", (960, 330), "white")
    ImageDraw.Draw(img).multiline_text(
        (40, 40),
        "Synthetic payslip\n2026-11-02\nNet pay 2400.00",
        fill="black",
        font=ImageFont.load_default(size=48),
        spacing=24,
    )
    data = BytesIO()
    img.save(data, "PNG")

    def pick(*args, **kwargs):
        return SimpleNamespace(text=json.dumps({"line": 0, "kind": "payslip", "confidence": 0.9}))

    monkeypatch.setattr(provider, "_request", pick)
    draft = ocr.extract(data.getvalue())
    assert (
        draft.amount == "2400.00"
        and draft.date.isoformat() == "2026-11-02"
        and draft.kind == "payslip"
    )

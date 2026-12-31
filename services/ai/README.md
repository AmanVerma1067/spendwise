# SpendWise read-only assistant

From this directory, use Python 3.11+ and an isolated environment.

```sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt
ruff check .
pytest
uvicorn app.main:app --host 127.0.0.1 --port 8000
```

Inject **only** the AI environment listed in the [Phase 4 handoff](../../docs/roadmap/phase-3-closeout.md). Never load the full monorepo environment into this process. The service needs the API access verification secret, no refresh secret and no ledger credentials. Local Tesseract with English data is needed for images. The PostgreSQL isolation test requires disposable fixture URLs. Both optional tests report skips when their prerequisites are absent.

Open /docs for request schemas. Monthly summaries and category anomalies work without an API key. External calls require explicit synthetic data confirmation and operator configuration. Model names are configurable placeholders until verified against the project quota. Only masked vocabulary is sent. Files and monetary candidates stay local. See the [learning guide](../../docs/roadmap/phase-3-3-learning.md) for control flow, trade-offs and exercises.

"""The only HTTP capability that receives the access token."""

import os
from dataclasses import dataclass, field
from typing import Annotated
from uuid import UUID

import httpx
import jwt
from fastapi import Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

ROUTES = {
    "monthly": "/analytics/monthly-summary",
    "accounts": "/accounts/summary",
    "safe": "/analytics/safe-to-spend",
    "strategy": "/strategy/overview",
    "credit": "/credit/health",
    "expenses": "/transactions",
}


@dataclass(frozen=True)
class Reader:
    uid: UUID
    token: str = field(repr=False)

    def get(self, tool: str, *, document: UUID | None = None, **params):
        if tool == "document" and isinstance(document, UUID):
            path = f"/documents/{document}/presigned-download"
        else:
            path = ROUTES[tool]
        base = os.getenv("AI_API_URL", "http://localhost:4000/api/v1").rstrip("/")
        if httpx.URL(base).path != "/api/v1":
            raise HTTPException(503, "Check AI_API_URL")
        try:
            r = httpx.get(
                base + path,
                headers={"Authorization": "Bearer " + self.token},
                params=params,
                timeout=8,
                follow_redirects=False,
                trust_env=False,
            )
            if r.status_code in (401, 403, 404):
                raise HTTPException(r.status_code, "Resource unavailable")
            r.raise_for_status()
            return r.json()["data"]
        except (httpx.HTTPError, KeyError, ValueError, TypeError):
            raise HTTPException(502, "Financial API unavailable") from None

    def misses(self):
        cursor = None
        for _ in range(50):
            page = self.get(
                "expenses",
                limit=100,
                transactionType="EXPENSE",
                **({"cursor": cursor} if cursor else {}),
            )
            for row in page["items"]:
                if (
                    row["userId"] == str(self.uid)
                    and row["transactionType"] == "EXPENSE"
                    and not row["categoryId"]
                    and row.get("merchantRaw")
                    and (
                        row.get("merchantReviewStatus") == "NEEDS_REVIEW"
                        or (not row.get("merchantId") and not row.get("merchantReviewStatus"))
                    )
                ):
                    yield row
            if not page["hasMore"]:
                return
            if not page["nextCursor"] or page["nextCursor"] == cursor:
                break
            cursor = page["nextCursor"]
        raise HTTPException(422, "Too many pages to inspect")


def authenticate(
    auth: Annotated[HTTPAuthorizationCredentials | None, Depends(HTTPBearer(auto_error=False))],
):
    secret = os.getenv("JWT_SECRET", "")
    if len(secret.encode()) < 32 or secret.startswith("replace_with_"):
        raise HTTPException(503, "Configure access verification")
    if auth:
        try:
            claims = jwt.decode(
                auth.credentials,
                secret,
                algorithms=["HS256"],
                options={"require": ["sub", "exp", "type"]},
            )
            if claims["type"] == "access" and type(claims["exp"]) is int:
                return Reader(UUID(claims["sub"]), auth.credentials)
        except (jwt.InvalidTokenError, ValueError, TypeError, AttributeError, OverflowError):
            pass
    raise HTTPException(401, "Valid access token required")


User = Annotated[Reader, Depends(authenticate)]

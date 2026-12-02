"""
Errors students' browsers hit (web/lib/error-report.ts), for the admin error log (/admin/ops?tab=errors).

Guests may report too (quiz players without an account). Each page sends at most a few reports,
and the endpoint is rate limited, so a broken page cannot flood the table.
"""
import logging
from typing import Literal, Optional

from fastapi import Depends, FastAPI, Request
from pydantic import BaseModel, Field
from slowapi import Limiter

from database import Database
from dependencies import get_db, optional_internal_identity

logger = logging.getLogger(__name__)


class ClientErrorReport(BaseModel):
    kind: Literal["error", "unhandledrejection", "react"] = "error"
    name: str = Field(min_length=1, max_length=120)
    message: str = Field(default="", max_length=2000)
    stack: str = Field(default="", max_length=8000)
    page: str = Field(min_length=1, max_length=300)
    release: str = Field(default="", max_length=64)
    user_agent: str = Field(default="", max_length=300)


def setup_client_errors_routes(app: FastAPI, db: Database, limiter: Limiter):
    @app.post("/api/client-errors")
    @limiter.limit("20/minute")
    async def record_client_error(
        request: Request,
        payload: ClientErrorReport,
        current_user: Optional[dict] = Depends(optional_internal_identity),
        db: Database = Depends(get_db),
    ):
        fingerprint = await db.errors.record(
            source="client",
            name=payload.name,
            message=payload.message,
            path=payload.page,
            stack=payload.stack,
            user_agent=payload.user_agent or request.headers.get("user-agent", ""),
            release=payload.release,
            user_id=int(current_user["id"]) if current_user else None,
        )
        return {"recorded": fingerprint is not None}

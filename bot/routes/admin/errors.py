"""
Admin error log (/admin/ops?tab=errors): grouped API and browser errors, and marking them fixed.
"""
from typing import Literal

from fastapi import HTTPException, Path

from .common import Database, Depends, FastAPI, Limiter, Query, Request, get_db, require_admin_review_manage

FINGERPRINT = Path(..., pattern=r"^[0-9a-f]{64}$")


def register_errors_routes(app: FastAPI, db: Database, limiter: Limiter):
    @app.get("/api/admin/errors")
    async def list_errors(
        source: Literal["all", "server", "client"] = Query("all"),
        status: Literal["open", "resolved", "all"] = Query("open"),
        limit: int = Query(200, ge=1, le=500),
        admin_user: dict = Depends(require_admin_review_manage),
        db: Database = Depends(get_db),
    ):
        return await db.errors.list_errors(source=None if source == "all" else source, status=status, limit=limit)

    @app.post("/api/admin/errors/{fingerprint}/resolve")
    @limiter.limit("60/minute")
    async def resolve_error(
        request: Request,
        fingerprint: str = FINGERPRINT,
        admin_user: dict = Depends(require_admin_review_manage),
        db: Database = Depends(get_db),
    ):
        if not await db.errors.set_resolved(fingerprint, True):
            raise HTTPException(status_code=404, detail="Error not found")
        return {"fingerprint": fingerprint, "resolved": True}

    @app.post("/api/admin/errors/{fingerprint}/reopen")
    @limiter.limit("60/minute")
    async def reopen_error(
        request: Request,
        fingerprint: str = FINGERPRINT,
        admin_user: dict = Depends(require_admin_review_manage),
        db: Database = Depends(get_db),
    ):
        if not await db.errors.set_resolved(fingerprint, False):
            raise HTTPException(status_code=404, detail="Error not found")
        return {"fingerprint": fingerprint, "resolved": False}

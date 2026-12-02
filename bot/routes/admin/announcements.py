"""
Admin announcements (/admin/announcements): publish a banner for every student and send it as a
push notification. Reviewers may read the history; only a super admin may send, because an
announcement reaches every student.
"""
import logging
from typing import Optional

from fastapi import Depends, FastAPI, HTTPException, Path, Query, Request
from pydantic import BaseModel, Field, field_validator
from slowapi import Limiter

from database import Database
from dependencies import get_db, require_admin_review_manage, require_admin_super_critical
from repositories.announcement_repository import AnnouncementsUnavailableError
from services.announcements import (
    STALE_SENDING_SECONDS,
    AnnouncementValidationError,
    admin_announcement,
    clean_body,
    clean_client_request_id,
    clean_link_path,
    clean_title,
    deliver_push,
    forget_active_announcement,
    initial_push_status,
)
from services.streak_reminders import push_enabled

logger = logging.getLogger(__name__)

UNAVAILABLE = "Хабарландырулар әзірге қолжетімсіз: дерекқорға 0029_announcements миграциясы қолданылмаған."


def _clean(cleaner, value):
    try:
        return cleaner(value)
    except AnnouncementValidationError as exc:
        raise ValueError(str(exc)) from exc


class AnnouncementCreate(BaseModel):
    # Raw lengths are bounded before cleaning; the cleaned text has the real limits (80 / 300 / 200).
    title: str = Field(max_length=400)
    body: str = Field(max_length=2000)
    link_path: Optional[str] = Field(default=None, max_length=400)
    send_push: bool = True
    # Made by the page when the confirmation opens: repeating the request (a double click, a
    # retry after a timeout) returns the announcement already published instead of a second one.
    client_request_id: str = Field(max_length=64)

    @field_validator("title")
    @classmethod
    def _check_title(cls, value: str) -> str:
        return _clean(clean_title, value)

    @field_validator("body")
    @classmethod
    def _check_body(cls, value: str) -> str:
        return _clean(clean_body, value)

    @field_validator("link_path")
    @classmethod
    def _check_link(cls, value: Optional[str]) -> Optional[str]:
        return _clean(clean_link_path, value)

    @field_validator("client_request_id")
    @classmethod
    def _check_request_id(cls, value: str) -> str:
        return _clean(clean_client_request_id, value)


def register_announcement_routes(app: FastAPI, db: Database, limiter: Limiter):
    async def _send(db: Database, row: dict) -> dict:
        """Deliver the push part now; on an unexpected error it stays resumable from the admin page."""
        try:
            return await deliver_push(db, row)
        except Exception:
            logger.exception("Announcement %s push stopped", row.get("id"))
            await db.announcements.finish_push(int(row["id"]), "partial")
            return {"status": "partial", "sent": 0, "failed": 0, "removed": 0, "error": True}

    @app.get("/api/admin/announcements")
    async def list_admin_announcements(
        admin_user: dict = Depends(require_admin_review_manage),
        db: Database = Depends(get_db),
        limit: int = Query(50, ge=1, le=200),
    ):
        try:
            rows = await db.announcements.list_recent(limit)
        except AnnouncementsUnavailableError:
            raise HTTPException(status_code=503, detail=UNAVAILABLE)
        audience = await db.announcements.push_audience()
        return {
            "items": [admin_announcement(row) for row in rows],
            "can_send": bool(admin_user.get("is_super_admin")),
            "push": {"enabled": push_enabled(), **audience},
        }

    @app.post("/api/admin/announcements")
    @limiter.limit("10/minute")
    async def create_admin_announcement(
        request: Request,
        payload: AnnouncementCreate,
        admin_user: dict = Depends(require_admin_super_critical),
        db: Database = Depends(get_db),
    ):
        try:
            row, created = await db.announcements.create(
                title=payload.title,
                body=payload.body,
                link_path=payload.link_path,
                created_by=int(admin_user["id"]),
                client_request_id=payload.client_request_id,
                push_status=initial_push_status(payload.send_push),
            )
        except AnnouncementsUnavailableError:
            raise HTTPException(status_code=503, detail=UNAVAILABLE)
        forget_active_announcement()
        delivery = None
        if created:
            logger.info("Announcement %s published by admin %s", row["id"], admin_user["id"])
            if row["push_status"] == "sending":
                delivery = await _send(db, row)
                row = await db.announcements.get(int(row["id"]))
        return {"announcement": admin_announcement(row), "created": created, "delivery": delivery}

    @app.post("/api/admin/announcements/{announcement_id}/end")
    @limiter.limit("30/minute")
    async def end_admin_announcement(
        request: Request,
        announcement_id: int = Path(ge=1, le=2**53),
        admin_user: dict = Depends(require_admin_super_critical),
        db: Database = Depends(get_db),
    ):
        try:
            row = await db.announcements.end(announcement_id, int(admin_user["id"]))
        except AnnouncementsUnavailableError:
            raise HTTPException(status_code=503, detail=UNAVAILABLE)
        if row is None:
            raise HTTPException(status_code=404, detail="Хабарландыру табылмады")
        forget_active_announcement()
        return {"announcement": admin_announcement(row)}

    @app.post("/api/admin/announcements/{announcement_id}/push/resume")
    @limiter.limit("10/minute")
    async def resume_admin_announcement_push(
        request: Request,
        announcement_id: int = Path(ge=1, le=2**53),
        admin_user: dict = Depends(require_admin_super_critical),
        db: Database = Depends(get_db),
    ):
        try:
            row = await db.announcements.get(announcement_id)
        except AnnouncementsUnavailableError:
            raise HTTPException(status_code=503, detail=UNAVAILABLE)
        if row is None:
            raise HTTPException(status_code=404, detail="Хабарландыру табылмады")
        if not push_enabled():
            raise HTTPException(status_code=503, detail="Push хабарландырулар бапталмаған (VAPID кілттері жоқ).")
        if not await db.announcements.resume_push(announcement_id, stale_after_seconds=STALE_SENDING_SECONDS):
            raise HTTPException(status_code=409, detail="Бұл хабарландыруды жіберу аяқталған немесе әлі жүріп жатыр.")
        delivery = await _send(db, row)
        return {"announcement": admin_announcement(await db.announcements.get(announcement_id)), "delivery": delivery}

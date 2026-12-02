"""
Student side of the announcements: closing the modules map banner.

The banner itself comes with the modules map (GET /api/modules/map?include=announcement).
"""
from fastapi import Depends, FastAPI, Path, Request
from slowapi import Limiter

from database import Database
from dependencies import get_db, require_internal_identity
from services.announcements import remember_dismissal


def setup_announcements_routes(app: FastAPI, db: Database, limiter: Limiter):
    @app.post("/api/announcements/{announcement_id}/dismiss")
    @limiter.limit("30/minute")
    async def dismiss_announcement(
        request: Request,
        announcement_id: int = Path(ge=1, le=2**53),
        current_user: dict = Depends(require_internal_identity),
        db: Database = Depends(get_db),
    ):
        user_id = int(current_user["id"])
        dismissed = await db.announcements.dismiss(announcement_id, user_id)
        if dismissed:
            remember_dismissal(announcement_id, user_id)
        return {"dismissed": dismissed}

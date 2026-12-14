"""HTTP routes for Student Dashboard, Mastery Map, Unified FSRS Review, Reports, and Announcements."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy.ext.asyncio import AsyncSession

from qazmath.core.limits import rate_limit_dependency
from qazmath.core.security import get_db_session, require_authenticated_user
from qazmath.core.storage import ObjectStorage
from qazmath.db.models.enums import AttemptContext
from qazmath.db.models.identity import User
from qazmath.domains.learning.schemas import (
    ActiveAnnouncementResponse,
    CreateReportRequest,
    DismissAnnouncementResponse,
    MasteryMapResponse,
    ReportCreatedResponse,
    ReviewQueueResponse,
    ReviewSubmitRequest,
    ReviewSubmitResponse,
    StudentDashboardResponse,
)
from qazmath.domains.learning.service import (
    create_item_report,
    dismiss_announcement,
    get_active_announcement,
    get_mastery_map,
    get_review_queue,
    get_student_dashboard,
    submit_review_answer,
)

router = APIRouter(tags=["learning"])


def _get_storage(request: Request) -> ObjectStorage:
    storage: ObjectStorage = request.app.state.storage
    return storage


@router.get("/api/v2/dashboard", response_model=StudentDashboardResponse)
async def student_dashboard(
    user: User = Depends(require_authenticated_user),
    db: AsyncSession = Depends(get_db_session),
) -> StudentDashboardResponse:
    return await get_student_dashboard(db, user)


@router.get("/api/v2/mastery", response_model=MasteryMapResponse)
async def mastery_map(
    weak_only: bool = Query(default=False),
    user: User = Depends(require_authenticated_user),
    db: AsyncSession = Depends(get_db_session),
) -> MasteryMapResponse:
    return await get_mastery_map(db, user.id, weak_only=weak_only)


@router.get("/api/v2/review/queue", response_model=ReviewQueueResponse)
async def review_queue(
    context: AttemptContext | None = Query(default=None),
    include_upcoming: bool = Query(default=False),
    limit: int = Query(default=20, ge=1, le=50),
    user: User = Depends(require_authenticated_user),
    db: AsyncSession = Depends(get_db_session),
    storage: ObjectStorage = Depends(_get_storage),
) -> ReviewQueueResponse:
    return await get_review_queue(
        db,
        user_id=user.id,
        storage=storage,
        source_context=context,
        include_upcoming=include_upcoming,
        limit=limit,
    )


@router.post(
    "/api/v2/review/{queue_id}/submit",
    response_model=ReviewSubmitResponse,
    dependencies=[Depends(rate_limit_dependency(bucket="review_submit", auth_limit=60, anon_limit=10))],
)
async def review_submit(
    queue_id: int,
    body: ReviewSubmitRequest,
    user: User = Depends(require_authenticated_user),
    db: AsyncSession = Depends(get_db_session),
    storage: ObjectStorage = Depends(_get_storage),
) -> ReviewSubmitResponse:
    result = await submit_review_answer(
        db,
        user=user,
        queue_id=queue_id,
        submitted_answer=body.submitted_answer,
        variant_id=body.variant_id,
        duration_ms=body.duration_ms,
        storage=storage,
    )
    if result is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Review queue entry not found")
    return result


@router.post(
    "/api/v2/reports",
    response_model=ReportCreatedResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(rate_limit_dependency(bucket="reports", auth_limit=20, anon_limit=5))],
)
async def submit_item_report(
    body: CreateReportRequest,
    user: User = Depends(require_authenticated_user),
    db: AsyncSession = Depends(get_db_session),
) -> ReportCreatedResponse:
    rep = await create_item_report(
        db,
        user_id=user.id,
        surface=body.surface,
        item_id=body.item_id,
        context_ref_id=body.context_ref_id,
        message=body.message,
    )
    return ReportCreatedResponse(id=rep.id, status=rep.status, created_at=rep.created_at)


@router.get("/api/v2/announcements/active", response_model=ActiveAnnouncementResponse)
async def active_announcement(
    user: User = Depends(require_authenticated_user),
    db: AsyncSession = Depends(get_db_session),
) -> ActiveAnnouncementResponse:
    ann = await get_active_announcement(db, user.id)
    return ActiveAnnouncementResponse(announcement=ann)


@router.post("/api/v2/announcements/{announcement_id}/dismiss", response_model=DismissAnnouncementResponse)
async def dismiss_active_announcement(
    announcement_id: int,
    user: User = Depends(require_authenticated_user),
    db: AsyncSession = Depends(get_db_session),
) -> DismissAnnouncementResponse:
    ok = await dismiss_announcement(db, user_id=user.id, announcement_id=announcement_id)
    if not ok:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Announcement not found")
    return DismissAnnouncementResponse(ok=True)

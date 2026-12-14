"""HTTP routes for UNT/ENT Exam Simulator (catalog, drafts, submission, history, review)."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy.ext.asyncio import AsyncSession

from qazmath.core.limits import rate_limit_dependency
from qazmath.core.security import get_current_user_optional, get_db_session, require_authenticated_user
from qazmath.core.storage import ObjectStorage
from qazmath.db.models.identity import User
from qazmath.domains.exams.schemas import (
    ExamCatalogResponse,
    ExamDetailResponse,
    ExamDraftView,
    ExamHistoryResponse,
    ExamResultResponse,
    SaveExamDraftRequest,
    SubmitExamRequest,
)
from qazmath.domains.exams.service import (
    get_exam_attempt_detail,
    get_exam_detail,
    list_exam_catalog,
    list_exam_history,
    save_exam_draft,
    submit_exam,
)

router = APIRouter(tags=["exams"])


def _get_storage(request: Request) -> ObjectStorage:
    storage: ObjectStorage = request.app.state.storage
    return storage


@router.get("/api/v2/exams", response_model=ExamCatalogResponse)
async def get_exams_catalog(
    user: User | None = Depends(get_current_user_optional),
    db: AsyncSession = Depends(get_db_session),
) -> ExamCatalogResponse:
    return await list_exam_catalog(db, user_id=user.id if user is not None else None)


@router.get("/api/v2/exams/history", response_model=ExamHistoryResponse)
async def get_my_exam_history(
    limit: int = Query(default=30, ge=1, le=100),
    user: User = Depends(require_authenticated_user),
    db: AsyncSession = Depends(get_db_session),
) -> ExamHistoryResponse:
    return await list_exam_history(db, user_id=user.id, limit=limit)


@router.get("/api/v2/exams/attempts/{attempt_id}", response_model=ExamResultResponse)
async def get_my_exam_attempt(
    attempt_id: int,
    user: User = Depends(require_authenticated_user),
    db: AsyncSession = Depends(get_db_session),
) -> ExamResultResponse:
    res = await get_exam_attempt_detail(db, user_id=user.id, attempt_id=attempt_id)
    if res is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Exam attempt not found")
    return res


@router.get("/api/v2/exams/{exam_id}", response_model=ExamDetailResponse)
async def get_exam(
    exam_id: int,
    user: User | None = Depends(get_current_user_optional),
    db: AsyncSession = Depends(get_db_session),
    storage: ObjectStorage = Depends(_get_storage),
) -> ExamDetailResponse:
    detail = await get_exam_detail(
        db,
        exam_id=exam_id,
        user_id=user.id if user is not None else None,
        storage=storage,
    )
    if detail is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Exam not found")
    return detail


@router.put(
    "/api/v2/exams/{exam_id}/draft",
    response_model=ExamDraftView,
    dependencies=[Depends(rate_limit_dependency(bucket="exam_draft", auth_limit=90, anon_limit=10))],
)
async def put_exam_draft(
    exam_id: int,
    body: SaveExamDraftRequest,
    user: User = Depends(require_authenticated_user),
    db: AsyncSession = Depends(get_db_session),
) -> ExamDraftView:
    draft = await save_exam_draft(
        db,
        user_id=user.id,
        exam_id=exam_id,
        answers=body.answers,
        current_index=body.current_index,
    )
    if draft is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Exam not found")
    return draft


@router.post(
    "/api/v2/exams/{exam_id}/submit",
    response_model=ExamResultResponse,
    dependencies=[Depends(rate_limit_dependency(bucket="exam_submit", auth_limit=20, anon_limit=5))],
)
async def post_exam_submit(
    exam_id: int,
    body: SubmitExamRequest,
    user: User = Depends(require_authenticated_user),
    db: AsyncSession = Depends(get_db_session),
    storage: ObjectStorage = Depends(_get_storage),
) -> ExamResultResponse:
    result = await submit_exam(
        db,
        user=user,
        exam_id=exam_id,
        answers=body.answers,
        attempt_id=body.attempt_id,
        storage=storage,
    )
    if result is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Exam not found")
    return result

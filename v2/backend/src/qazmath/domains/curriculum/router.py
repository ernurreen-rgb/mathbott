"""HTTP routes for Curriculum browsing and Lesson item verification."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy.ext.asyncio import AsyncSession

from qazmath.core.limits import rate_limit_dependency
from qazmath.core.security import get_current_user_optional, get_db_session
from qazmath.core.storage import ObjectStorage
from qazmath.db.models.identity import User
from qazmath.domains.curriculum.schemas import (
    LessonCheckRequest,
    LessonCheckResponse,
    LessonDetailResponse,
    ModuleDetailResponse,
    ModuleListResponse,
)
from qazmath.domains.curriculum.service import (
    check_lesson_item_answer,
    get_lesson_detail,
    get_module_detail,
    list_modules,
)

router = APIRouter(tags=["curriculum"])


def _get_storage(request: Request) -> ObjectStorage:
    storage: ObjectStorage = request.app.state.storage
    return storage


@router.get("/api/v2/modules", response_model=ModuleListResponse)
async def get_modules(
    user: User | None = Depends(get_current_user_optional),
    db: AsyncSession = Depends(get_db_session),
) -> ModuleListResponse:
    return await list_modules(db, user_id=user.id if user is not None else None)


@router.get("/api/v2/modules/{module_id}", response_model=ModuleDetailResponse)
async def get_module(
    module_id: int,
    user: User | None = Depends(get_current_user_optional),
    db: AsyncSession = Depends(get_db_session),
) -> ModuleDetailResponse:
    detail = await get_module_detail(db, module_id=module_id, user_id=user.id if user is not None else None)
    if detail is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Module not found")
    return detail


@router.get("/api/v2/lessons/{lesson_id}", response_model=LessonDetailResponse)
async def get_lesson(
    lesson_id: int,
    user: User | None = Depends(get_current_user_optional),
    db: AsyncSession = Depends(get_db_session),
    storage: ObjectStorage = Depends(_get_storage),
) -> LessonDetailResponse:
    detail = await get_lesson_detail(
        db,
        lesson_id=lesson_id,
        user_id=user.id if user is not None else None,
        storage=storage,
    )
    if detail is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Lesson not found")
    return detail


@router.post(
    "/api/v2/lesson-items/{lesson_item_id}/check",
    response_model=LessonCheckResponse,
    dependencies=[Depends(rate_limit_dependency(bucket="lesson_check", auth_limit=60, anon_limit=20))],
)
async def check_lesson_item(
    lesson_item_id: int,
    body: LessonCheckRequest,
    user: User | None = Depends(get_current_user_optional),
    db: AsyncSession = Depends(get_db_session),
    storage: ObjectStorage = Depends(_get_storage),
) -> LessonCheckResponse:
    result = await check_lesson_item_answer(
        db,
        lesson_item_id=lesson_item_id,
        submitted_answer=body.submitted_answer,
        duration_ms=body.duration_ms,
        user=user,
        storage=storage,
    )
    if result is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Lesson item not found")
    return result

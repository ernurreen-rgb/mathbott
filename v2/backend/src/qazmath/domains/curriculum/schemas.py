"""Strict Pydantic v2 schemas for Curriculum browsing and Lesson item solving."""

from __future__ import annotations

from datetime import datetime
from typing import Any

from pydantic import BaseModel, Field, field_validator

from qazmath.core.limits import validate_submitted_answer
from qazmath.domains.learning.schemas import PublicItemView


class ModuleSummaryView(BaseModel):
    id: int
    name: str
    description: str | None = None
    icon: str | None = None
    sort_order: int
    sections_count: int = 0
    total_items: int = 0
    completed_items: int = 0
    progress_percent: int = Field(default=0, ge=0, le=100)


class ModuleListResponse(BaseModel):
    modules: list[ModuleSummaryView]


class MiniLessonSummaryView(BaseModel):
    id: int
    mini_index: int
    title: str | None = None
    sort_order: int
    total_items: int = 0
    completed_items: int = 0


class LessonSummaryView(BaseModel):
    id: int
    lesson_number: int | None = None
    title: str | None = None
    sort_order: int
    total_items: int = 0
    completed_items: int = 0
    mini_lessons: list[MiniLessonSummaryView] = Field(default_factory=list)


class SectionDetailView(BaseModel):
    id: int
    name: str
    description: str | None = None
    guide: str | None = None
    sort_order: int
    total_items: int = 0
    completed_items: int = 0
    lessons: list[LessonSummaryView] = Field(default_factory=list)


class ModuleDetailResponse(BaseModel):
    id: int
    name: str
    description: str | None = None
    icon: str | None = None
    total_items: int = 0
    completed_items: int = 0
    progress_percent: int = Field(default=0, ge=0, le=100)
    sections: list[SectionDetailView] = Field(default_factory=list)


class LessonItemView(BaseModel):
    lesson_item_id: int
    sort_order: int
    status: str = "not_started"
    completed_at: datetime | None = None
    prompt: PublicItemView


class MiniLessonDetailView(BaseModel):
    id: int
    mini_index: int
    title: str | None = None
    sort_order: int
    items: list[LessonItemView] = Field(default_factory=list)


class LessonDetailResponse(BaseModel):
    id: int
    module_id: int
    module_name: str
    section_id: int
    section_name: str
    lesson_number: int | None = None
    title: str | None = None
    mini_lessons: list[MiniLessonDetailView] = Field(default_factory=list)


class LessonCheckRequest(BaseModel):
    submitted_answer: Any
    duration_ms: int | None = Field(default=None, ge=0, le=3_600_000)

    @field_validator("submitted_answer")
    @classmethod
    def _validate_answer(cls, value: Any) -> Any:
        return validate_submitted_answer(value)


class LessonCheckResponse(BaseModel):
    lesson_item_id: int
    is_correct: bool
    reason: str
    status: str
    solution_image_url: str | None = None
    streak: int | None = None
    total_solved: int | None = None
    first_time_solved: bool = False

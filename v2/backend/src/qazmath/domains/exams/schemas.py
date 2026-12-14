"""Strict Pydantic v2 schemas for UNT/ENT Exam Simulator endpoints."""

from __future__ import annotations

from datetime import datetime
from typing import Any

from pydantic import BaseModel, Field, field_validator

from qazmath.core.limits import validate_exam_answers_map
from qazmath.domains.learning.schemas import PublicItemView


class ExamFolderView(BaseModel):
    id: int
    parent_id: int | None = None
    name: str
    sort_order: int


class ExamTemplateSummaryView(BaseModel):
    id: int
    folder_id: int | None = None
    title: str
    description: str | None = None
    sort_order: int
    expected_items_count: int
    actual_items_count: int = 0
    has_draft: bool = False
    attempts_count: int = 0
    best_score: float | None = None
    best_max_score: float | None = None
    best_percentage: float | None = None


class ExamCatalogResponse(BaseModel):
    folders: list[ExamFolderView]
    exams: list[ExamTemplateSummaryView]


class ExamSlotView(BaseModel):
    slot_id: int
    position: int
    max_score: float
    prompt: PublicItemView


class ExamDraftView(BaseModel):
    exam_id: int
    answers: dict[str, Any] = Field(default_factory=dict)
    current_index: int = 0
    updated_at: datetime


class ExamDetailResponse(BaseModel):
    id: int
    title: str
    description: str | None = None
    expected_items_count: int
    slots: list[ExamSlotView]
    draft: ExamDraftView | None = None


class SaveExamDraftRequest(BaseModel):
    answers: dict[str, Any] = Field(default_factory=dict)
    current_index: int = Field(default=0, ge=0)

    @field_validator("answers")
    @classmethod
    def _validate_answers(cls, value: dict[str, Any]) -> dict[str, Any]:
        return validate_exam_answers_map(value)


class SubmitExamRequest(BaseModel):
    answers: dict[str, Any] = Field(default_factory=dict)
    attempt_id: str | None = Field(default=None, min_length=1, max_length=128)

    @field_validator("answers")
    @classmethod
    def _validate_answers(cls, value: dict[str, Any]) -> dict[str, Any]:
        return validate_exam_answers_map(value)


class GradedExamSlotView(BaseModel):
    slot_id: int
    position: int
    item_id: int
    submitted_answer: Any = None
    expected_answer: Any = None
    is_correct: bool
    score: float
    max_score: float
    reason: str
    solution_image_url: str | None = None
    text: str
    topic_names: list[str] = Field(default_factory=list)


class ExamResultResponse(BaseModel):
    id: int
    exam_id: int
    exam_title: str
    score: float
    max_score: float
    percentage: float
    completed_at: datetime
    attempt_id: str | None = None
    items: list[GradedExamSlotView] = Field(default_factory=list)
    streak: int | None = None
    total_solved: int | None = None


class ExamHistoryItemView(BaseModel):
    id: int
    exam_id: int
    exam_title: str
    score: float
    max_score: float
    percentage: float
    completed_at: datetime


class ExamHistoryResponse(BaseModel):
    attempts: list[ExamHistoryItemView]

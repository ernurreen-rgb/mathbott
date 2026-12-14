"""Strict Pydantic v2 schemas for Student Learning, Mastery Map, FSRS Review, Reports, and Announcements."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator

from qazmath.core.limits import validate_submitted_answer
from qazmath.db.models.enums import AnswerMode, AttemptContext, DifficultyLevel, ItemKind, ReviewStatus


class OptionView(BaseModel):
    label: str
    text: str


class SubquestionView(BaseModel):
    """Sanitized matching subquestion — NEVER exposes the `correct` answer key."""

    text: str


class PublicItemView(BaseModel):
    """Student-safe item projection (zero answer_key leakage)."""

    item_id: int
    variant_id: int | None = None
    kind: ItemKind
    answer_mode: AnswerMode
    difficulty: DifficultyLevel
    text: str
    text_scale: str = "md"
    options: list[OptionView] = Field(default_factory=list)
    subquestions: list[SubquestionView] = Field(default_factory=list)
    context_text: str | None = None
    context_title: str | None = None
    image_url: str | None = None
    solution_image_url: str | None = None
    is_quant_comp: bool = False
    topic_names: list[str] = Field(default_factory=list)


class TopicMasteryNode(BaseModel):
    topic_id: int
    parent_id: int | None = None
    name: str
    path: str
    attempts_total: int = 0
    first_try_total: int = 0
    first_try_correct: int = 0
    mastery_score: int = Field(ge=0, le=100)
    weak_items_count: int = 0
    last_practiced_at: datetime | None = None


class MasteryMapResponse(BaseModel):
    overall_score: int = Field(ge=0, le=100)
    topics_practiced: int
    weak_topics_count: int
    due_reviews_count: int
    topics: list[TopicMasteryNode]


class ReviewQueueEntryView(BaseModel):
    queue_id: int
    item_id: int
    variant_id: int | None = None
    source_context: AttemptContext
    source_ref_id: int
    status: ReviewStatus
    stability_days: float
    repetitions: int
    next_review_at: datetime | None = None
    prompt: PublicItemView


class ReviewQueueResponse(BaseModel):
    due_count: int
    total_active: int
    items: list[ReviewQueueEntryView]


class ReviewSubmitRequest(BaseModel):
    submitted_answer: Any
    variant_id: int | None = None
    duration_ms: int | None = Field(default=None, ge=0, le=3_600_000)

    @field_validator("submitted_answer")
    @classmethod
    def _validate_answer(cls, value: Any) -> Any:
        return validate_submitted_answer(value)


class ReviewSubmitResponse(BaseModel):
    queue_id: int
    is_correct: bool
    reason: str
    new_status: ReviewStatus
    stability_days: float
    repetitions: int
    next_review_at: datetime | None = None
    solution_image_url: str | None = None
    streak: int
    total_solved: int


class CreateReportRequest(BaseModel):
    surface: Literal["lesson", "exam", "quiz", "bank"]
    item_id: int | None = None
    context_ref_id: int | None = None
    message: str = Field(min_length=3, max_length=1000)


class ReportCreatedResponse(BaseModel):
    id: int
    status: str = "pending"
    created_at: datetime


class ActiveAnnouncementView(BaseModel):
    id: int
    title: str
    body: str
    link_path: str | None = None
    created_at: datetime


class ActiveAnnouncementResponse(BaseModel):
    announcement: ActiveAnnouncementView | None = None


class DismissAnnouncementResponse(BaseModel):
    ok: bool = True


class StudentDashboardResponse(BaseModel):
    streak: int
    total_solved: int
    due_reviews_count: int
    overall_mastery_score: int
    topics_practiced: int
    weak_topics: list[TopicMasteryNode]
    exams_completed: int
    active_announcement: ActiveAnnouncementView | None = None

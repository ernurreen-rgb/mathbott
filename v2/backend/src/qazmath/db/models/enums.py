"""Domain PostgreSQL enum definitions shared across ORM models and schemas."""

from __future__ import annotations

from enum import StrEnum


class AdminRole(StrEnum):
    SUPER_ADMIN = "super_admin"
    CONTENT_EDITOR = "content_editor"
    REVIEWER = "reviewer"


class UiLocale(StrEnum):
    KK = "kk"
    RU = "ru"


class ItemKind(StrEnum):
    MATH_INPUT = "math_input"
    MCQ_SINGLE = "mcq_single"
    MCQ_MULTI = "mcq_multi"
    MATCHING = "matching"
    TRUE_FALSE = "true_false"
    CONTEXT_GROUP = "context_group"


class ItemScope(StrEnum):
    BANK = "bank"
    QUIZ_CUSTOM = "quiz_custom"


class ItemStatus(StrEnum):
    DRAFT = "draft"
    IN_REVIEW = "in_review"
    PUBLISHED = "published"
    ARCHIVED = "archived"


class AnswerMode(StrEnum):
    CHOICES = "choices"
    WRITTEN = "written"


class DifficultyLevel(StrEnum):
    A = "A"
    B = "B"
    C = "C"


class AttemptContext(StrEnum):
    LESSON = "lesson"
    EXAM = "exam"
    QUIZ_LIVE = "quiz_live"
    QUIZ_SOLO = "quiz_solo"
    REVIEW = "review"


class QuizSessionStatus(StrEnum):
    LOBBY = "lobby"
    IN_PROGRESS = "in_progress"
    FINISHED = "finished"


class ReviewStatus(StrEnum):
    PENDING = "pending"
    RESOLVED = "resolved"
    WEAK = "weak"
    SCHEDULED = "scheduled"

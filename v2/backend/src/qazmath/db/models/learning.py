"""Unified learning ledger (`attempts`), student mastery map, FSRS review queue, and reports."""

from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    Enum,
    Float,
    ForeignKey,
    Identity,
    Index,
    Integer,
    Numeric,
    SmallInteger,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import ARRAY, JSONB
from sqlalchemy.orm import Mapped, mapped_column

from qazmath.db.base import Base
from qazmath.db.models.enums import AttemptContext, ReviewStatus


class Attempt(Base):
    """Single append-only answer ledger across lessons, exams, quizzes, and mistake review."""

    __tablename__ = "attempts"
    __table_args__ = (
        Index(
            "ix_attempts_user_item_created",
            "user_id",
            "item_id",
            "created_at",
            postgresql_where=text("user_id IS NOT NULL"),
        ),
        Index("ix_attempts_context", "context_type", "context_id"),
        Index("ix_attempts_created_at", "created_at"),
        Index("ix_attempts_item_created", "item_id", "created_at"),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=False), primary_key=True)
    user_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="CASCADE"), nullable=True
    )
    item_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("items.id", ondelete="SET NULL"), nullable=True
    )
    variant_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("item_variants.id", ondelete="SET NULL"), nullable=True
    )
    context_type: Mapped[AttemptContext] = mapped_column(
        Enum(AttemptContext, name="attempt_context", values_callable=lambda e: [m.value for m in e]),
        nullable=False,
    )
    context_id: Mapped[int] = mapped_column(BigInteger, nullable=False)
    participant_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("quiz_participants.id", ondelete="CASCADE"), nullable=True
    )
    submitted_answer: Mapped[Any] = mapped_column(JSONB, nullable=False)
    is_correct: Mapped[bool] = mapped_column(Boolean, nullable=False)
    score: Mapped[Decimal] = mapped_column(Numeric(6, 2), nullable=False, default=Decimal("0"))
    max_score: Mapped[Decimal] = mapped_column(Numeric(6, 2), nullable=False, default=Decimal("1"))
    duration_ms: Mapped[int | None] = mapped_column(Integer, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class UserTopicMastery(Base):
    """Per-student, per-topic mastery projection powering the Student Mastery Map (/mastery)."""

    __tablename__ = "user_topic_mastery"
    __table_args__ = (
        CheckConstraint("mastery_score BETWEEN 0 AND 100", name="mastery_range"),
        Index("ix_user_topic_mastery_weak", "user_id", "mastery_score"),
    )

    user_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    topic_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("topics.id", ondelete="CASCADE"), primary_key=True
    )
    attempts_total: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    first_try_total: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    first_try_correct: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    mastery_score: Mapped[int] = mapped_column(SmallInteger, nullable=False, default=0, server_default="0")
    weak_items_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    last_practiced_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class ReviewQueue(Base):
    """Unified mistake review & FSRS spaced-repetition queue (lessons + exams + quizzes)."""

    __tablename__ = "review_queue"
    __table_args__ = (
        UniqueConstraint("user_id", "item_id", "source_context", "source_ref_id"),
        Index(
            "ix_review_queue_due",
            "user_id",
            "next_review_at",
            postgresql_where=text("status IN ('pending', 'weak', 'scheduled')"),
        ),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=False), primary_key=True)
    user_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    item_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("items.id", ondelete="CASCADE"), nullable=False
    )
    source_context: Mapped[AttemptContext] = mapped_column(
        Enum(AttemptContext, name="attempt_context", values_callable=lambda e: [m.value for m in e]),
        nullable=False,
    )
    source_ref_id: Mapped[int] = mapped_column(BigInteger, nullable=False)
    status: Mapped[ReviewStatus] = mapped_column(
        Enum(ReviewStatus, name="review_status", values_callable=lambda e: [m.value for m in e]),
        nullable=False,
        default=ReviewStatus.PENDING,
        server_default=ReviewStatus.PENDING.value,
    )
    tried_variant_ids: Mapped[list[int]] = mapped_column(
        ARRAY(BigInteger), nullable=False, default=list, server_default="{}"
    )
    stability_days: Mapped[float] = mapped_column(Float, nullable=False, default=1.0, server_default="1.0")
    # FSRS-4.5 difficulty; the default is the difficulty of a card first rated Again (w4 + 2 * w5).
    difficulty: Mapped[float] = mapped_column(Float, nullable=False, default=7.6214, server_default="7.6214")
    repetitions: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    next_review_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )


class ItemReport(Base):
    """Unified moderation queue replacing separate `reports` and `trial_test_reports` tables."""

    __tablename__ = "item_reports"
    __table_args__ = (
        CheckConstraint("surface IN ('lesson', 'exam', 'quiz', 'bank')", name="surface_valid"),
        CheckConstraint("status IN ('pending', 'resolved', 'dismissed')", name="status_valid"),
        Index("ix_item_reports_status_created", "status", "created_at"),
        Index("ix_item_reports_user_created", "user_id", "created_at"),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=False), primary_key=True)
    surface: Mapped[str] = mapped_column(Text, nullable=False)
    user_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    item_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("items.id", ondelete="SET NULL"), nullable=True
    )
    context_ref_id: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    message: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(Text, nullable=False, default="pending", server_default="pending")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    resolved_by: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

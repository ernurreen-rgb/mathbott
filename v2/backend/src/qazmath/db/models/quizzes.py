"""Quiz models unified with canonical `items` and partial-unique active PINs."""

from __future__ import annotations

from datetime import datetime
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
    SmallInteger,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from qazmath.db.base import Base
from qazmath.db.models.enums import QuizSessionStatus


class Quiz(Base):
    __tablename__ = "quizzes"
    __table_args__ = (
        CheckConstraint("grade IS NULL OR grade BETWEEN 1 AND 11", name="grade_range"),
        Index("ix_quizzes_public_created", "is_public", "created_at"),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=False), primary_key=True)
    title: Mapped[str] = mapped_column(Text, nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False, default="", server_default="")
    cover_image_key: Mapped[str | None] = mapped_column(Text, nullable=True)
    grade: Mapped[int | None] = mapped_column(SmallInteger, nullable=True)
    topic_label: Mapped[str] = mapped_column(Text, nullable=False, default="", server_default="")
    created_by: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    is_public: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True, server_default="true")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )


class QuizItem(Base):
    """Links a quiz directly to a canonical `items` row (bank or quiz_custom)."""

    __tablename__ = "quiz_items"
    __table_args__ = (Index("ix_quiz_items_quiz_sort", "quiz_id", "sort_order", "id"),)

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=False), primary_key=True)
    quiz_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("quizzes.id", ondelete="CASCADE"), nullable=False
    )
    item_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("items.id", ondelete="RESTRICT"), nullable=False
    )
    time_limit_seconds: Mapped[int] = mapped_column(Integer, nullable=False, default=30, server_default="30")
    points: Mapped[int] = mapped_column(Integer, nullable=False, default=1000, server_default="1000")
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    explanation: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class QuizSession(Base):
    __tablename__ = "quiz_sessions"
    __table_args__ = (
        CheckConstraint("mode IN ('teacher_paced', 'self_paced', 'solo')", name="mode_valid"),
        CheckConstraint(
            "(mode = 'solo' AND pin_code IS NULL) OR (mode <> 'solo')",
            name="solo_has_no_pin",
        ),
        Index(
            "uq_quiz_sessions_active_pin",
            "pin_code",
            unique=True,
            postgresql_where=text("pin_code IS NOT NULL AND status IN ('lobby', 'in_progress')"),
        ),
        Index("ix_quiz_sessions_quiz_created", "quiz_id", "created_at"),
        Index("ix_quiz_sessions_host_created", "host_id", "created_at"),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=False), primary_key=True)
    quiz_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("quizzes.id", ondelete="CASCADE"), nullable=False
    )
    host_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    mode: Mapped[str] = mapped_column(Text, nullable=False, default="self_paced", server_default="self_paced")
    pin_code: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[QuizSessionStatus] = mapped_column(
        Enum(QuizSessionStatus, name="quiz_session_status", values_callable=lambda e: [m.value for m in e]),
        nullable=False,
        default=QuizSessionStatus.LOBBY,
        server_default=QuizSessionStatus.LOBBY.value,
    )
    settings: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict, server_default="{}")
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class QuizSessionItem(Base):
    """Frozen question snapshot for an active/completed quiz session."""

    __tablename__ = "quiz_session_items"
    __table_args__ = (UniqueConstraint("session_id", "position"),)

    session_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("quiz_sessions.id", ondelete="CASCADE"), primary_key=True
    )
    quiz_item_id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    item_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("items.id", ondelete="SET NULL"), nullable=True
    )
    position: Mapped[int] = mapped_column(Integer, nullable=False)
    snapshot: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)


class QuizParticipant(Base):
    __tablename__ = "quiz_participants"
    __table_args__ = (
        UniqueConstraint("session_id", "nickname"),
        Index("ix_quiz_participants_user_id", "user_id"),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=False), primary_key=True)
    session_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("quiz_sessions.id", ondelete="CASCADE"), nullable=False
    )
    user_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    nickname: Mapped[str] = mapped_column(Text, nullable=False)
    avatar_color: Mapped[str] = mapped_column(
        Text, nullable=False, default="#2563eb", server_default="#2563eb"
    )
    score: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    streak: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    correct_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    total_answered: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    is_finished: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default="false")
    token_hash: Mapped[str | None] = mapped_column(Text, nullable=True)
    current_question_index: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    question_started_at: Mapped[float | None] = mapped_column(Float, nullable=True)
    question_order: Mapped[list[int] | None] = mapped_column(JSONB, nullable=True)
    joined_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    last_active_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

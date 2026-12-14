"""Canonical Problem Bank models: topics (ltree), sources, items, versions, variants (twins)."""

from __future__ import annotations

from datetime import datetime
from typing import Any

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    Enum,
    ForeignKey,
    Identity,
    Index,
    Integer,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from qazmath.db.base import Base
from qazmath.db.models.enums import AnswerMode, DifficultyLevel, ItemKind, ItemScope, ItemStatus
from qazmath.db.types import LTREE


class Topic(Base):
    __tablename__ = "topics"
    __table_args__ = (
        CheckConstraint("parent_id IS NULL OR parent_id <> id", name="no_self_parent"),
        Index("ix_topics_parent_id", "parent_id"),
        Index("ix_topics_path_gist", "path", postgresql_using="gist"),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=False), primary_key=True)
    parent_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("topics.id", ondelete="RESTRICT"), nullable=True
    )
    name: Mapped[str] = mapped_column(Text, nullable=False)
    name_norm: Mapped[str] = mapped_column(Text, nullable=False, unique=True)
    path: Mapped[str] = mapped_column(LTREE(), nullable=False)


class Source(Base):
    __tablename__ = "sources"

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=False), primary_key=True)
    name: Mapped[str] = mapped_column(Text, nullable=False)
    name_norm: Mapped[str] = mapped_column(Text, nullable=False, unique=True)


class Item(Base):
    __tablename__ = "items"
    __table_args__ = (
        CheckConstraint("text_scale IN ('sm', 'md', 'lg')", name="text_scale_valid"),
        CheckConstraint("current_version >= 1", name="version_positive"),
        Index(
            "ix_items_active_bank",
            "difficulty",
            "kind",
            "id",
            postgresql_where=text("deleted_at IS NULL AND scope = 'bank'"),
        ),
        Index(
            "ix_items_text_trgm",
            "text",
            postgresql_using="gin",
            postgresql_ops={"text": "gin_trgm_ops"},
            postgresql_where=text("deleted_at IS NULL AND scope = 'bank'"),
        ),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=False), primary_key=True)
    scope: Mapped[ItemScope] = mapped_column(
        Enum(ItemScope, name="item_scope", values_callable=lambda e: [m.value for m in e]),
        nullable=False,
        default=ItemScope.BANK,
        server_default=ItemScope.BANK.value,
    )
    status: Mapped[ItemStatus] = mapped_column(
        Enum(ItemStatus, name="item_status", values_callable=lambda e: [m.value for m in e]),
        nullable=False,
        default=ItemStatus.PUBLISHED,
        server_default=ItemStatus.PUBLISHED.value,
    )
    kind: Mapped[ItemKind] = mapped_column(
        Enum(ItemKind, name="item_kind", values_callable=lambda e: [m.value for m in e]),
        nullable=False,
        default=ItemKind.MATH_INPUT,
        server_default=ItemKind.MATH_INPUT.value,
    )
    answer_mode: Mapped[AnswerMode] = mapped_column(
        Enum(AnswerMode, name="answer_mode", values_callable=lambda e: [m.value for m in e]),
        nullable=False,
        default=AnswerMode.CHOICES,
        server_default=AnswerMode.CHOICES.value,
    )
    difficulty: Mapped[DifficultyLevel] = mapped_column(
        Enum(DifficultyLevel, name="difficulty_level", values_callable=lambda e: [m.value for m in e]),
        nullable=False,
        default=DifficultyLevel.B,
        server_default=DifficultyLevel.B.value,
    )
    text: Mapped[str] = mapped_column(Text, nullable=False, default="", server_default="")
    text_scale: Mapped[str] = mapped_column(Text, nullable=False, default="md", server_default="md")
    payload: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict, server_default="{}")
    answer_key: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, default=dict, server_default="{}"
    )
    image_key: Mapped[str | None] = mapped_column(Text, nullable=True)
    solution_image_key: Mapped[str | None] = mapped_column(Text, nullable=True)
    current_version: Mapped[int] = mapped_column(Integer, nullable=False, default=1, server_default="1")
    is_quant_comp: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    created_by: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class ItemVersion(Base):
    __tablename__ = "item_versions"
    __table_args__ = (UniqueConstraint("item_id", "version_no"),)

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=False), primary_key=True)
    item_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("items.id", ondelete="CASCADE"), nullable=False
    )
    version_no: Mapped[int] = mapped_column(Integer, nullable=False)
    event_type: Mapped[str] = mapped_column(Text, nullable=False)
    source: Mapped[str | None] = mapped_column(Text, nullable=True)
    actor_user_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    rollback_from_version: Mapped[int | None] = mapped_column(Integer, nullable=True)
    changed_fields: Mapped[list[str]] = mapped_column(
        JSONB, nullable=False, default=list, server_default="[]"
    )
    snapshot: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class ItemVariant(Base):
    """Number-only twin tasks stored separately from primary bank items."""

    __tablename__ = "item_variants"
    __table_args__ = (
        CheckConstraint("status IN ('draft', 'approved')", name="variant_status_valid"),
        CheckConstraint("origin IN ('manual', 'ai')", name="variant_origin_valid"),
        CheckConstraint(
            "ai_check_status IS NULL OR ai_check_status IN ('match', 'mismatch', 'error')",
            name="ai_check_status_valid",
        ),
        Index("ix_item_variants_parent_order", "parent_item_id", "status", "sort_order", "id"),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=False), primary_key=True)
    parent_item_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("items.id", ondelete="CASCADE"), nullable=False
    )
    legacy_bank_id: Mapped[int | None] = mapped_column(BigInteger, nullable=True, unique=True)
    status: Mapped[str] = mapped_column(Text, nullable=False, default="approved", server_default="approved")
    origin: Mapped[str] = mapped_column(Text, nullable=False, default="manual", server_default="manual")
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    text: Mapped[str] = mapped_column(Text, nullable=False)
    text_scale: Mapped[str] = mapped_column(Text, nullable=False, default="md", server_default="md")
    payload: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict, server_default="{}")
    answer_key: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, default=dict, server_default="{}"
    )
    image_key: Mapped[str | None] = mapped_column(Text, nullable=True)
    solution_image_key: Mapped[str | None] = mapped_column(Text, nullable=True)
    ai_model: Mapped[str | None] = mapped_column(Text, nullable=True)
    ai_check_status: Mapped[str | None] = mapped_column(Text, nullable=True)
    ai_check_answer: Mapped[str | None] = mapped_column(Text, nullable=True)
    ai_checked_version: Mapped[int | None] = mapped_column(Integer, nullable=True)
    ai_checked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_by: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class ItemTopic(Base):
    __tablename__ = "item_topics"
    __table_args__ = (Index("ix_item_topics_topic_item", "topic_id", "item_id"),)

    item_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("items.id", ondelete="CASCADE"), primary_key=True
    )
    topic_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("topics.id", ondelete="CASCADE"), primary_key=True
    )


class ItemSource(Base):
    __tablename__ = "item_sources"
    __table_args__ = (Index("ix_item_sources_source_item", "source_id", "item_id"),)

    item_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("items.id", ondelete="CASCADE"), primary_key=True
    )
    source_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("sources.id", ondelete="CASCADE"), primary_key=True
    )

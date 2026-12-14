"""Task Builder / Constructor models with relational `collection_items` FK."""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Identity,
    Index,
    Integer,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from qazmath.db.base import Base


class Collection(Base):
    __tablename__ = "collections"
    __table_args__ = (
        CheckConstraint("char_length(title) BETWEEN 1 AND 120", name="title_length"),
        CheckConstraint("char_length(header_text) <= 120", name="header_length"),
        CheckConstraint("char_length(pptx_font) BETWEEN 1 AND 64", name="pptx_font_length"),
        Index(
            "ix_collections_live_user",
            "user_id",
            "updated_at",
            "id",
            postgresql_where=text("deleted_at IS NULL"),
        ),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=False), primary_key=True)
    user_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    title: Mapped[str] = mapped_column(Text, nullable=False)
    header_text: Mapped[str] = mapped_column(Text, nullable=False, default="", server_default="")
    pptx_font: Mapped[str] = mapped_column(
        Text, nullable=False, default="JUZ40 FONTS", server_default="JUZ40 FONTS"
    )
    title_image_key: Mapped[str | None] = mapped_column(Text, nullable=True)
    background_image_key: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class CollectionItem(Base):
    """Normalized relational mapping replacing V1 `task_collections.task_ids JSONB`."""

    __tablename__ = "collection_items"
    __table_args__ = (
        CheckConstraint("position >= 0", name="position_non_negative"),
        UniqueConstraint("collection_id", "position"),
        Index("ix_collection_items_item_id", "item_id"),
    )

    collection_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("collections.id", ondelete="CASCADE"), primary_key=True
    )
    item_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("items.id", ondelete="CASCADE"), primary_key=True
    )
    position: Mapped[int] = mapped_column(Integer, nullable=False)


class CollectionDownload(Base):
    __tablename__ = "collection_downloads"
    __table_args__ = (
        CheckConstraint("format IN ('pdf', 'pptx')", name="format_valid"),
        CheckConstraint("item_count >= 0", name="item_count_non_negative"),
        Index("ix_collection_downloads_created", "created_at", "id"),
        Index("ix_collection_downloads_user", "user_id", "created_at"),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=False), primary_key=True)
    collection_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("collections.id", ondelete="SET NULL"), nullable=True
    )
    collection_title: Mapped[str] = mapped_column(Text, nullable=False, default="", server_default="")
    user_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    format: Mapped[str] = mapped_column(Text, nullable=False)
    include_answers: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default="true"
    )
    item_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

"""Platform-wide announcements and dismissal tracking."""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Identity,
    Index,
    Integer,
    Text,
    func,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from qazmath.db.base import Base


class Announcement(Base):
    __tablename__ = "announcements"
    __table_args__ = (
        CheckConstraint("char_length(title) BETWEEN 1 AND 80", name="title_length"),
        CheckConstraint("char_length(body) BETWEEN 1 AND 300", name="body_length"),
        CheckConstraint(
            "link_path IS NULL OR (char_length(link_path) BETWEEN 1 AND 200 AND left(link_path, 1) = '/')",
            name="link_path_valid",
        ),
        CheckConstraint(
            "push_status IN ('none', 'disabled', 'sending', 'partial', 'done')", name="push_status"
        ),
        Index("ix_announcements_active", "id", postgresql_where=text("ended_at IS NULL")),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=False), primary_key=True)
    title: Mapped[str] = mapped_column(Text, nullable=False)
    body: Mapped[str] = mapped_column(Text, nullable=False)
    link_path: Mapped[str | None] = mapped_column(Text, nullable=True)
    client_request_id: Mapped[str] = mapped_column(Text, nullable=False, unique=True)
    created_by: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    ended_by: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    ended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    push_status: Mapped[str] = mapped_column(Text, nullable=False, default="none", server_default="none")
    push_cursor: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0, server_default="0")
    push_sent: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    push_failed: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    push_removed: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    push_started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    push_updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    push_finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class AnnouncementDismissal(Base):
    __tablename__ = "announcement_dismissals"
    __table_args__ = (Index("ix_announcement_dismissals_user", "user_id"),)

    announcement_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("announcements.id", ondelete="CASCADE"), primary_key=True
    )
    user_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    dismissed_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

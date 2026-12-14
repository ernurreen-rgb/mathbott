"""Identity domain service: OAuth user upsert, RBAC bootstrap, profile updates, safe redirects."""

from __future__ import annotations

from datetime import UTC, datetime
from urllib.parse import urlsplit

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from qazmath.core.config import Settings
from qazmath.db.models.enums import AdminRole, UiLocale
from qazmath.db.models.identity import User


def sanitize_next_path(raw_next: str | None) -> str:
    """Guarantee post-login redirect stays strictly relative to the single origin."""
    if not raw_next:
        return "/"
    candidate = raw_next.strip()
    if not candidate.startswith("/") or candidate.startswith("//") or "\\" in candidate:
        return "/"
    parsed = urlsplit(candidate)
    if parsed.scheme or parsed.netloc:
        return "/"
    return candidate


async def upsert_user_by_email(
    db: AsyncSession,
    *,
    email: str,
    nickname: str | None,
    settings: Settings,
    explicit_role: AdminRole | None = None,
) -> User:
    """Create or fetch a user case-insensitively and apply `ADMIN_EMAIL` bootstrap when configured."""
    normalized_email = email.strip().lower()
    now = datetime.now(UTC)

    stmt = select(User).where(func.lower(User.email) == normalized_email)
    result = await db.execute(stmt)
    user = result.scalar_one_or_none()

    bootstrap_super_admin = bool(settings.admin_email and normalized_email == settings.admin_email)

    if user is None:
        role = explicit_role
        if bootstrap_super_admin:
            role = AdminRole.SUPER_ADMIN
        clean_nick = (nickname or "").strip()[:40] or None
        user = User(
            email=normalized_email,
            nickname=clean_nick,
            admin_role=role,
            last_active_at=now,
        )
        db.add(user)
        await db.flush()
        await db.refresh(user)
        return user

    if bootstrap_super_admin and user.admin_role != AdminRole.SUPER_ADMIN:
        user.admin_role = AdminRole.SUPER_ADMIN
    elif explicit_role is not None and not settings.is_production:
        user.admin_role = explicit_role

    if not user.nickname and nickname:
        user.nickname = nickname.strip()[:40] or None
    user.last_active_at = now
    await db.flush()
    await db.refresh(user)
    return user


async def update_user_nickname(db: AsyncSession, user: User, nickname: str) -> User:
    cleaned = nickname.strip()
    if not cleaned or len(cleaned) > 40:
        raise ValueError("Nickname must be 1 to 40 non-whitespace characters")
    user.nickname = cleaned
    await db.flush()
    await db.refresh(user)
    return user


async def update_user_locale(db: AsyncSession, user: User, locale: UiLocale) -> User:
    user.locale = locale
    await db.flush()
    await db.refresh(user)
    return user

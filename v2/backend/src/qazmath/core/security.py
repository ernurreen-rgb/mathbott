"""Single-origin HostOnly Redis sessions, HMAC cookie signing, Same-Origin CSRF, and RBAC."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import secrets
from collections.abc import AsyncIterator, Awaitable, Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Annotated
from urllib.parse import urlsplit

from fastapi import Depends, HTTPException, Request, Response, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.responses import JSONResponse
from starlette.types import ASGIApp

from qazmath.core.config import Settings
from qazmath.core.redis import AsyncKVStore
from qazmath.db.models.enums import AdminRole
from qazmath.db.models.identity import User

_SESSION_KEY_PREFIX = "qm:sess:"
_USER_SESSIONS_PREFIX = "qm:user_sess:"
_MUTATING_METHODS = frozenset({"POST", "PUT", "PATCH", "DELETE"})


@dataclass(frozen=True, slots=True)
class SessionData:
    session_id: str
    user_id: int
    email: str
    admin_role: AdminRole | None


def sign_session_id(session_id: str, secret: str) -> str:
    """Produce a URL-safe HMAC-SHA256 signed session cookie token `<sid>.<sig>`."""
    mac = hmac.new(secret.encode("utf-8"), session_id.encode("utf-8"), hashlib.sha256).digest()
    sig = base64.urlsafe_b64encode(mac).decode("ascii").rstrip("=")
    return f"{session_id}.{sig}"


def verify_session_token(token: str | None, secret: str) -> str | None:
    """Verify cookie signature in constant time and return `session_id` (or None)."""
    if not token or "." not in token or not secret:
        return None
    parts = token.split(".", 1)
    if len(parts) != 2:
        return None
    session_id, provided_sig = parts
    if not session_id or not provided_sig or len(session_id) > 96:
        return None
    expected = sign_session_id(session_id, secret).split(".", 1)[1]
    if not hmac.compare_digest(provided_sig, expected):
        return None
    return session_id


class SessionManager:
    """Redis-backed server-side sessions with instant single-session and per-user revocation."""

    def __init__(self, store: AsyncKVStore, settings: Settings) -> None:
        self.store = store
        self.settings = settings

    async def create_session(self, user: User) -> str:
        """Persist a new session in Redis and return the signed HostOnly cookie token."""
        session_id = secrets.token_urlsafe(32)
        payload = json.dumps(
            {
                "user_id": user.id,
                "email": user.email,
                "admin_role": user.admin_role.value if user.admin_role else None,
                "created_at": datetime.now(UTC).isoformat(),
            }
        )
        ttl = self.settings.session_ttl_seconds
        await self.store.set(f"{_SESSION_KEY_PREFIX}{session_id}", payload, ex=ttl)
        user_set_key = f"{_USER_SESSIONS_PREFIX}{user.id}"
        await self.store.sadd(user_set_key, session_id)
        await self.store.expire(user_set_key, ttl)
        return sign_session_id(session_id, self.settings.session_secret)

    async def get_session(self, token: str | None) -> SessionData | None:
        session_id = verify_session_token(token, self.settings.session_secret)
        if session_id is None:
            return None
        raw = await self.store.get(f"{_SESSION_KEY_PREFIX}{session_id}")
        if not raw:
            return None
        try:
            data = json.loads(raw)
            role_raw = data.get("admin_role")
            role = AdminRole(role_raw) if role_raw else None
            return SessionData(
                session_id=session_id,
                user_id=int(data["user_id"]),
                email=str(data["email"]),
                admin_role=role,
            )
        except (ValueError, KeyError, TypeError):
            return None

    async def revoke_session(self, token: str | None) -> None:
        session_id = verify_session_token(token, self.settings.session_secret)
        if session_id is None:
            return
        raw = await self.store.getdel(f"{_SESSION_KEY_PREFIX}{session_id}")
        if raw:
            try:
                user_id = int(json.loads(raw)["user_id"])
                await self.store.srem(f"{_USER_SESSIONS_PREFIX}{user_id}", session_id)
            except (ValueError, KeyError, TypeError):
                pass

    async def revoke_all_user_sessions(self, user_id: int) -> int:
        """Instantly revoke every active session belonging to `user_id` (ban / role change)."""
        user_set_key = f"{_USER_SESSIONS_PREFIX}{user_id}"
        session_ids = await self.store.smembers(user_set_key)
        keys = [f"{_SESSION_KEY_PREFIX}{sid}" for sid in session_ids]
        deleted = (
            await self.store.delete(*keys, user_set_key) if keys else await self.store.delete(user_set_key)
        )
        return deleted


def set_session_cookie(response: Response, token: str, settings: Settings) -> None:
    """Attach `HostOnly` session cookie (NO `Domain=` attribute for single-origin Caddy hosting)."""
    response.set_cookie(
        key=settings.session_cookie_name,
        value=token,
        max_age=settings.session_ttl_seconds,
        path="/",
        secure=settings.cookie_secure,
        httponly=True,
        samesite="lax",
    )


def clear_session_cookie(response: Response, settings: Settings) -> None:
    response.delete_cookie(
        key=settings.session_cookie_name,
        path="/",
        secure=settings.cookie_secure,
        httponly=True,
        samesite="lax",
    )


class SameOriginCsrfMiddleware(BaseHTTPMiddleware):
    """Enforce Same-Origin Origin/Sec-Fetch-Site checks on mutating API calls carrying session cookies."""

    def __init__(self, app: ASGIApp, *, settings: Settings) -> None:
        super().__init__(app)
        self.settings = settings

    async def dispatch(
        self,
        request: Request,
        call_next: Callable[[Request], Awaitable[Response]],
    ) -> Response:
        if request.method in _MUTATING_METHODS and request.url.path.startswith("/api/v2/"):
            sec_fetch_site = (request.headers.get("sec-fetch-site") or "").strip().lower()
            if sec_fetch_site == "cross-site":
                return JSONResponse(
                    status_code=status.HTTP_403_FORBIDDEN,
                    content={"detail": "Cross-site state-changing request blocked"},
                )

            origin = (request.headers.get("origin") or "").strip().rstrip("/")
            if origin:
                allowed_origins = {self.settings.app_origin}
                host = request.headers.get("host")
                if host:
                    scheme = request.headers.get("x-forwarded-proto") or request.url.scheme or "http"
                    allowed_origins.add(f"{scheme}://{host}")
                parsed = urlsplit(origin)
                normalized_origin = (
                    f"{parsed.scheme}://{parsed.netloc}" if parsed.scheme and parsed.netloc else ""
                )
                if normalized_origin not in allowed_origins:
                    return JSONResponse(
                        status_code=status.HTTP_403_FORBIDDEN,
                        content={"detail": "Origin mismatch on mutating request"},
                    )
        return await call_next(request)


# ---------------------------------------------------------------------------
# FastAPI Dependency Providers (wired to app.state)
# ---------------------------------------------------------------------------


def get_app_settings(request: Request) -> Settings:
    settings: Settings = request.app.state.settings
    return settings


def get_kv_store(request: Request) -> AsyncKVStore:
    store: AsyncKVStore = request.app.state.redis
    return store


async def get_db_session(request: Request) -> AsyncIterator[AsyncSession]:
    async for session in request.app.state.db.session():
        yield session


# `scope="function"` guarantees commit/close executes strictly BEFORE the HTTP response is sent.
DbSession = Annotated[AsyncSession, Depends(get_db_session, scope="function")]


def get_session_manager(
    store: AsyncKVStore = Depends(get_kv_store),
    settings: Settings = Depends(get_app_settings),
) -> SessionManager:
    return SessionManager(store=store, settings=settings)


async def get_current_user_optional(
    request: Request,
    db: DbSession,
    sessions: SessionManager = Depends(get_session_manager),
    settings: Settings = Depends(get_app_settings),
) -> User | None:
    token = request.cookies.get(settings.session_cookie_name)
    sess = await sessions.get_session(token)
    if sess is None:
        return None
    result = await db.execute(select(User).where(User.id == sess.user_id))
    return result.scalar_one_or_none()


async def require_authenticated_user(
    user: User | None = Depends(get_current_user_optional),
) -> User:
    if user is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required")
    return user


def require_admin_role(*allowed_roles: AdminRole) -> Callable[[User], User]:
    """Build a FastAPI RBAC dependency requiring one of `allowed_roles` (or `SUPER_ADMIN`)."""
    accepted = set(allowed_roles) | {AdminRole.SUPER_ADMIN}

    def _checker(user: User = Depends(require_authenticated_user)) -> User:
        if user.admin_role is None or user.admin_role not in accepted:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Insufficient administrative role",
            )
        return user

    return _checker

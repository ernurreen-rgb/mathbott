"""Tests for fail-closed Settings, HMAC/Redis Sessions, HostOnly cookies, CSRF, and R2 keys."""

from __future__ import annotations

import time
from dataclasses import dataclass

import pytest
from fastapi import Response

from qazmath.core.config import Settings
from qazmath.core.redis import RateLimitDecision
from qazmath.core.security import (
    SessionManager,
    clear_session_cookie,
    set_session_cookie,
    sign_session_id,
    verify_session_token,
)
from qazmath.core.storage import ObjectStorage, validate_media_key
from qazmath.db.models.enums import AdminRole
from qazmath.db.models.identity import User
from qazmath.domains.identity.service import sanitize_next_path


class InMemoryKVStore:
    """In-memory AsyncKVStore strictly for unit testing SessionManager and OAuth state without Redis."""

    def __init__(self, *, healthy: bool = True) -> None:
        self.healthy = healthy
        self.data: dict[str, str] = {}
        self.sets: dict[str, set[str]] = {}
        self.rl_counts: dict[str, tuple[int, float]] = {}

    async def ping(self) -> bool:
        return self.healthy

    async def get(self, key: str) -> str | None:
        return self.data.get(key)

    async def set(self, key: str, value: str, *, ex: int | None = None) -> None:
        _ = ex
        self.data[key] = value

    async def getdel(self, key: str) -> str | None:
        return self.data.pop(key, None)

    async def delete(self, *keys: str) -> int:
        deleted = 0
        for k in keys:
            if k in self.data:
                del self.data[k]
                deleted += 1
            if k in self.sets:
                del self.sets[k]
                deleted += 1
        return deleted

    async def sadd(self, key: str, *members: str) -> int:
        bucket = self.sets.setdefault(key, set())
        before = len(bucket)
        bucket.update(members)
        return len(bucket) - before

    async def srem(self, key: str, *members: str) -> int:
        bucket = self.sets.get(key)
        if not bucket:
            return 0
        removed = 0
        for m in members:
            if m in bucket:
                bucket.remove(m)
                removed += 1
        return removed

    async def smembers(self, key: str) -> set[str]:
        return set(self.sets.get(key, set()))

    async def expire(self, key: str, seconds: int) -> None:
        _ = (key, seconds)

    async def check_rate_limit(self, key: str, limit: int, window_seconds: int) -> RateLimitDecision:
        now = time.monotonic()
        count, reset_at = self.rl_counts.get(key, (0, now + window_seconds))
        if now >= reset_at:
            count, reset_at = 0, now + window_seconds
        count += 1
        self.rl_counts[key] = (count, reset_at)
        allowed = count <= limit
        return RateLimitDecision(
            allowed=allowed,
            remaining=max(0, limit - count),
            retry_after_seconds=0 if allowed else max(1, int(reset_at - now) + 1),
        )

    async def close(self) -> None:
        return None


@dataclass
class _StubUser:
    id: int
    email: str
    admin_role: AdminRole | None = None


def test_settings_default_is_fail_closed_production(monkeypatch: pytest.MonkeyPatch) -> None:
    for var in ("ENVIRONMENT", "DATABASE_URL", "SESSION_SECRET", "APP_BASE_URL"):
        monkeypatch.delenv(var, raising=False)
    cfg = Settings(_env_file=None)  # type: ignore[call-arg]
    assert cfg.environment == "production"
    assert cfg.is_production is True
    with pytest.raises(ValueError, match="DATABASE_URL"):
        cfg.validate_for_startup()


def test_settings_rejects_weak_secret_and_http_in_production() -> None:
    cfg = Settings(
        _env_file=None,  # type: ignore[call-arg]
        environment="production",
        database_url="postgresql+asyncpg://u:p@localhost:5432/db",
        redis_url="redis://127.0.0.1:6379/0",
        session_secret="change-me",
        app_base_url="http://qazmath.duckdns.org",
    )
    with pytest.raises(ValueError) as exc_info:
        cfg.validate_for_startup()
    msg = str(exc_info.value)
    assert "SESSION_SECRET" in msg
    assert "https://" in msg
    assert "GOOGLE_CLIENT_ID" in msg


def test_settings_accepts_valid_single_origin_production() -> None:
    cfg = Settings(
        _env_file=None,  # type: ignore[call-arg]
        environment="production",
        database_url="postgresql+asyncpg://u:p@postgres:5432/qazmath_v2",
        redis_url="redis://redis:6379/0",
        session_secret="a" * 64,
        app_base_url="https://qazmath.duckdns.org/",
        google_client_id="client-id",
        google_client_secret="client-secret",
    )
    cfg.validate_for_startup()
    assert cfg.app_base_url == "https://qazmath.duckdns.org"
    assert cfg.app_origin == "https://qazmath.duckdns.org"
    assert cfg.google_redirect_uri == "https://qazmath.duckdns.org/api/v2/auth/google/callback"
    assert cfg.cookie_secure is True


def test_hmac_session_signing_and_tamper_resistance() -> None:
    secret = "s" * 48
    token = sign_session_id("sid_abc123", secret)
    assert verify_session_token(token, secret) == "sid_abc123"
    assert verify_session_token(token + "x", secret) is None
    assert verify_session_token("sid_abc123.bad", secret) is None
    assert verify_session_token(token, "wrong-secret" * 4) is None
    assert verify_session_token(None, secret) is None


async def test_session_manager_create_lookup_and_instant_user_revocation() -> None:
    store = InMemoryKVStore()
    cfg = Settings(
        _env_file=None,  # type: ignore[call-arg]
        environment="test",
        database_url="postgresql+asyncpg://u:p@localhost:5432/db",
        session_secret="k" * 48,
    )
    mgr = SessionManager(store=store, settings=cfg)
    user = User(id=7, email="student@example.com", admin_role=AdminRole.CONTENT_EDITOR)

    tok1 = await mgr.create_session(user)
    tok2 = await mgr.create_session(user)

    sess1 = await mgr.get_session(tok1)
    assert sess1 is not None
    assert sess1.user_id == 7
    assert sess1.admin_role == AdminRole.CONTENT_EDITOR

    await mgr.revoke_session(tok1)
    assert await mgr.get_session(tok1) is None
    assert await mgr.get_session(tok2) is not None

    # Revoking all user sessions invalidates remaining devices immediately
    deleted = await mgr.revoke_all_user_sessions(7)
    assert deleted >= 2
    assert await mgr.get_session(tok2) is None


def test_host_only_cookie_has_no_domain_attribute() -> None:
    cfg = Settings(
        _env_file=None,  # type: ignore[call-arg]
        environment="production",
        app_base_url="https://qazmath.duckdns.org",
        session_secret="x" * 64,
    )
    resp = Response()
    set_session_cookie(resp, "tok.sig", cfg)
    header = resp.headers["set-cookie"]
    assert "qm_session=tok.sig" in header
    assert "HttpOnly" in header
    assert "Secure" in header
    assert "SameSite=lax" in header
    assert "Domain=" not in header

    clear_resp = Response()
    clear_session_cookie(clear_resp, cfg)
    assert "Domain=" not in clear_resp.headers["set-cookie"]


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        (None, "/"),
        ("", "/"),
        ("/dashboard", "/dashboard"),
        ("/mastery?topic=algebra", "/mastery?topic=algebra"),
        ("//evil.example/phish", "/"),
        ("https://evil.example/phish", "/"),
        (r"\evil", "/"),
        ("javascript:alert(1)", "/"),
    ],
)
def test_sanitize_next_path_prevents_open_redirect(raw: str | None, expected: str) -> None:
    assert sanitize_next_path(raw) == expected


def test_r2_storage_key_validation_and_public_url() -> None:
    assert validate_media_key("items/2026/img_01.webp") == "items/2026/img_01.webp"
    for bad in ("", "../secret.png", "/abs/path.png", "items/../../x.jpg", "has space.png"):
        with pytest.raises(ValueError):
            validate_media_key(bad)

    cfg = Settings(
        _env_file=None,  # type: ignore[call-arg]
        environment="test",
        media_public_base_url="https://pub-demo123.r2.dev/",
    )
    storage = ObjectStorage(cfg)
    assert storage.build_public_url("items/a.webp") == "https://pub-demo123.r2.dev/items/a.webp"
    assert storage.build_public_url(None) is None

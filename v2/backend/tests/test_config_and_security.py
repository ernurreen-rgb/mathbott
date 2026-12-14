"""Tests for fail-closed Settings, HMAC/Redis Sessions, HostOnly cookies, CSRF, and R2 keys."""

from __future__ import annotations

import time
from dataclasses import dataclass
from typing import Any

import pytest
from fastapi import FastAPI, Response
from fastapi.dependencies.models import Dependant

from qazmath.core.config import Settings
from qazmath.core.redis import InMemoryKVStore as RuntimeInMemoryKVStore
from qazmath.core.redis import RateLimitDecision
from qazmath.core.security import (
    DbSession,
    SessionManager,
    clear_session_cookie,
    get_db_session,
    set_session_cookie,
    sign_session_id,
    verify_session_token,
)
from qazmath.core.storage import ObjectStorage, validate_media_key
from qazmath.db.models.enums import AdminRole
from qazmath.db.models.identity import User
from qazmath.db.session import normalize_asyncpg_url
from qazmath.domains.identity.service import sanitize_next_path
from qazmath.main import create_app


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

    # Read-path URL builder must NEVER raise 500 on legacy V1 filenames (spaces, parens, Cyrillic, ?v=2)
    assert (
        storage.build_public_url("bank/12/solution (1).jpg")
        == "https://pub-demo123.r2.dev/bank/12/solution%20%281%29.jpg"
    )
    assert (
        storage.build_public_url("bank/12/solution (1).jpg?v=2")
        == "https://pub-demo123.r2.dev/bank/12/solution%20%281%29.jpg"
    )
    cyrillic_url = storage.build_public_url("bank/есеп 1.png?v=3")
    assert cyrillic_url is not None
    assert cyrillic_url.startswith("https://pub-demo123.r2.dev/bank/")
    assert "?v=3" not in cyrillic_url

    # Unsafe traversal or control chars return None gracefully instead of crashing the page
    for unsafe in ("", "   ", "../etc/passwd", "bank/../../secret.png", "bad\x00key.png"):
        assert storage.build_public_url(unsafe) is None


async def test_db_session_commits_before_asgi_response_start_and_surfaces_errors() -> None:
    """Prove FastAPI `scope='function'` commits BEFORE sending HTTP status/headers over ASGI."""
    events: list[str] = []
    fail_commit = False

    class _FakeSession:
        def __init__(self) -> None:
            self._tx = True

        def in_transaction(self) -> bool:
            return self._tx

        async def commit(self) -> None:
            events.append("commit")
            if fail_commit:
                raise RuntimeError("commit failed")
            self._tx = False

        async def rollback(self) -> None:
            events.append("rollback")
            self._tx = False

    async def _override_db() -> Any:
        sess = _FakeSession()
        events.append("yield_enter")
        try:
            yield sess
            if sess.in_transaction():
                await sess.commit()
        except BaseException:
            if sess.in_transaction():
                await sess.rollback()
            raise

    mini_app = FastAPI()
    mini_app.dependency_overrides[get_db_session] = _override_db

    @mini_app.post("/mutate")
    async def _mutate(_db: DbSession) -> dict[str, bool]:
        events.append("handler")
        return {"ok": True}

    scope: dict[str, Any] = {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "method": "POST",
        "scheme": "http",
        "path": "/mutate",
        "raw_path": b"/mutate",
        "query_string": b"",
        "headers": [],
        "server": ("testserver", 80),
        "client": ("127.0.0.1", 12345),
    }

    async def _receive() -> dict[str, Any]:
        return {"type": "http.request", "body": b"", "more_body": False}

    async def _send(message: dict[str, Any]) -> None:
        events.append(str(message["type"]))

    await mini_app(scope, _receive, _send)
    assert "commit" in events
    assert "http.response.start" in events
    assert events.index("commit") < events.index("http.response.start")

    # If commit raises, the client must NEVER receive a 200 OK before the failure!
    events.clear()
    fail_commit = True
    started_statuses: list[int] = []

    async def _send_check(message: dict[str, Any]) -> None:
        if message["type"] == "http.response.start":
            started_statuses.append(int(message["status"]))
        events.append(str(message["type"]))

    with pytest.raises(RuntimeError, match="commit failed"):
        await mini_app(scope, _receive, _send_check)
    assert 200 not in started_statuses


def test_all_app_routes_bind_db_session_with_function_scope() -> None:
    """Guard against accidentally introducing a default `scope='request'` DB dependency."""
    cfg = Settings(
        _env_file=None,  # type: ignore[call-arg]
        environment="test",
        database_url="postgresql+asyncpg://u:p@localhost:5432/db",
        session_secret="z" * 48,
    )
    app = create_app(settings=cfg)
    checked = 0

    def _walk(dep: Dependant) -> None:
        nonlocal checked
        if dep.call is get_db_session:
            assert dep.scope == "function", (
                f"Route dependency on get_db_session must use scope='function', got {dep.scope!r}"
            )
            checked += 1
        for child in dep.dependencies:
            _walk(child)

    def _walk_routes(routes: Any) -> None:
        for route in routes:
            dependant = getattr(route, "dependant", None)
            if isinstance(dependant, Dependant):
                _walk(dependant)
            orig_router = getattr(route, "original_router", None)
            if orig_router is not None:
                _walk_routes(orig_router.routes)
            nested_routes = getattr(route, "routes", None)
            if nested_routes is not None:
                _walk_routes(nested_routes)

    _walk_routes(app.routes)
    assert checked >= 20


def test_normalize_asyncpg_url_handles_neon_sslmode_and_channel_binding() -> None:
    clean, connect_args = normalize_asyncpg_url(
        "postgresql://user:pass@ep-demo.us-east-2.aws.neon.tech/neondb?sslmode=require&channel_binding=require"
    )
    assert clean == "postgresql+asyncpg://user:pass@ep-demo.us-east-2.aws.neon.tech/neondb"
    assert connect_args == {"ssl": "require"}

    plain, plain_args = normalize_asyncpg_url(
        "postgres://u:p@localhost:5432/db?sslmode=disable&application_name=v2"
    )
    assert plain == "postgresql+asyncpg://u:p@localhost:5432/db?application_name=v2"
    assert plain_args == {"ssl": False}


async def test_memory_kv_allowed_in_development_but_forbidden_in_production() -> None:
    prod_cfg = Settings(
        _env_file=None,  # type: ignore[call-arg]
        environment="production",
        database_url="postgresql+asyncpg://u:p@postgres:5432/qazmath_v2",
        redis_url="memory://",
        session_secret="a" * 64,
        app_base_url="https://qazmath.duckdns.org",
        google_client_id="cid",
        google_client_secret="csec",
    )
    with pytest.raises(ValueError, match="memory://"):
        prod_cfg.validate_for_startup()

    dev_cfg = Settings(
        _env_file=None,  # type: ignore[call-arg]
        environment="development",
        database_url="postgresql://u:p@ep-demo.neon.tech/neondb?sslmode=require",
        redis_url="memory://",
        session_secret="dev-secret-1234567890",
    )
    dev_cfg.validate_for_startup()

    kv = RuntimeInMemoryKVStore()
    assert await kv.ping() is True
    await kv.set("k1", "v1", ex=60)
    assert await kv.get("k1") == "v1"
    assert await kv.getdel("k1") == "v1"
    assert await kv.get("k1") is None
    rl = await kv.check_rate_limit("rl:test", 1, 60)
    assert rl.allowed is True
    rl2 = await kv.check_rate_limit("rl:test", 1, 60)
    assert rl2.allowed is False

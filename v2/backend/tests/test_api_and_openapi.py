"""FastAPI HTTP contract, CSRF, single-origin OAuth PKCE, OpenAPI export, and live PG+Redis tests."""

from __future__ import annotations

import json
import os
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import httpx
import pytest
from httpx import ASGITransport
from tests.test_config_and_security import InMemoryKVStore

from qazmath.core.config import Settings
from qazmath.core.redis import RedisManager
from qazmath.db.session import DatabaseManager
from qazmath.main import create_app
from qazmath.scripts.export_openapi import export_openapi_schema


class _StubDB:
    def __init__(self, *, healthy: bool = True) -> None:
        self.healthy = healthy

    async def ping(self) -> bool:
        return self.healthy

    async def close(self) -> None:
        return None


def _test_settings(*, env: str = "test", google: bool = False) -> Settings:
    return Settings(
        _env_file=None,  # type: ignore[call-arg]
        environment=env,
        database_url="postgresql+asyncpg://u:p@localhost:5432/qazmath_v2_test",
        redis_url="redis://127.0.0.1:6379/0",
        session_secret="z" * 64,
        app_base_url="https://qazmath.duckdns.org" if env == "production" else "http://localhost:3000",
        google_client_id="gid-123" if google else "",
        google_client_secret="gsec-456" if google else "",
    )


async def test_healthz_readyz_and_request_id() -> None:
    store = InMemoryKVStore(healthy=True)
    app = create_app(
        settings=_test_settings(),
        db_manager=_StubDB(healthy=True),  # type: ignore[arg-type]
        kv_store=store,
    )
    async with httpx.AsyncClient(
        transport=ASGITransport(app=app), base_url="http://localhost:3000"
    ) as client:
        r_health = await client.get("/api/v2/healthz")
        assert r_health.status_code == 200
        assert r_health.json()["status"] == "ok"
        assert "X-Request-ID" in r_health.headers

        r_ready = await client.get("/api/v2/readyz")
        assert r_ready.status_code == 200
        assert r_ready.json() == {
            "status": "ready",
            "postgres": True,
            "redis": True,
            "version": "2.0.0",
        }

        store.healthy = False
        r_degraded = await client.get("/api/v2/readyz")
        assert r_degraded.status_code == 503
        assert r_degraded.json()["status"] == "degraded"
        assert r_degraded.json()["redis"] is False


async def test_csrf_middleware_blocks_cross_site_and_foreign_origin() -> None:
    store = InMemoryKVStore()
    app = create_app(
        settings=_test_settings(),
        db_manager=_StubDB(),  # type: ignore[arg-type]
        kv_store=store,
    )
    async with httpx.AsyncClient(
        transport=ASGITransport(app=app), base_url="http://localhost:3000"
    ) as client:
        r_cross = await client.post("/api/v2/auth/logout", headers={"Sec-Fetch-Site": "cross-site"})
        assert r_cross.status_code == 403

        r_origin = await client.post("/api/v2/auth/logout", headers={"Origin": "https://attacker.invalid"})
        assert r_origin.status_code == 403

        r_same = await client.post(
            "/api/v2/auth/logout",
            headers={"Origin": "http://localhost:3000", "Sec-Fetch-Site": "same-origin"},
        )
        assert r_same.status_code == 200
        assert r_same.json() == {"ok": True}


async def test_dev_login_is_strictly_404_in_production() -> None:
    store = InMemoryKVStore()
    app = create_app(
        settings=_test_settings(env="production", google=True),
        db_manager=_StubDB(),  # type: ignore[arg-type]
        kv_store=store,
    )
    async with httpx.AsyncClient(
        transport=ASGITransport(app=app), base_url="https://qazmath.duckdns.org"
    ) as client:
        r = await client.post(
            "/api/v2/auth/dev-login",
            json={"email": "admin@example.com"},
            headers={"Origin": "https://qazmath.duckdns.org"},
        )
        assert r.status_code == 404


async def test_google_oauth_start_generates_pkce_state_and_single_origin_redirect() -> None:
    store = InMemoryKVStore()
    app = create_app(
        settings=_test_settings(env="production", google=True),
        db_manager=_StubDB(),  # type: ignore[arg-type]
        kv_store=store,
    )
    async with httpx.AsyncClient(
        transport=ASGITransport(app=app), base_url="https://qazmath.duckdns.org", follow_redirects=False
    ) as client:
        r = await client.get("/api/v2/auth/google/start?next=//evil.example")
        assert r.status_code == 302
        location = r.headers["location"]
        parsed = urlsplit(location)
        qs = parse_qs(parsed.query)
        assert parsed.netloc == "accounts.google.com"
        assert qs["redirect_uri"] == ["https://qazmath.duckdns.org/api/v2/auth/google/callback"]
        assert qs["code_challenge_method"] == ["S256"]
        state = qs["state"][0]
        saved = store.data.get(f"qm:oauth_state:{state}")
        assert saved is not None
        assert json.loads(saved)["next"] == "/"


def test_openapi_export_is_deterministic_and_complete(tmp_path: Path) -> None:
    out1 = tmp_path / "openapi1.json"
    out2 = tmp_path / "openapi2.json"
    schema = export_openapi_schema(out1)
    export_openapi_schema(out2)
    assert out1.read_text(encoding="utf-8") == out2.read_text(encoding="utf-8")
    paths = schema["paths"]
    assert isinstance(paths, dict)
    for expected_path in (
        "/api/v2/healthz",
        "/api/v2/readyz",
        "/api/v2/auth/me",
        "/api/v2/auth/google/start",
        "/api/v2/auth/google/callback",
        "/api/v2/auth/logout",
        "/api/v2/users/me/nickname",
        "/api/v2/users/me/locale",
    ):
        assert expected_path in paths


@pytest.mark.skipif(
    not (os.getenv("DATABASE_URL") and os.getenv("REDIS_URL")),
    reason="Live PostgreSQL 17 + Redis 7 integration test (runs in CI / Docker)",
)
async def test_live_postgres_and_redis_auth_roundtrip() -> None:
    cfg = Settings(
        _env_file=None,  # type: ignore[call-arg]
        environment="test",
        database_url=os.environ["DATABASE_URL"],
        redis_url=os.environ["REDIS_URL"],
        session_secret=os.environ.get("SESSION_SECRET", "c" * 64),
        app_base_url=os.environ.get("APP_BASE_URL", "http://localhost:3000"),
    )
    db = DatabaseManager(cfg)
    kv = RedisManager(cfg)
    app = create_app(settings=cfg, db_manager=db, kv_store=kv)
    try:
        async with httpx.AsyncClient(
            transport=ASGITransport(app=app), base_url="http://localhost:3000"
        ) as client:
            r_ready = await client.get("/api/v2/readyz")
            assert r_ready.status_code == 200
            assert r_ready.json()["postgres"] is True
            assert r_ready.json()["redis"] is True

            r_login = await client.post(
                "/api/v2/auth/dev-login",
                json={"email": "Stage1User@Example.com", "nickname": "Aigerim"},
                headers={"Origin": "http://localhost:3000"},
            )
            assert r_login.status_code == 200
            assert r_login.json()["user"]["email"] == "stage1user@example.com"
            assert "Domain=" not in r_login.headers.get("set-cookie", "")

            r_me = await client.get("/api/v2/auth/me")
            assert r_me.status_code == 200
            assert r_me.json()["authenticated"] is True

            r_nick = await client.patch(
                "/api/v2/users/me/nickname",
                json={"nickname": "Aigerim K"},
                headers={"Origin": "http://localhost:3000"},
            )
            assert r_nick.status_code == 200
            assert r_nick.json()["nickname"] == "Aigerim K"

            r_loc = await client.patch(
                "/api/v2/users/me/locale",
                json={"locale": "kk"},
                headers={"Origin": "http://localhost:3000"},
            )
            assert r_loc.status_code == 200
            assert r_loc.json()["locale"] == "kk"

            r_out = await client.post(
                "/api/v2/auth/logout",
                headers={"Origin": "http://localhost:3000"},
            )
            assert r_out.status_code == 200

            r_after = await client.get("/api/v2/auth/me")
            assert r_after.json() == {"authenticated": False, "user": None}
    finally:
        await kv.close()
        await db.close()

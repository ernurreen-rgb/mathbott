"""Regression tests for V1 backend performance optimizations (no extra DB round-trips, caching)."""
from __future__ import annotations

import os
import unittest
from contextlib import asynccontextmanager
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import httpx
from fastapi import FastAPI
from slowapi import Limiter
from slowapi.util import get_remote_address

from repositories.user_repository import UserRepository
from routes.constructor import setup_constructor_routes
from routes.trial_tests import setup_trial_tests_routes
from routes.users import setup_users_routes
from utils.cache import cache


class _FakeCursor:
    def __init__(self, rows=None):
        self._rows = list(rows or [])

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_):
        return False

    async def fetchone(self):
        return self._rows[0] if self._rows else None

    async def fetchall(self):
        return list(self._rows)


class V1PerformanceOptimizationTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        cache.clear()

    async def test_user_web_skips_redundant_is_admin_and_unrequested_fields(self):
        user_row = {
            "id": 42,
            "email": "student@example.com",
            "nickname": "Aidos",
            "language": "kk",
            "total_solved": 12,
            "streak": 3,
            "last_streak_date": None,
            "is_admin": 1,
        }
        fake_db = SimpleNamespace(
            users=SimpleNamespace(
                get_user_by_email=AsyncMock(return_value=user_row),
                is_admin=AsyncMock(side_effect=AssertionError("Redundant db.users.is_admin call!")),
                get_recent_activity_timestamps=AsyncMock(return_value=["2026-12-14 10:00:00"]),
            ),
            achievements=SimpleNamespace(
                get_user_achievements=AsyncMock(return_value=[{"id": "first_solve"}]),
            ),
        )

        app = FastAPI()
        app.state.db = fake_db
        limiter = Limiter(key_func=get_remote_address)
        setup_users_routes(app, fake_db, limiter)

        with patch.dict(os.environ, {"ENVIRONMENT": "development"}):
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app), base_url="http://perf.test"
            ) as client:
                # 1. Slim `fields=language,nickname` must skip BOTH achievements & recent_activity_timestamps!
                r_slim = await client.get("/api/user/web/student@example.com?fields=language,nickname")
                self.assertEqual(r_slim.status_code, 200)
                self.assertEqual(
                    r_slim.json(),
                    {
                        "id": 42,
                        "email": "student@example.com",
                        "nickname": "Aidos",
                        "language": "kk",
                    },
                )
                fake_db.users.is_admin.assert_not_awaited()
                fake_db.achievements.get_user_achievements.assert_not_awaited()
                fake_db.users.get_recent_activity_timestamps.assert_not_awaited()

                # 2. Full request fetches achievements & recent activity, STILL never calling db.users.is_admin!
                r_full = await client.get("/api/user/web/student@example.com")
                self.assertEqual(r_full.status_code, 200)
                body = r_full.json()
                self.assertIs(body["is_admin"], True)
                self.assertEqual(body["achievements"], [{"id": "first_solve"}])
                self.assertEqual(body["recent_activity_timestamps"], ["2026-12-14 10:00:00"])
                fake_db.users.is_admin.assert_not_awaited()
                fake_db.achievements.get_user_achievements.assert_awaited_once_with(42)
                fake_db.users.get_recent_activity_timestamps.assert_awaited_once_with(42)

    async def test_presence_activity_uses_single_atomic_cte_with_composite_index_order(self):
        executed: list[str] = []

        class _FakeConn:
            row_factory = None

            async def execute(self, sql, params=()):
                executed.append(sql)
                return _FakeCursor()

            async def commit(self):
                return None

        repo = UserRepository("postgresql://u:p@localhost/db")

        @asynccontextmanager
        async def _fake_conn_ctx():
            yield _FakeConn()

        repo._connection = _fake_conn_ctx
        repo._page_visit_tracking_ready = True

        await repo.record_presence_activity(7, path="/modules/1")

        # Collapsed from 3 separate queries (UPDATE + SELECT + INSERT) into 1 atomic CTE!
        self.assertEqual(len(executed), 1)
        cte_sql = executed[0]
        self.assertIn("WITH updated_user AS", cte_sql)
        self.assertIn("INSERT INTO user_page_visits", cte_sql)
        self.assertIn("ORDER BY visited_at DESC, id DESC", cte_sql)

    async def test_constructor_taxonomy_and_trial_tests_catalog_cache_and_invalidate(self):
        user_row = {"id": 1, "email": "student@example.com", "is_admin": 0}
        fake_db = SimpleNamespace(
            users=SimpleNamespace(get_user_by_email=AsyncMock(return_value=user_row)),
            bank_tasks=SimpleNamespace(
                list_topics_with_parents=AsyncMock(return_value=[{"name": "Algebra", "parent": None}]),
                list_sources=AsyncMock(return_value=["ENT 2026"]),
            ),
            trial_tests=SimpleNamespace(
                get_trial_test_folders=AsyncMock(return_value=[{"id": 1, "name": "ENT"}]),
                get_trial_tests=AsyncMock(return_value=[{"id": 10, "title": "Variant 1"}]),
                get_trial_test_categories=AsyncMock(return_value=[{"category": "ENT", "count": 1}]),
            ),
        )

        app = FastAPI()
        app.state.db = fake_db
        limiter = Limiter(key_func=get_remote_address)
        setup_constructor_routes(app, fake_db, limiter)
        setup_trial_tests_routes(app, fake_db, limiter)

        with patch.dict(os.environ, {"ENVIRONMENT": "development"}):
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app), base_url="http://perf.test"
            ) as client:
                for _ in range(2):
                    self.assertEqual(
                        (await client.get("/api/constructor/topics?email=student@example.com")).status_code, 200
                    )
                    self.assertEqual(
                        (await client.get("/api/constructor/sources?email=student@example.com")).status_code, 200
                    )
                    self.assertEqual((await client.get("/api/trial-tests/folders")).status_code, 200)
                    self.assertEqual((await client.get("/api/trial-tests")).status_code, 200)
                    self.assertEqual((await client.get("/api/trial-tests/categories")).status_code, 200)

                fake_db.bank_tasks.list_topics_with_parents.assert_awaited_once()
                fake_db.bank_tasks.list_sources.assert_awaited_once()
                fake_db.trial_tests.get_trial_test_folders.assert_awaited_once()
                fake_db.trial_tests.get_trial_tests.assert_awaited_once()
                fake_db.trial_tests.get_trial_test_categories.assert_awaited_once()

                cache.invalidate_pattern("constructor:")
                cache.invalidate_pattern("trial_tests:")
                self.assertEqual(
                    (await client.get("/api/constructor/topics?email=student@example.com")).status_code, 200
                )
                self.assertEqual((await client.get("/api/trial-tests")).status_code, 200)
                self.assertEqual(fake_db.bank_tasks.list_topics_with_parents.await_count, 2)
                self.assertEqual(fake_db.trial_tests.get_trial_tests.await_count, 2)

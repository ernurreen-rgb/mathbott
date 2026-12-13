"""Unit tests for hiding/showing trial tests (`trial_tests.is_hidden`).

Run from bot/: python -m pytest tests/test_trial_test_visibility.py
"""
import os
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import httpx
from fastapi import FastAPI
from slowapi import Limiter
from slowapi.util import get_remote_address

from routes.admin.trial_tests import register_trial_tests_routes
from routes.trial_tests import setup_trial_tests_routes


def _build_app(db_mock):
    app = FastAPI()
    app.state.db = db_mock
    limiter = Limiter(key_func=get_remote_address, enabled=False)
    setup_trial_tests_routes(app, db_mock, limiter)
    register_trial_tests_routes(app, db_mock, limiter)
    return app


def _make_db_mock():
    trial_tests = MagicMock()
    trial_tests.get_trial_tests = AsyncMock(return_value=[])
    trial_tests.get_trial_test_folders = AsyncMock(return_value=[])
    trial_tests.get_trial_test_categories = AsyncMock(return_value=[])
    trial_tests.get_trial_test_by_id = AsyncMock(return_value=None)
    trial_tests.get_trial_test_tasks = AsyncMock(return_value=[])
    trial_tests.get_user_trial_test_results = AsyncMock(return_value=[])
    trial_tests.create_trial_test = AsyncMock(return_value={"id": 101, "title": "Hidden RU", "is_hidden": True})
    trial_tests.update_trial_test = AsyncMock(return_value={"id": 56, "title": "RU", "is_hidden": True})

    users = MagicMock()
    users.get_user_by_email = AsyncMock(return_value=None)

    return SimpleNamespace(trial_tests=trial_tests, users=users)


class TrialTestVisibilityRoutesTest(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        env_patch = patch.dict(os.environ, {"ENVIRONMENT": "development"}, clear=False)
        env_patch.start()
        self.addCleanup(env_patch.stop)

    async def test_public_listing_excludes_hidden_tests_and_folders(self):
        db = _make_db_mock()
        app = _build_app(db)

        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            r_list = await client.get("/api/trial-tests?folder_id=15")
            r_folders = await client.get("/api/trial-tests/folders")
            r_cats = await client.get("/api/trial-tests/categories")

        self.assertEqual(r_list.status_code, 200)
        self.assertEqual(r_folders.status_code, 200)
        self.assertEqual(r_cats.status_code, 200)
        db.trial_tests.get_trial_tests.assert_awaited_once_with(category=None, folder_id=15, include_hidden=False)
        db.trial_tests.get_trial_test_folders.assert_awaited_once_with(include_hidden=False)
        db.trial_tests.get_trial_test_categories.assert_awaited_once_with(include_hidden=False)

    async def test_attempted_history_keeps_hidden_tests(self):
        db = _make_db_mock()
        db.users.get_user_by_email = AsyncMock(return_value={"id": 7, "email": "s@example.com", "is_admin": False})
        db.trial_tests.get_user_trial_test_results = AsyncMock(return_value=[{"trial_test_id": 56}])
        db.trial_tests.get_trial_tests = AsyncMock(return_value=[{"id": 56, "title": "RU", "is_hidden": True}])
        app = _build_app(db)

        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            resp = await client.get("/api/trial-tests?attempted_only=true&email=s@example.com")

        self.assertEqual(resp.status_code, 200)
        self.assertEqual([t["id"] for t in resp.json()], [56])
        db.trial_tests.get_trial_tests.assert_awaited_once_with(category=None, folder_id=None, include_hidden=True)

    async def test_hidden_test_detail_and_submit_blocked_for_students_but_allowed_for_admin(self):
        db = _make_db_mock()
        db.trial_tests.get_trial_test_by_id = AsyncMock(
            return_value={"id": 56, "title": "RU", "expected_tasks_count": 60, "is_hidden": True}
        )
        db.trial_tests.get_trial_test_tasks = AsyncMock(return_value=[])
        app = _build_app(db)

        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            # Anonymous student -> 404
            r_anon = await client.get("/api/trial-tests/56")
            self.assertEqual(r_anon.status_code, 404)

            # Signed-in non-admin student -> 404 on detail & submit
            db.users.get_user_by_email = AsyncMock(return_value={"id": 7, "email": "s@example.com", "is_admin": False})
            r_student = await client.get("/api/trial-tests/56?email=s@example.com")
            self.assertEqual(r_student.status_code, 404)
            r_submit = await client.post("/api/trial-tests/56/submit", json={"email": "s@example.com", "answers": {}})
            self.assertEqual(r_submit.status_code, 404)

            # Admin user -> 200 on detail
            db.users.get_user_by_email = AsyncMock(return_value={"id": 1, "email": "a@example.com", "is_admin": True})
            r_admin = await client.get("/api/trial-tests/56?email=a@example.com")
            self.assertEqual(r_admin.status_code, 200)
            self.assertEqual(r_admin.json()["id"], 56)

    async def test_admin_endpoints_include_hidden_and_toggle_visibility(self):
        db = _make_db_mock()
        app = _build_app(db)
        admin_user = {"id": 1, "email": "admin@example.com", "is_admin": True, "admin_role": "super_admin"}
        db.users.get_user_by_email = AsyncMock(return_value=admin_user)

        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            r_list = await client.get("/api/admin/trial-tests?email=admin@example.com&folder_id=15")
            r_folders = await client.get("/api/admin/trial-tests/folders?email=admin@example.com")
            r_cats = await client.get("/api/admin/trial-tests/categories?email=admin@example.com")
            r_create = await client.post(
                "/api/admin/trial-tests",
                data={
                    "title": "Hidden RU",
                    "sort_order": "3",
                    "expected_tasks_count": "60",
                    "folder_id": "15",
                    "is_hidden": "true",
                    "email": "admin@example.com",
                },
            )
            r_update = await client.put(
                "/api/admin/trial-tests/56",
                data={"is_hidden": "false", "email": "admin@example.com"},
            )

        self.assertEqual(r_list.status_code, 200)
        self.assertEqual(r_folders.status_code, 200)
        self.assertEqual(r_cats.status_code, 200)
        self.assertEqual(r_create.status_code, 200)
        self.assertEqual(r_update.status_code, 200)
        db.trial_tests.get_trial_tests.assert_awaited_once_with(category=None, folder_id=15, include_hidden=True)
        db.trial_tests.get_trial_test_folders.assert_awaited_once_with(include_empty=True, include_hidden=True)
        db.trial_tests.get_trial_test_categories.assert_awaited_once_with(include_hidden=True)
        db.trial_tests.create_trial_test.assert_awaited_once()
        self.assertIs(db.trial_tests.create_trial_test.await_args.kwargs["is_hidden"], True)
        db.trial_tests.update_trial_test.assert_awaited_once()
        self.assertIs(db.trial_tests.update_trial_test.await_args.kwargs["is_hidden"], False)


if __name__ == "__main__":
    unittest.main()

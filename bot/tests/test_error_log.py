"""Admin error log: API and browser errors grouped in error_log (migration 0028, /admin/ops?tab=errors).

Run from bot/: python -m pytest tests/test_error_log.py
The database tests need TEST_DATABASE_URL (see tests/postgres_test_db.py); the scrubbing tests do not.
"""
import unittest
from datetime import datetime

import httpx
from fastapi import FastAPI
from slowapi import Limiter
from slowapi.util import get_remote_address

from middleware.request_context_middleware import RequestContextMiddleware
from postgres_test_db import PostgresTestCase
from routes.admin.errors import register_errors_routes
from routes.client_errors import setup_client_errors_routes
from utils.error_scrub import fingerprint, normalize_path, one_line, scrub

ADMIN = "errors-admin@example.test"
EDITOR = "errors-editor@example.test"
STUDENT = "errors-student@example.test"
NOW = datetime(2026, 12, 2, 9, 30, 0)


class ScrubTests(unittest.TestCase):
    def test_personal_data_and_secrets_are_removed(self):
        text = ("duplicate key (email)=(student@example.com) for "
                "https://x.test/api/user?email=a%40b.kz&token=abc123&lang=kk "
                "Authorization: eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl "
                "session 9f8e7d6c5b4a39281706f5e4d3c2b1a0")
        cleaned = scrub(text, 1000)
        for secret in ("student@example.com", "a%40b.kz", "abc123", "eyJhbGci", "9f8e7d6c5b4a"):
            self.assertNotIn(secret, cleaned)
        self.assertIn("lang=kk", cleaned)
        self.assertIn("duplicate key", cleaned)

    def test_ordinary_words_and_code_names_stay(self):
        text = 'File "/var/task/bot/repositories/error_log_repository.py", line 12, in list_errors'
        self.assertEqual(scrub(text, 1000), text)

    def test_text_is_cut_to_the_limit_and_one_line_joins_lines(self):
        self.assertEqual(len(scrub("x" * 50, 10)), 10)
        self.assertEqual(one_line("  Cannot read\n  properties of null  ", 100), "Cannot read properties of null")

    def test_paths_lose_origin_query_and_numeric_ids(self):
        self.assertEqual(normalize_path("https://qazmath.vercel.app/lessons/12/tasks/40?email=a@b.kz#top"),
                         "/lessons/:id/tasks/:id")
        self.assertEqual(normalize_path("/api/quiz-sessions/7/answer"), "/api/quiz-sessions/:id/answer")
        self.assertEqual(normalize_path("?only=query"), "/")

    def test_repeats_differing_only_in_numbers_share_a_fingerprint(self):
        first = fingerprint("client", "TypeError", "Cannot read index 3 of task 120", "/lessons/:id")
        self.assertEqual(first, fingerprint("client", "TypeError", "Cannot read index 7 of task 4", "/lessons/:id"))
        self.assertNotEqual(first, fingerprint("server", "TypeError", "Cannot read index 3 of task 120", "/lessons/:id"))
        self.assertNotEqual(first, fingerprint("client", "TypeError", "Cannot read index 3 of task 120", "/modules/:id"))
        self.assertRegex(first, r"^[0-9a-f]{64}$")


class ErrorLogTests(PostgresTestCase):
    async def asyncSetUp(self):
        await super().asyncSetUp()
        self.student = await self.db.users.create_user_by_email(STUDENT)
        async with self.seed() as c:
            await c.execute("UPDATE users SET nickname = 'Айша' WHERE id = ?", (self.student["id"],))
        for email, role in ((ADMIN, "super_admin"), (EDITOR, "content_editor")):
            await self.db.users.create_user_by_email(email, check_admin_email=email)
            await self.db.users.set_admin_with_role(email=email, is_admin=True, role=role)

    def _client(self, *, boom: bool = False):
        app = FastAPI()
        app.state.db = self.db
        limiter = Limiter(key_func=get_remote_address)
        app.state.limiter = limiter
        setup_client_errors_routes(app, self.db, limiter)
        register_errors_routes(app, self.db, limiter)
        if boom:
            app.add_middleware(RequestContextMiddleware)

            @app.get("/api/boom/{item_id}")
            async def boom_route(item_id: int):
                raise RuntimeError(f"lookup failed for {item_id} and student@example.com")

        transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
        return httpx.AsyncClient(transport=transport, base_url="http://errors.test")

    async def _record(self, **overrides):
        fields = {"source": "client", "name": "TypeError", "message": "x is undefined", "path": "/lessons/5",
                  "stack": "TypeError: x is undefined\n    at a (page.js:1:2)", "now": NOW}
        fields.update(overrides)
        return await self.db.errors.record(**fields)

    async def test_repeats_group_into_one_row_with_a_daily_series(self):
        key = await self._record(user_id=self.student["id"], now=datetime(2026, 11, 30, 8, 0, 0))
        self.assertEqual(await self._record(path="/lessons/9"), key)
        await self._record(path="/lessons/12", user_id=self.student["id"], request_id="req-1")
        listing = await self.db.errors.list_errors(now=NOW)
        self.assertTrue(listing["ready"])
        self.assertEqual(len(listing["days"]), 14)
        self.assertEqual(listing["days"][-1], "2026-12-02")
        (entry,) = listing["errors"]
        self.assertEqual((entry["count"], entry["today"], entry["last_7_days"]), (3, 2, 3))
        self.assertEqual(entry["series"][-3:], [1, 0, 2])
        self.assertEqual((entry["path"], entry["source"], entry["last_request_id"]), ("/lessons/:id", "client", "req-1"))
        self.assertEqual(entry["first_seen_at"], "2026-11-30T08:00:00Z")
        self.assertEqual(entry["last_seen_at"], "2026-12-02T09:30:00Z")
        self.assertEqual(entry["last_user_nickname"], "Айша")
        self.assertEqual(listing["totals"], {"open": 1, "resolved": 0})

    async def test_filters_by_source_and_status_and_a_repeat_reopens_a_fixed_error(self):
        client_key = await self._record()
        await self._record(source="server", name="KeyError", message="'sort_order'", path="/api/quiz", method="get")
        self.assertTrue(await self.db.errors.set_resolved(client_key, True, now=NOW))
        self.assertEqual([e["name"] for e in (await self.db.errors.list_errors(status="open", now=NOW))["errors"]],
                         ["KeyError"])
        resolved = (await self.db.errors.list_errors(status="resolved", now=NOW))["errors"]
        self.assertEqual([(e["fingerprint"], e["resolved_at"]) for e in resolved], [(client_key, "2026-12-02T09:30:00Z")])
        server = (await self.db.errors.list_errors(source="server", status="all", now=NOW))["errors"]
        self.assertEqual([(e["name"], e["method"]) for e in server], [("KeyError", "GET")])
        self.assertEqual((await self.db.errors.list_errors(now=NOW))["totals"], {"open": 1, "resolved": 1})

        await self._record()
        self.assertEqual((await self.db.errors.list_errors(now=NOW))["totals"], {"open": 2, "resolved": 0})

    async def test_stored_text_has_no_emails_or_tokens(self):
        await self._record(message="no user student@example.com", stack="at /api/user?token=s3cr3tvalue&x=1",
                           user_agent="Mozilla/5.0", path="/lessons/1?email=student@example.com")
        async with self.connect() as c:
            async with c.execute("SELECT message, stack, path FROM error_log") as cursor:
                stored = " ".join(await cursor.fetchone())
        self.assertNotIn("student@example.com", stored)
        self.assertNotIn("s3cr3tvalue", stored)

    async def test_browsers_report_errors_with_or_without_an_account(self):
        report = {"kind": "error", "name": "TypeError", "message": "Cannot read properties of null (reading 'id')",
                  "stack": "TypeError: ...\n    at f (https://qazmath.vercel.app/_next/static/chunks/page.js:1:20)",
                  "page": "/lessons/14", "release": "c869fa2", "user_agent": "Mozilla/5.0 (iPhone)"}
        async with self._client() as client:
            guest = await client.post("/api/client-errors", json=report)
            signed_in = await client.post("/api/client-errors", params={"email": STUDENT}, json=report)
        self.assertEqual((guest.status_code, guest.json()), (200, {"recorded": True}))
        self.assertEqual(signed_in.json(), {"recorded": True})
        (entry,) = (await self.db.errors.list_errors())["errors"]
        self.assertEqual((entry["count"], entry["path"], entry["release"]), (2, "/lessons/:id", "c869fa2"))
        self.assertEqual(entry["last_user_nickname"], "Айша")

    async def test_malformed_reports_are_refused(self):
        good = {"name": "Error", "page": "/"}
        bad = [{**good, "kind": "debug"}, {**good, "name": ""}, {**good, "name": "x" * 121}, {**good, "page": ""},
               {**good, "message": "x" * 2001}, {**good, "stack": "x" * 8001}, {"name": "Error"}]
        async with self._client() as client:
            for body in bad:
                self.assertEqual((await client.post("/api/client-errors", json=body)).status_code, 422, body)
        self.assertEqual((await self.db.errors.list_errors(status="all"))["errors"], [])

    async def test_unhandled_api_errors_are_recorded_by_the_middleware(self):
        async with self._client(boom=True) as client:
            response = await client.get("/api/boom/41", headers={"X-Request-ID": "req-boom-1"})
            await client.get("/api/boom/42")
        self.assertEqual(response.status_code, 500)
        (entry,) = (await self.db.errors.list_errors())["errors"]
        self.assertEqual((entry["source"], entry["name"], entry["method"], entry["path"], entry["count"]),
                         ("server", "RuntimeError", "GET", "/api/boom/:id", 2))
        self.assertNotIn("student@example.com", entry["message"] + entry["stack"])
        self.assertIn("boom_route", entry["stack"])

    async def test_admins_list_resolve_and_reopen_errors(self):
        key = await self._record()
        async with self._client() as client:
            listing = await client.get("/api/admin/errors", params={"email": ADMIN, "status": "all"})
            self.assertEqual([e["fingerprint"] for e in listing.json()["errors"]], [key])
            resolved = await client.post(f"/api/admin/errors/{key}/resolve", params={"email": ADMIN})
            self.assertEqual(resolved.json(), {"fingerprint": key, "resolved": True})
            self.assertEqual((await client.get("/api/admin/errors", params={"email": ADMIN})).json()["errors"], [])
            reopened = await client.post(f"/api/admin/errors/{key}/reopen", params={"email": ADMIN})
            self.assertEqual(reopened.json(), {"fingerprint": key, "resolved": False})
            self.assertEqual((await client.post(f"/api/admin/errors/{'0' * 64}/resolve",
                                                params={"email": ADMIN})).status_code, 404)
            self.assertEqual((await client.post("/api/admin/errors/not-a-key/resolve",
                                                params={"email": ADMIN})).status_code, 422)
            self.assertEqual((await client.get("/api/admin/errors", params={"email": ADMIN, "source": "db"})).status_code, 422)
            self.assertEqual((await client.get("/api/admin/errors", params={"email": ADMIN, "limit": 0})).status_code, 422)

    async def test_the_tile_asks_for_counts_only(self):
        for name in ("TypeError", "RangeError", "SyntaxError"):
            await self._record(name=name)
        async with self._client() as client:
            tile = (await client.get("/api/admin/errors", params={"email": ADMIN, "limit": 1})).json()
        self.assertEqual((len(tile["errors"]), tile["totals"]), (1, {"open": 3, "resolved": 0}))

    async def test_only_reviewers_and_super_admins_see_the_log(self):
        await self._record()
        async with self._client() as client:
            for email in (EDITOR, STUDENT):
                self.assertEqual((await client.get("/api/admin/errors", params={"email": email})).status_code, 403, email)
            self.assertIn((await client.get("/api/admin/errors")).status_code, (401, 403))

    async def test_errors_not_seen_for_the_retention_period_are_cleaned_up(self):
        await self._record(now=datetime(2026, 1, 10, 12, 0, 0))
        await self._record(name="RangeError", now=None)
        self.assertEqual(await self.db.errors.cleanup_old(30), 1)
        self.assertEqual([e["name"] for e in (await self.db.errors.list_errors(status="all"))["errors"]], ["RangeError"])
        async with self.connect() as c:
            async with c.execute("SELECT COUNT(*) FROM error_log_days") as cursor:
                self.assertEqual((await cursor.fetchone())[0], 1)

    async def test_the_api_runs_before_the_migration_is_applied(self):
        async with self.seed() as c:
            await c.execute("DROP TABLE error_log_days")
            await c.execute("DROP TABLE error_log")
        self.assertIsNone(await self._record())
        listing = await self.db.errors.list_errors()
        self.assertEqual((listing["ready"], listing["errors"]), (False, []))
        self.assertFalse(await self.db.errors.set_resolved("0" * 64, True))
        self.assertEqual(await self.db.errors.cleanup_old(30), 0)
        async with self._client() as client:
            response = await client.post("/api/client-errors", json={"name": "Error", "page": "/"})
        self.assertEqual(response.json(), {"recorded": False})

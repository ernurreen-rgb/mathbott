"""Nightly backup status on /admin/ops (services/backup_status.py).

Run from bot/: python -m pytest tests/test_backup_status.py

Everything here runs without the network or a database: GitHub's answers are canned JSON.
"""
import json
import os
import unittest
from datetime import datetime, timezone
from unittest.mock import patch

import httpx
from fastapi import FastAPI
from slowapi import Limiter
from slowapi.util import get_remote_address

from dependencies import require_admin_review_manage
from routes.admin.ops import register_ops_routes
from services import backup_status
from services.backup_status import (
    BackupStatusCache,
    BackupStatusFetchError,
    FetchResult,
    classify_fetch_failure,
    drive_folder_url,
    get_backup_status,
    run_result,
    summarize_backup_runs,
)

NOW = datetime(2026, 12, 2, 6, 0, 0, tzinfo=timezone.utc)
RUNS = "https://github.com/ernurreen-rgb/mathbott/actions/runs/"
FOLDER = "https://drive.google.com/drive/folders/1AbC-dEf_GhIjKlMnOpQrStUvWxYz0123"


def _run(run_id, *, started, finished=None, status="completed", conclusion="success", event="schedule"):
    return {
        "id": run_id,
        "name": "Database backup",
        "run_number": run_id - 1000,
        "event": event,
        "status": status,
        "conclusion": conclusion,
        "html_url": f"{RUNS}{run_id}",
        "created_at": started,
        "run_started_at": started,
        "updated_at": finished or started,
        "run_attempt": 1,
    }


def _payload(*runs):
    return {"total_count": len(runs), "workflow_runs": list(runs)}


SUCCESS_LAST_NIGHT = _run(1003, started="2026-12-01T21:31:05Z", finished="2026-12-01T21:35:47Z")
SUCCESS_NIGHT_BEFORE = _run(1002, started="2026-11-30T21:30:40Z", finished="2026-11-30T21:34:02Z")
FAILURE_LAST_NIGHT = _run(1004, started="2026-12-01T21:31:00Z", finished="2026-12-01T21:32:10Z", conclusion="failure")


class RunResultTests(unittest.TestCase):
    def test_status_and_conclusion_become_one_of_four_results(self):
        cases = {
            ("completed", "success"): "success",
            ("completed", "failure"): "failure",
            ("completed", "timed_out"): "failure",
            ("completed", "startup_failure"): "failure",
            ("completed", "cancelled"): "cancelled",
            ("completed", "skipped"): "cancelled",
            ("in_progress", None): "running",
            ("queued", None): "running",
            ("waiting", None): "running",
        }
        for (status, conclusion), expected in cases.items():
            self.assertEqual(run_result({"status": status, "conclusion": conclusion}), expected, (status, conclusion))


class SummaryTests(unittest.TestCase):
    def test_last_nights_success_is_ok(self):
        summary = summarize_backup_runs(_payload(SUCCESS_LAST_NIGHT, SUCCESS_NIGHT_BEFORE), now=NOW)
        self.assertEqual(summary["state"], "ok")
        self.assertEqual(summary["warnings"], [])
        self.assertEqual(summary["latest_run"], {
            "id": 1003, "run_number": 3, "result": "success", "status": "completed", "conclusion": "success",
            "event": "schedule", "started_at": "2026-12-01T21:31:05Z", "finished_at": "2026-12-01T21:35:47Z",
            "duration_seconds": 282, "html_url": f"{RUNS}1003",
        })
        self.assertEqual(summary["last_success"]["id"], 1003)
        self.assertEqual(summary["hours_since_success"], 8.4)
        self.assertEqual(summary["runs_checked"], 2)
        self.assertEqual(summary["workflow_url"], "https://github.com/ernurreen-rgb/mathbott/actions/workflows/db-backup.yml")

    def test_a_failed_run_warns_and_points_at_the_last_good_backup(self):
        summary = summarize_backup_runs(_payload(FAILURE_LAST_NIGHT, SUCCESS_NIGHT_BEFORE), now=NOW)
        self.assertEqual(summary["state"], "warning")
        self.assertEqual(summary["warnings"], ["latest_failed"])
        self.assertEqual(summary["latest_run"]["result"], "failure")
        self.assertEqual(summary["latest_run"]["duration_seconds"], 70)
        self.assertEqual(summary["last_success"]["id"], 1002)
        self.assertEqual(summary["last_success"]["finished_at"], "2026-11-30T21:34:02Z")

    def test_no_success_for_more_than_36_hours_warns(self):
        later = datetime(2026, 12, 2, 9, 35, 0, tzinfo=timezone.utc)  # 36 h after 2026-11-30 21:34
        summary = summarize_backup_runs(_payload(FAILURE_LAST_NIGHT, SUCCESS_NIGHT_BEFORE), now=later)
        self.assertEqual(summary["warnings"], ["latest_failed", "no_recent_success"])
        self.assertEqual(summary["hours_since_success"], 36.0)

        old_success_only = summarize_backup_runs(_payload(SUCCESS_NIGHT_BEFORE), now=later)
        self.assertEqual(old_success_only["warnings"], ["no_recent_success"])
        just_in_time = summarize_backup_runs(_payload(SUCCESS_NIGHT_BEFORE), now=datetime(2026, 12, 2, 9, 30, tzinfo=timezone.utc))
        self.assertEqual(just_in_time["warnings"], [])

    def test_a_run_in_progress_is_shown_with_its_time_so_far(self):
        running = _run(1005, started="2026-12-02T05:57:30Z", status="in_progress", conclusion=None, event="workflow_dispatch")
        summary = summarize_backup_runs(_payload(running, SUCCESS_LAST_NIGHT), now=NOW)
        self.assertEqual(summary["state"], "ok")
        self.assertEqual(summary["latest_run"]["result"], "running")
        self.assertIsNone(summary["latest_run"]["finished_at"])
        self.assertEqual(summary["latest_run"]["duration_seconds"], 150)
        self.assertEqual(summary["last_success"]["id"], 1003)

    def test_a_run_in_progress_after_a_failure_still_warns_about_the_failure(self):
        running = _run(1005, started="2026-12-02T05:57:30Z", status="queued", conclusion=None)
        summary = summarize_backup_runs(_payload(running, FAILURE_LAST_NIGHT, SUCCESS_NIGHT_BEFORE), now=NOW)
        self.assertEqual(summary["latest_run"]["result"], "running")
        self.assertEqual(summary["warnings"], ["latest_failed"])

    def test_a_cancelled_run_is_not_a_failure_but_does_not_count_as_a_backup(self):
        cancelled = _run(1004, started="2026-12-01T21:31:00Z", finished="2026-12-01T21:31:20Z", conclusion="cancelled")
        summary = summarize_backup_runs(_payload(cancelled, SUCCESS_NIGHT_BEFORE), now=NOW)
        self.assertEqual(summary["latest_run"]["result"], "cancelled")
        self.assertEqual(summary["warnings"], [])
        self.assertEqual(summary["last_success"]["id"], 1002)

    def test_no_runs_at_all(self):
        summary = summarize_backup_runs({"total_count": 0, "workflow_runs": []}, now=NOW)
        self.assertEqual(summary["state"], "warning")
        self.assertEqual(summary["warnings"], ["no_runs"])
        self.assertIsNone(summary["latest_run"])
        self.assertIsNone(summary["last_success"])
        self.assertIsNone(summary["hours_since_success"])

    def test_only_failures_on_the_page(self):
        summary = summarize_backup_runs(_payload(FAILURE_LAST_NIGHT), now=NOW)
        self.assertEqual(summary["warnings"], ["latest_failed", "no_recent_success"])
        self.assertIsNone(summary["last_success"])

    def test_runs_are_ordered_by_start_whatever_order_they_come_in(self):
        summary = summarize_backup_runs(_payload(SUCCESS_NIGHT_BEFORE, FAILURE_LAST_NIGHT), now=NOW)
        self.assertEqual(summary["latest_run"]["id"], 1004)

    def test_links_outside_the_repository_are_dropped(self):
        odd = {**SUCCESS_LAST_NIGHT, "html_url": "https://evil.example.com/actions/runs/1003"}
        self.assertIsNone(summarize_backup_runs(_payload(odd), now=NOW)["latest_run"]["html_url"])
        js = {**SUCCESS_LAST_NIGHT, "html_url": "javascript:alert(1)"}
        self.assertIsNone(summarize_backup_runs(_payload(js), now=NOW)["latest_run"]["html_url"])

    def test_an_unexpected_shape_is_refused(self):
        for payload in [None, [], {"message": "Not Found"}, {"workflow_runs": "nope"}]:
            with self.assertRaises(BackupStatusFetchError, msg=payload) as caught:
                summarize_backup_runs(payload, now=NOW)
            self.assertEqual(caught.exception.code, "bad_response")


class FetchFailureTests(unittest.TestCase):
    def test_the_unauthenticated_rate_limit_waits_until_the_reset(self):
        body = json.dumps({"message": "API rate limit exceeded for 1.2.3.4. (But here's the good news: ...)"}).encode()
        error = classify_fetch_failure(
            403, {"X-RateLimit-Remaining": "0", "X-RateLimit-Reset": "1764658800"}, body, now_epoch=1764657000)
        self.assertEqual(error.code, "rate_limited")
        self.assertEqual(error.retry_after_seconds, 1800)

    def test_a_secondary_rate_limit_follows_retry_after_within_bounds(self):
        self.assertEqual(classify_fetch_failure(429, {"Retry-After": "5"}, b"", now_epoch=0).retry_after_seconds, 60)
        self.assertEqual(classify_fetch_failure(429, {"Retry-After": "86400"}, b"", now_epoch=0).retry_after_seconds, 3600)
        message = json.dumps({"message": "You have exceeded a secondary rate limit."}).encode()
        self.assertEqual(classify_fetch_failure(403, {}, message, now_epoch=0).code, "rate_limited")

    def test_other_refusals(self):
        self.assertEqual(classify_fetch_failure(404, {}, b'{"message":"Not Found"}', now_epoch=0).code, "not_found")
        self.assertEqual(classify_fetch_failure(500, {}, b"<html>", now_epoch=0).code, "bad_response")
        self.assertEqual(classify_fetch_failure(403, {"X-RateLimit-Remaining": "12"}, b"{}", now_epoch=0).code, "bad_response")


class FakeGitHub:
    def __init__(self, *answers):
        self.answers = list(answers)
        self.calls = []

    async def __call__(self, headers):
        self.calls.append(dict(headers))
        answer = self.answers.pop(0)
        if isinstance(answer, Exception):
            raise answer
        return answer


def _ok(payload, etag='W/"abc"'):
    return FetchResult(status=200, headers={"ETag": etag}, body=json.dumps(payload).encode())


class CacheTests(unittest.IsolatedAsyncioTestCase):
    async def test_github_is_asked_at_most_once_per_ten_minutes(self):
        cache = BackupStatusCache()
        github = FakeGitHub(_ok(_payload(SUCCESS_LAST_NIGHT)), FetchResult(304, {}, b""))
        first = await get_backup_status(now=NOW, fetcher=github, cache=cache, clock=lambda: 1000.0)
        again = await get_backup_status(now=NOW, fetcher=github, cache=cache, clock=lambda: 1000.0 + 599)
        self.assertEqual(len(github.calls), 1)
        self.assertEqual(first["state"], "ok")
        self.assertEqual(first["checked_at"], "2026-12-02T06:00:00Z")
        self.assertIsNone(first["source_error"])
        self.assertEqual(again["latest_run"], first["latest_run"])
        self.assertNotIn("If-None-Match", github.calls[0])
        self.assertEqual(github.calls[0]["Accept"], "application/vnd.github+json")
        self.assertTrue(github.calls[0]["User-Agent"])

        # After ten minutes it asks again, with the ETag; 304 keeps the runs it has.
        later = await get_backup_status(now=NOW, fetcher=github, cache=cache, clock=lambda: 1000.0 + 601)
        self.assertEqual(len(github.calls), 2)
        self.assertEqual(github.calls[1]["If-None-Match"], 'W/"abc"')
        self.assertEqual(later["latest_run"]["id"], 1003)

    async def test_a_token_is_sent_only_when_set(self):
        github = FakeGitHub(_ok(_payload()), _ok(_payload()))
        with patch.dict(os.environ, {"GITHUB_API_TOKEN": ""}):
            await get_backup_status(now=NOW, fetcher=github, cache=BackupStatusCache(), clock=lambda: 0.0)
        with patch.dict(os.environ, {"GITHUB_API_TOKEN": " ghp_test "}):
            await get_backup_status(now=NOW, fetcher=github, cache=BackupStatusCache(), clock=lambda: 0.0)
        self.assertNotIn("Authorization", github.calls[0])
        self.assertEqual(github.calls[1]["Authorization"], "Bearer ghp_test")

    async def test_the_drive_folder_link_comes_from_the_setting(self):
        github = FakeGitHub(_ok(_payload()), FetchResult(500, {}, b""))
        with patch.dict(os.environ, {"BACKUP_DRIVE_FOLDER_URL": f" {FOLDER} "}):
            ok = await get_backup_status(now=NOW, fetcher=github, cache=BackupStatusCache(), clock=lambda: 0.0)
            unknown = await get_backup_status(now=NOW, fetcher=github, cache=BackupStatusCache(), clock=lambda: 0.0)
        self.assertEqual(ok["drive_folder_url"], FOLDER)
        # Even when GitHub gives no answer, the folder itself can still be opened.
        self.assertEqual((unknown["state"], unknown["drive_folder_url"]), ("unknown", FOLDER))

    def test_only_a_drive_folder_link_is_shown(self):
        for value in ("", "javascript:alert(1)", "http://drive.google.com/drive/folders/1AbC-dEf_GhIjKlMn",
                      "https://drive.google.com.evil.example/drive/folders/1AbC-dEf_GhIjKlMn",
                      "https://drive.google.com/file/d/1AbC-dEf_GhIjKlMn/view", "https://example.com/folders/x"):
            with patch.dict(os.environ, {"BACKUP_DRIVE_FOLDER_URL": value}):
                self.assertIsNone(drive_folder_url(), value)
        for value in (FOLDER, "https://drive.google.com/drive/u/0/folders/1AbC-dEf_GhIjKlMn?usp=sharing"):
            with patch.dict(os.environ, {"BACKUP_DRIVE_FOLDER_URL": value}):
                self.assertEqual(drive_folder_url(), value)

    async def test_unreachable_github_without_earlier_data_is_unknown(self):
        cache = BackupStatusCache()
        github = FakeGitHub(BackupStatusFetchError("unreachable", 120))
        summary = await get_backup_status(now=NOW, fetcher=github, cache=cache, clock=lambda: 0.0)
        self.assertEqual(summary["state"], "unknown")
        self.assertEqual(summary["source_error"], "unreachable")
        self.assertIsNone(summary["latest_run"])
        # It backs off instead of asking again on every page load.
        await get_backup_status(now=NOW, fetcher=github, cache=cache, clock=lambda: 119.0)
        self.assertEqual(len(github.calls), 1)

    async def test_rate_limited_keeps_showing_the_last_answer_and_waits_for_the_reset(self):
        cache = BackupStatusCache()
        limited = FetchResult(403, {"X-RateLimit-Remaining": "0", "X-RateLimit-Reset": str(1000 + 601 + 1500)},
                              b'{"message":"API rate limit exceeded"}')
        github = FakeGitHub(_ok(_payload(SUCCESS_LAST_NIGHT)), limited)
        await get_backup_status(now=NOW, fetcher=github, cache=cache, clock=lambda: 1000.0)
        summary = await get_backup_status(now=NOW, fetcher=github, cache=cache, clock=lambda: 1601.0)
        self.assertEqual(summary["source_error"], "rate_limited")
        self.assertEqual(summary["state"], "ok")
        self.assertEqual(summary["latest_run"]["id"], 1003)
        self.assertEqual(summary["checked_at"], "2026-12-02T06:00:00Z")
        self.assertEqual(cache.next_fetch_at, 1601.0 + 1500)

    async def test_rate_limited_on_the_first_call_is_unknown(self):
        limited = FetchResult(429, {"Retry-After": "120"}, b"")
        summary = await get_backup_status(now=NOW, fetcher=FakeGitHub(limited), cache=BackupStatusCache(), clock=lambda: 0.0)
        self.assertEqual((summary["state"], summary["source_error"]), ("unknown", "rate_limited"))

    async def test_a_garbled_answer_is_unknown(self):
        for answer in [FetchResult(200, {}, b"<html>"), _ok({"message": "Not Found"})]:
            summary = await get_backup_status(now=NOW, fetcher=FakeGitHub(answer), cache=BackupStatusCache(), clock=lambda: 0.0)
            self.assertEqual((summary["state"], summary["source_error"]), ("unknown", "bad_response"), answer)

    async def test_very_old_data_is_not_shown_as_current(self):
        cache = BackupStatusCache()
        github = FakeGitHub(_ok(_payload(SUCCESS_LAST_NIGHT)), BackupStatusFetchError("unreachable", 120))
        await get_backup_status(now=NOW, fetcher=github, cache=cache, clock=lambda: 0.0)
        summary = await get_backup_status(now=NOW, fetcher=github, cache=cache, clock=lambda: 25 * 3600.0)
        self.assertEqual(summary["state"], "unknown")


class _Users:
    def __init__(self, users):
        self.users = users

    async def get_user_by_email(self, email):
        return self.users.get(email)


class _FakeDb:
    def __init__(self, users):
        self.users = _Users(users)


class BackupRouteTests(unittest.IsolatedAsyncioTestCase):
    def _app(self, users):
        app = FastAPI()
        db = _FakeDb(users)
        app.state.db = db
        register_ops_routes(app, db, Limiter(key_func=get_remote_address))
        return app

    async def asyncSetUp(self):
        backup_status._cache.clear()
        self.addCleanup(backup_status._cache.clear)
        environment = patch.dict(os.environ, {"ENVIRONMENT": "development"})
        environment.start()
        self.addCleanup(environment.stop)

    async def test_reviewers_and_super_admins_see_the_status(self):
        users = {
            "reviewer@example.test": {"id": 1, "is_admin": 1, "admin_role": "reviewer"},
            "super@example.test": {"id": 2, "is_admin": 1, "admin_role": "super_admin"},
        }
        github = FakeGitHub(_ok(_payload(FAILURE_LAST_NIGHT, SUCCESS_NIGHT_BEFORE)))
        with patch.object(backup_status, "fetch_runs", github):
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=self._app(users)), base_url="http://ops.test") as client:
                for email in users:
                    response = await client.get("/api/admin/ops/backups", params={"email": email})
                    self.assertEqual(response.status_code, 200, response.text)
                    body = response.json()
                    # The route uses the real clock, so only the failure is certain here.
                    self.assertIn("latest_failed", body["warnings"])
                    self.assertEqual(body["state"], "warning")
                    self.assertEqual(body["latest_run"]["html_url"], f"{RUNS}1004")
        self.assertEqual(len(github.calls), 1)

    async def test_content_editors_and_students_are_refused(self):
        users = {
            "editor@example.test": {"id": 3, "is_admin": 1, "admin_role": "content_editor"},
            "student@example.test": {"id": 4, "is_admin": 0, "admin_role": None},
        }
        github = FakeGitHub()
        with patch.object(backup_status, "fetch_runs", github):
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=self._app(users)), base_url="http://ops.test") as client:
                for email in users:
                    response = await client.get("/api/admin/ops/backups", params={"email": email})
                    self.assertEqual(response.status_code, 403, email)
        self.assertEqual(github.calls, [])

    async def test_dependency_is_the_review_capability(self):
        app = self._app({})
        route = next(r for r in app.routes if getattr(r, "path", "") == "/api/admin/ops/backups")
        self.assertIn(require_admin_review_manage, [d.call for d in route.dependant.dependencies])


if __name__ == "__main__":
    unittest.main()

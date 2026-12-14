"""Regression tests for P0 security, DB integrity, math grading, and presence hardening."""
import asyncio
import os
import time
import unittest
from contextlib import asynccontextmanager
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

from fastapi import FastAPI
from fastapi.testclient import TestClient
from slowapi import Limiter
from slowapi.util import get_remote_address

from repositories.module_review_repository import resolve_review_item
from repositories.progress_repository import ProgressRepository
from repositories.task_repository import TaskRepository
from repositories.trial_test_repository import TrialTestRepository
from routes.admin.content_tasks import register_task_content_routes
from routes.presence import setup_presence_routes
from routes.questions import setup_questions_routes
from routes.tasks import setup_tasks_routes
from settings import get_settings
from utils.math_algebra import canonicalize_algebraic_expression
from utils.quiz import check_question_answer
from utils.validation import is_task_answer_correct

REPO_ROOT = Path(__file__).resolve().parents[2]


class _FakeCursor:
    def __init__(self, rows=None, rowcount=0):
        self._rows = list(rows or [])
        self.rowcount = rowcount

    def __await__(self):
        async def _resolve():
            return self
        return _resolve().__await__()

    async def __aenter__(self):
        return self

    async def __aexit__(self, *args):
        return False

    async def fetchall(self):
        return list(self._rows)

    async def fetchone(self):
        return self._rows[0] if self._rows else None


class P0FailClosedEnvironmentTests(unittest.TestCase):
    def test_unset_environment_defaults_to_production(self):
        cleaned = {
            k: v for k, v in os.environ.items()
            if k not in {"ENVIRONMENT", "VERCEL", "VERCEL_ENV"}
        }
        with patch.dict(os.environ, cleaned, clear=True):
            settings = get_settings()
            self.assertEqual(settings.environment, "production")
            self.assertTrue(settings.is_production)

    def test_vercel_runtime_forces_production_even_when_environment_is_dev_or_empty(self):
        for extra in (
            {"VERCEL": "1", "ENVIRONMENT": ""},
            {"VERCEL": "1", "ENVIRONMENT": "development"},
            {"VERCEL_ENV": "production", "ENVIRONMENT": "development"},
            {"VERCEL_ENV": "preview", "ENVIRONMENT": "local"},
        ):
            base = {k: v for k, v in os.environ.items() if k not in {"ENVIRONMENT", "VERCEL", "VERCEL_ENV"}}
            with patch.dict(os.environ, {**base, **extra}, clear=True):
                self.assertTrue(get_settings().is_production, f"Expected production for {extra}")

    def test_explicit_local_development_without_vercel_is_not_production(self):
        base = {k: v for k, v in os.environ.items() if k not in {"ENVIRONMENT", "VERCEL", "VERCEL_ENV"}}
        with patch.dict(os.environ, {**base, "ENVIRONMENT": "development"}, clear=True):
            self.assertFalse(get_settings().is_production)


class P0MathEngineHardeningTests(unittest.TestCase):
    @staticmethod
    def _input(key: str) -> dict:
        return {"question_type": "input", "answer": key}

    def test_mixed_fractions_parse_as_addition_never_multiplication(self):
        self.assertEqual(canonicalize_algebraic_expression(r"2\frac{1}{2}"), "5/2")
        self.assertEqual(canonicalize_algebraic_expression(r"-2\frac{1}{2}"), "-5/2")
        self.assertEqual(canonicalize_algebraic_expression(r"3 - 2\frac{1}{2}"), "1/2")
        self.assertEqual(canonicalize_algebraic_expression(r"1\frac{1}{2}x"), canonicalize_algebraic_expression("1.5x"))

        # Mixed fraction key accepts equivalent decimal/improper/mixed forms and rejects multiplication product "1".
        for answer in ("2,5", "2.5", "5/2", r"\frac{5}{2}", r"2\frac{1}{2}"):
            self.assertTrue(is_task_answer_correct(self._input(r"2\frac{1}{2}"), answer), answer)
        for wrong in ("1", "2+1/2", r"2+\frac{1}{2}", "mixfrac(2,1,2)"):
            self.assertFalse(is_task_answer_correct(self._input(r"2\frac{1}{2}"), wrong), wrong)

        # Decimal / fraction keys accept reduced proper mixed numbers and reject improper/unreduced ones.
        self.assertTrue(is_task_answer_correct(self._input("2,5"), r"2\frac{1}{2}"))
        self.assertTrue(is_task_answer_correct(self._input(r"\frac{5}{2}"), r"2\frac{1}{2}"))
        self.assertTrue(is_task_answer_correct(self._input("-2,5"), r"-2\frac{1}{2}"))
        self.assertTrue(is_task_answer_correct(self._input("x = -2,5"), r"x = -2\frac{1}{2}"))
        self.assertTrue(is_task_answer_correct(self._input("(0; 2,5)"), r"(0; 2\frac{1}{2})"))
        self.assertFalse(is_task_answer_correct(self._input("2,5"), r"2\frac{2}{4}"))
        self.assertFalse(is_task_answer_correct(self._input("2,5"), r"1\frac{3}{2}"))
        self.assertFalse(is_task_answer_correct(self._input("0,5"), r"0\frac{1}{2}"))

        # Explicit multiplication, algebraic numerators, and exponentiated bases remain multiplication.
        self.assertEqual(canonicalize_algebraic_expression(r"2\cdot\frac{1}{2}"), "1")
        self.assertEqual(canonicalize_algebraic_expression(r"2\frac{x}{3}"), canonicalize_algebraic_expression("(2/3)x"))
        self.assertEqual(canonicalize_algebraic_expression(r"x^2\frac{1}{2}"), canonicalize_algebraic_expression("0.5x^2"))
        self.assertEqual(canonicalize_algebraic_expression(r"2\frac{\sqrt{3}}{2}"), canonicalize_algebraic_expression(r"\sqrt{3}"))

    def test_latin_words_and_units_are_never_matched_as_anagrams(self):
        # Two- and three-letter runs are products of variables (see the test below), so only
        # words of four or more letters are protected from anagram matches.
        for key, answer in [
            ("east", "seat"),
            ("wolf", "flow"),
            ("2 + east", "2 + seat"),
            ("5mm", "5m^2"),
            ("10cm", "10mc"),
            ("2km", "2mk"),
        ]:
            self.assertFalse(is_task_answer_correct(self._input(key), answer), f"{answer!r} must not match {key!r}")

        # Exact word/unit matches and legitimate algebraic variable products still pass.
        self.assertTrue(is_task_answer_correct(self._input("ten"), "ten"))
        self.assertTrue(is_task_answer_correct(self._input("10cm"), "10cm"))
        self.assertTrue(is_task_answer_correct(self._input("xy"), "yx"))
        self.assertTrue(is_task_answer_correct(self._input("2ab"), "2ba"))
        self.assertEqual(canonicalize_algebraic_expression("(2x^2 - 2xy)/(xy - x^2)"), "-2")

    def test_letter_products_match_in_any_order(self):
        # Regression: 066e545 graded these correct answers as wrong.
        for key, answer in [
            ("abc", "cab"),
            ("abc", "bca"),
            ("abc", "a*b*c"),
            ("xyz", "zyx"),
            ("abh", "hba"),
            ("ah/2", "ha/2"),
            (r"\frac{ah}{2}", r"\frac{ha}{2}"),
            ("pa", "ap"),
        ]:
            self.assertTrue(is_task_answer_correct(self._input(key), answer), f"{answer!r} must match {key!r}")

        # Unit abbreviations right after a number are still units, not variables.
        self.assertTrue(is_task_answer_correct(self._input("5 ha"), "5ha"))
        self.assertFalse(is_task_answer_correct(self._input("5ha"), "5ah"))
        self.assertFalse(is_task_answer_correct(self._input("abc"), "abd"))

    def test_exponent_precheck_blocks_huge_allocation_fast(self):
        started = time.perf_counter()
        self.assertFalse(is_task_answer_correct(self._input("1"), "((10^99)^12)^100"))
        self.assertLess(time.perf_counter() - started, 0.5)

    def test_quiz_tf_accepts_both_ab_and_true_false_conventions(self):
        for stored, submitted, expected in [
            ("A", "A", True),
            ("A", "true", True),
            ("true", "A", True),
            ("true", "true", True),
            ("B", "B", True),
            ("B", "false", True),
            ("false", "B", True),
            ("A", "B", False),
            ("true", "B", False),
            ("B", "true", False),
        ]:
            question = {"question_type": "tf", "correct_answer": stored, "options": []}
            self.assertEqual(check_question_answer(question, submitted), expected, (stored, submitted))

    def test_legacy_task_question_check_uses_math_equivalence(self):
        repo = ProgressRepository("postgresql://u:p@localhost/db")
        repo.get_task_questions = AsyncMock(return_value=[{"text": "1/2 = ?", "answer": r"\frac{1}{2}"}])
        self.assertTrue(asyncio.run(repo.check_task_question_answer(1, 0, "0,5")))
        self.assertTrue(asyncio.run(repo.check_task_question_answer(1, 0, "0.5")))
        self.assertFalse(asyncio.run(repo.check_task_question_answer(1, 0, "0,6")))


class P0DatabaseIntegrityAndGuardsTests(unittest.TestCase):
    def test_migration_0033_protects_module_review_attempts_from_bank_cascade(self):
        sql = (
            REPO_ROOT / "bot" / "migrations" / "postgres" / "0033_module_review_bank_task_fk_set_null.sql"
        ).read_text(encoding="utf-8")
        self.assertIn("module_review_attempts", sql)
        self.assertIn("ALTER COLUMN bank_task_id DROP NOT NULL", sql)
        self.assertIn("ON DELETE SET NULL", sql)

    def test_resolve_review_item_handles_null_bank_task_id_after_twin_purge(self):
        resolved = resolve_review_item(10, [11], [{"bank_task_id": None, "is_correct": True}])
        self.assertEqual(resolved["state"], "resolved")
        pending = resolve_review_item(10, [11], [{"bank_task_id": None, "is_correct": False}])
        self.assertEqual(pending["state"], "pending")
        self.assertEqual(pending["next_bank_task_id"], 11)

    def test_task_and_trial_test_queries_filter_deleted_or_orphaned_bank_tasks(self):
        executed_task_sql = []

        class _Conn:
            row_factory = None

            def execute(self, sql, params=()):
                executed_task_sql.append(" ".join(sql.split()))
                return _FakeCursor(rows=[], rowcount=0)

        @asynccontextmanager
        async def _conn_ctx():
            yield _Conn()

        @asynccontextmanager
        async def _tx_ctx(*, lock_key=None):
            yield _Conn()

        task_repo = TaskRepository("postgresql://u:p@localhost/db")
        task_repo._connection = _conn_ctx
        task_repo._write_transaction = _tx_ctx
        asyncio.run(task_repo.get_tasks_by_section(1))
        asyncio.run(task_repo.get_tasks_by_mini_lesson(2))
        asyncio.run(task_repo.get_tasks_by_mini_lessons([2, 3]))
        restored = asyncio.run(task_repo.restore_task(4))
        self.assertFalse(restored)

        for sql in executed_task_sql[:3]:
            self.assertIn("bt.deleted_at IS NULL", sql)
            self.assertIn("t.bank_task_id IS NOT NULL", sql)
        self.assertIn("EXISTS ( SELECT 1 FROM bank_tasks bt WHERE bt.id = tasks.bank_task_id AND bt.deleted_at IS NULL )", executed_task_sql[3])

        executed_trial_sql = []

        class _TrialConn:
            row_factory = None

            def execute(self, sql, params=()):
                executed_trial_sql.append(" ".join(sql.split()))
                return _FakeCursor(rows=[])

        @asynccontextmanager
        async def _trial_conn_ctx():
            yield _TrialConn()

        trial_repo = TrialTestRepository("postgresql://u:p@localhost/db")
        trial_repo._connection = _trial_conn_ctx
        asyncio.run(trial_repo.get_trial_test_tasks(9))
        self.assertIn("bt.deleted_at IS NULL", executed_trial_sql[0])
        self.assertIn("ttt.bank_task_id IS NOT NULL", executed_trial_sql[0])

    def test_restore_task_route_rejects_deleted_or_orphaned_bank_task(self):
        fake_db = MagicMock()
        fake_db.users.get_user_by_email = AsyncMock(
            return_value={"id": 1, "email": "admin@example.com", "is_admin": 1, "admin_role": "super_admin"}
        )
        fake_db.users.is_admin = AsyncMock(return_value=True)
        fake_db.tasks.get_task_by_id = AsyncMock(
            return_value={"id": 5, "created_by": 1, "deleted_at": "2026-12-01 00:00:00", "bank_task_id": None}
        )
        fake_db.tasks.restore_task = AsyncMock(return_value=False)

        app = FastAPI()
        app.state.db = fake_db
        register_task_content_routes(app, fake_db, Limiter(key_func=get_remote_address))

        with patch.dict(os.environ, {"ENVIRONMENT": "development"}, clear=False):
            client = TestClient(app)
            resp = client.post("/api/admin/tasks/5/restore", params={"email": "admin@example.com"})
            self.assertEqual(resp.status_code, 409)
            fake_db.tasks.restore_task.assert_not_awaited()

    def test_get_task_and_questions_enforce_deleted_and_lesson_gate(self):
        fake_db = MagicMock()
        fake_db.progress.get_task_questions = AsyncMock(return_value=[{"text": "Q1", "answer": "4"}])
        fake_db.progress.get_user_task_question_progress = AsyncMock(return_value={})
        fake_db.users.get_user_by_email = AsyncMock(
            return_value={"id": 7, "email": "student@example.com", "is_admin": 0}
        )
        fake_db.module_review.is_guest_allowed_mini_lesson = AsyncMock(return_value=False)
        fake_db.module_review.get_mini_lesson_lock = AsyncMock(return_value={"lesson_id": 1, "pending": 1})

        app = FastAPI()
        app.state.db = fake_db
        limiter = Limiter(key_func=get_remote_address)
        setup_tasks_routes(app, fake_db, limiter)
        setup_questions_routes(app, fake_db, limiter)

        with patch.dict(os.environ, {"ENVIRONMENT": "development"}, clear=False):
            client = TestClient(app)

            # 1) Soft-deleted placement or soft-deleted bank task -> 404
            fake_db.tasks.get_task_by_id = AsyncMock(
                return_value={"id": 1, "text": "x", "mini_lesson_id": 10, "bank_task_id": 2, "bank_deleted_at": "2026-12-01"}
            )
            self.assertEqual(client.get("/api/tasks/1").status_code, 404)
            self.assertEqual(client.get("/api/tasks/1/questions").status_code, 404)

            # 2) Guest accessing task past lesson 1 -> 401
            fake_db.tasks.get_task_by_id = AsyncMock(
                return_value={"id": 2, "text": "x", "mini_lesson_id": 20, "bank_task_id": 3, "deleted_at": None, "bank_deleted_at": None}
            )
            self.assertEqual(client.get("/api/tasks/2").status_code, 401)
            self.assertEqual(client.get("/api/tasks/2/questions").status_code, 401)

            # 3) Signed-in student with locked lesson -> 423
            self.assertEqual(client.get("/api/tasks/2", params={"email": "student@example.com"}).status_code, 423)
            self.assertEqual(client.get("/api/tasks/2/questions", params={"email": "student@example.com"}).status_code, 423)

            # 4) Guest on first lesson of module -> 200
            fake_db.module_review.is_guest_allowed_mini_lesson = AsyncMock(return_value=True)
            self.assertEqual(client.get("/api/tasks/2").status_code, 200)
            self.assertEqual(client.get("/api/tasks/2/questions").status_code, 200)

    def test_presence_heartbeat_does_not_leak_online_users(self):
        fake_db = MagicMock()
        fake_db.users.get_user_by_email = AsyncMock(
            return_value={"id": 7, "email": "student@example.com", "is_admin": 0}
        )
        fake_db.users.record_presence_activity = AsyncMock(return_value=None)
        fake_db.users.heartbeat_presence = AsyncMock(return_value=[{"id": 99, "nickname": "Secret"}])

        app = FastAPI()
        app.state.db = fake_db
        setup_presence_routes(app, fake_db, Limiter(key_func=get_remote_address))

        with patch.dict(os.environ, {"ENVIRONMENT": "development"}, clear=False):
            client = TestClient(app)
            resp = client.post("/api/presence/heartbeat", params={"email": "student@example.com", "path": "/modules"})
            self.assertEqual(resp.status_code, 200)
            self.assertEqual(resp.json(), {"type": "presence_snapshot", "users": []})
            fake_db.users.record_presence_activity.assert_awaited_once_with(7, path="/modules")
            fake_db.users.heartbeat_presence.assert_not_awaited()


if __name__ == "__main__":
    unittest.main()

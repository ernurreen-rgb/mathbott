"""Unit tests for student-facing topic and difficulty metadata on trial-test tasks.

Run from bot/: python -m pytest tests/test_trial_test_task_meta.py
"""
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import httpx
from fastapi import FastAPI
from slowapi import Limiter
from slowapi.util import get_remote_address

from repositories.trial_test_repository import TrialTestRepository
from routes.trial_tests import setup_trial_tests_routes
from utils.public_payload import task_review_snapshot
from utils.trial_test_topic import is_internal_topic, normalize_difficulty, pick_display_topic


class PickDisplayTopicTests(unittest.TestCase):
    def test_picks_deepest_leaf_and_strips_ancestors_and_internal_tags(self):
        parent_by_id = {
            1: None,   # Алгебра
            10: 1,     # Модуль
            20: 10,    # Модульді теңсіздіктер
            99: None,  # Тексеру_ҰБТ_2026
        }
        topics = [
            {"id": 1, "name": "Алгебра", "name_norm": "алгебра", "parent_id": None},
            {"id": 10, "name": "Модуль", "name_norm": "модуль", "parent_id": 1},
            {"id": 20, "name": "Модульді теңсіздіктер", "name_norm": "модульді теңсіздіктер", "parent_id": 10},
            {"id": 99, "name": "Тексеру_ҰБТ_2026", "name_norm": "тексеру_ұбт_2026", "parent_id": None},
        ]
        self.assertEqual(pick_display_topic(topics, parent_by_id), "Модульді теңсіздіктер")

    def test_prefers_deeper_subtopic_over_shallower_section(self):
        parent_by_id = {
            1: None,   # Алгебра
            10: 1,     # Теңсіздіктер (depth 1)
            11: 1,     # Модуль (depth 1)
            20: 11,    # Модульді теңсіздіктер (depth 2)
        }
        topics = [
            {"id": 1, "name": "Алгебра", "name_norm": "алгебра", "parent_id": None},
            {"id": 10, "name": "Теңсіздіктер", "name_norm": "теңсіздіктер", "parent_id": 1},
            {"id": 11, "name": "Модуль", "name_norm": "модуль", "parent_id": 1},
            {"id": 20, "name": "Модульді теңсіздіктер", "name_norm": "модульді теңсіздіктер", "parent_id": 11},
        ]
        self.assertEqual(pick_display_topic(topics, parent_by_id), "Модульді теңсіздіктер")

    def test_omits_bare_broad_roots_and_internal_tags(self):
        parent_by_id = {1: None, 2: None, 99: None}
        only_broad = [
            {"id": 1, "name": "Алгебра", "name_norm": "алгебра", "parent_id": None},
            {"id": 99, "name": "Тексеру_ҰБТ_2026", "name_norm": "тексеру_ұбт_2026", "parent_id": None},
        ]
        self.assertIsNone(pick_display_topic(only_broad, parent_by_id))
        self.assertTrue(is_internal_topic("Тексеру_ҰБТ_2026"))
        self.assertTrue(is_internal_topic("проверка_2026"))
        self.assertFalse(is_internal_topic("Тригонометрия"))

    def test_keeps_standalone_specific_root_and_handles_cycles_safely(self):
        self.assertEqual(
            pick_display_topic(
                [{"id": 5, "name": "Ықтималдықтар теориясы", "name_norm": "ықтималдықтар теориясы", "parent_id": None}],
                {5: None},
            ),
            "Ықтималдықтар теориясы",
        )
        cycle_topics = [
            {"id": 1, "name": "Тақырып A", "name_norm": "тақырып a", "parent_id": 2},
            {"id": 2, "name": "Тақырып B", "name_norm": "тақырып b", "parent_id": 1},
        ]
        self.assertEqual(pick_display_topic(cycle_topics, {1: 2, 2: 1}), "Тақырып A")

    def test_normalize_difficulty(self):
        self.assertEqual(normalize_difficulty(" c "), "C")
        self.assertEqual(normalize_difficulty("A"), "A")
        self.assertIsNone(normalize_difficulty("D"))
        self.assertIsNone(normalize_difficulty(None))


class TrialTestTaskMetaIntegrationTests(unittest.IsolatedAsyncioTestCase):
    async def test_repository_attaches_display_topic_and_falls_back_without_parent_col(self):
        class _Cursor:
            def __init__(self, rows):
                self._rows = rows

            async def __aenter__(self):
                return self

            async def __aexit__(self, *args):
                return False

            async def fetchall(self):
                return list(self._rows)

        class _Db:
            def __init__(self, missing_parent=False):
                self.missing_parent = missing_parent
                self.rollbacks = 0

            async def rollback(self):
                self.rollbacks += 1

            def execute(self, sql, params=()):
                if "t.parent_id" in sql and self.missing_parent:
                    raise Exception("column t.parent_id does not exist")
                if "FROM bank_task_topic_map" in sql and "t.parent_id" in sql:
                    return _Cursor([
                        (100, 1, "Геометрия", "геометрия", None),
                        (100, 2, "Планиметрия", "планиметрия", 1),
                        (100, 3, "Үшбұрыштар", "үшбұрыштар", 2),
                        (100, 9, "Тексеру_ҰБТ_2026", "тексеру_ұбт_2026", None),
                        (200, 30, "Логарифмдік теңдеулер", "логарифмдік теңдеулер", 20),
                    ])
                if "FROM bank_task_topic_map" in sql:
                    return _Cursor([
                        (100, 1, "Геометрия", "геометрия"),
                        (100, 3, "Үшбұрыштар", "үшбұрыштар"),
                    ])
                if "SELECT id, parent_id FROM bank_topics" in sql:
                    return _Cursor([(20, 1)])
                return _Cursor([])

        repo = TrialTestRepository("postgresql://fake")

        items = [
            {"id": 1, "bank_task_id": 100},
            {"id": 2, "bank_task_id": 200},
            {"id": 3, "bank_task_id": None},
        ]
        await repo._attach_display_topics(_Db(missing_parent=False), items)
        self.assertEqual(items[0]["topic"], "Үшбұрыштар")
        self.assertEqual(items[1]["topic"], "Логарифмдік теңдеулер")
        self.assertIsNone(items[2]["topic"])

        fallback_items = [{"id": 1, "bank_task_id": 100}]
        fallback_db = _Db(missing_parent=True)
        await repo._attach_display_topics(fallback_db, fallback_items)
        self.assertEqual(fallback_db.rollbacks, 1)
        self.assertEqual(fallback_items[0]["topic"], "Үшбұрыштар")

    async def test_trial_test_details_and_review_snapshot_expose_topic_and_difficulty(self):
        trial_tests = MagicMock()
        trial_tests.get_trial_test_by_id = AsyncMock(
            return_value={"id": 7, "title": "ҰБТ №1", "expected_tasks_count": 40, "is_hidden": False}
        )
        trial_tests.get_trial_test_tasks = AsyncMock(
            return_value=[
                {
                    "id": 501,
                    "text": "|x^2 - 1| < x^2 - |x| + 1",
                    "answer": "B",
                    "question_type": "mcq",
                    "answer_mode": "choices",
                    "text_scale": "md",
                    "options": [{"label": "A", "text": "1"}, {"label": "B", "text": "2"}],
                    "subquestions": None,
                    "image_filename": None,
                    "sort_order": 0,
                    "bank_difficulty": "C",
                    "topic": "Модульді теңсіздіктер",
                },
                {
                    "id": 502,
                    "text": "2 + 2",
                    "answer": "4",
                    "question_type": "input",
                    "answer_mode": "written",
                    "text_scale": "md",
                    "options": None,
                    "subquestions": None,
                    "image_filename": None,
                    "sort_order": 1,
                    "bank_difficulty": None,
                    "topic": None,
                },
            ]
        )
        users = MagicMock()
        users.get_user_by_email = AsyncMock(return_value=None)
        db = SimpleNamespace(trial_tests=trial_tests, users=users)

        app = FastAPI()
        app.state.db = db
        setup_trial_tests_routes(app, db, Limiter(key_func=get_remote_address, enabled=False))

        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            resp = await client.get("/api/trial-tests/7")

        self.assertEqual(resp.status_code, 200)
        tasks = resp.json()["tasks"]
        self.assertEqual(tasks[0]["topic"], "Модульді теңсіздіктер")
        self.assertEqual(tasks[0]["difficulty"], "C")
        self.assertNotIn("answer", tasks[0])
        self.assertIsNone(tasks[1]["topic"])
        self.assertIsNone(tasks[1]["difficulty"])

        snapshot = task_review_snapshot(trial_tests.get_trial_test_tasks.return_value[0])
        self.assertEqual(snapshot["topic"], "Модульді теңсіздіктер")
        self.assertEqual(snapshot["difficulty"], "C")
        self.assertNotIn("answer", snapshot)


if __name__ == "__main__":
    unittest.main()

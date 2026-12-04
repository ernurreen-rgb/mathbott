"""Admin breakdown of a live quiz game, and closing games their host left open.

The pure tests of services/quiz_analysis.py run anywhere. The route and repository tests need
TEST_DATABASE_URL (see tests/postgres_test_db.py).

Run from bot/: python -m pytest tests/test_quiz_session_analysis.py
"""
import asyncio
import json
import os
import unittest
from datetime import datetime
from unittest.mock import patch

import httpx
from fastapi import FastAPI
from slowapi import Limiter
from slowapi.util import get_remote_address

import storage
from database import Database
from postgres_test_db import create_database, drop_database, requires_postgres
from routes.admin.statistics import register_statistics_routes
from services.quiz_analysis import analyze_quiz_session

NOW = datetime(2026, 11, 28, 12, 0, 0)
MCQ = {"id": 11, "question_text": "2/3 + 1/6 = ?", "question_type": "mcq", "correct_answer": "C",
       "time_limit_seconds": 30, "points": 1000, "sort_order": 0,
       "options": [{"id": "A", "text": "2/3"}, {"id": "B", "text": "3/6"}, {"id": "C", "text": "5/6"}, {"id": "D", "text": "1"}]}
INPUT = {"id": 12, "question_text": "0,5 \\times 4 = ?", "question_type": "input", "correct_answer": "2",
         "time_limit_seconds": 20, "points": 1000, "sort_order": 1, "options": []}


def answer(participant, question, value, correct, seconds, at, points=0):
    return {"participant_id": participant, "question_id": question, "user_answer": value, "is_correct": int(correct),
            "time_taken_seconds": seconds, "points_awarded": points, "answered_at": at}


class AnalyzeQuizSessionTests(unittest.TestCase):
    def setUp(self):
        self.session = {"id": 59, "quiz_id": 3, "title": "Бөлшектер", "host_nickname": "Yera", "status": "in_progress",
                        "settings": json.dumps({"shuffle_questions": True}), "created_at": "2026-11-28 07:08:46",
                        "started_at": "2026-11-28 07:10:44", "finished_at": None}
        self.questions = [{"question_id": 12, "position": 1, "snapshot": INPUT},
                          {"question_id": 11, "position": 0, "snapshot": MCQ}]
        self.participants = [
            {"id": 1, "nickname": "Shatnik", "user_id": None, "account_nickname": None, "email": None,
             "score": 1500, "correct_count": 2, "is_finished": 1, "joined_at": "2026-11-28 07:09:56",
             "last_active_at": "2026-11-28 07:14:57"},
            {"id": 2, "nickname": "Mbape", "user_id": 40, "account_nickname": "mbape", "email": "mbape@example.test",
             "score": 200, "correct_count": 1, "is_finished": 0, "joined_at": "2026-11-28 07:10:00",
             "last_active_at": "2026-11-28 07:11:00"},
        ]
        self.answers = [
            answer(1, 11, "C", True, 30.4, "2026-11-28 07:11:20", 500),
            answer(1, 12, "2", True, 6.0, "2026-11-28 07:11:30", 1000),
            answer(2, 11, "B", False, 0.9, "2026-11-28 07:10:46"),
            answer(2, 12, "__timeout__", False, 20.5, "2026-11-28 07:11:08"),
        ]

    def analyze(self, now=NOW, **kwargs):
        return analyze_quiz_session(self.session, self.questions, self.participants, self.answers, now=now, **kwargs)

    def test_questions_in_game_order_with_choices_timeouts_and_late_answers(self):
        data = self.analyze()
        mcq, written = data["questions"]
        self.assertEqual((mcq["question_id"], mcq["position"], written["question_id"]), (11, 0, 12))
        self.assertEqual((mcq["answers"], mcq["correct"], mcq["accuracy"], mcq["late"], mcq["timeouts"]), (2, 1, 0.5, 1, 0))
        self.assertEqual([(c["id"], c["count"], c["correct"]) for c in mcq["choices"]],
                         [("A", 0, False), ("B", 1, False), ("C", 1, True), ("D", 0, False)])
        self.assertEqual(mcq["median_time_seconds"], 15.6)
        self.assertEqual((written["timeouts"], written["choices"], written["other_answers"]),
                         (1, [], [{"answer": "2", "count": 1, "correct": True}]))

    def test_players_ranked_with_speed_flags_and_no_email_by_default(self):
        data = self.analyze()
        first, second = data["players"]
        self.assertEqual((first["nickname"], first["rank"], first["late"], first["guessing"]), ("Shatnik", 1, 1, False))
        self.assertEqual(first["duration_seconds"], 10 + 30)
        self.assertEqual((second["fast_answers"], second["timeouts"], second["user_id"], second["account_nickname"]),
                         (1, 1, 40, "mbape"))
        self.assertTrue(all("email" not in player for player in data["players"]))
        self.assertEqual(self.analyze(include_email=True)["players"][1]["email"], "mbape@example.test")

    def test_guessing_needs_enough_fast_answers(self):
        self.questions = [{"question_id": 100 + n, "position": n, "snapshot": {**MCQ, "id": 100 + n}} for n in range(6)]
        self.answers = [answer(2, 100 + n, "A", False, 0.8 if n < 2 else 5.0, f"2026-11-28 07:1{n}:00") for n in range(6)]
        self.assertTrue(self.analyze()["players"][1]["guessing"])  # 2 of 6 answers under 1.5 s
        self.answers = [answer(2, 100 + n, "A", False, 0.8 if n < 1 else 5.0, f"2026-11-28 07:1{n}:00") for n in range(6)]
        self.assertFalse(self.analyze()["players"][1]["guessing"])

    def test_summary_session_state_and_export_rows(self):
        data = self.analyze()
        self.assertEqual(data["summary"], {
            "questions": 2, "players": 2, "guests": 1, "finished_players": 1, "answers": 4, "correct": 2,
            "accuracy": 0.5, "timeouts": 1, "late": 1, "median_time_seconds": 6.0, "guessing_players": 0,
            "first_answer_at": "2026-11-28T07:10:46Z", "last_answer_at": "2026-11-28T07:11:30Z",
        })
        self.assertEqual(data["session"]["last_activity_at"], "2026-11-28T07:14:57Z")
        self.assertFalse(data["session"]["stale"])  # idle since 07:14 UTC, 4 h 45 min before NOW
        self.assertEqual(data["answers"][1], {"participant_id": 1, "question_id": 12, "answer": "2", "timeout": False,
                                              "correct": True, "time_seconds": 6.0, "points": 1000})
        self.assertEqual(data["answers"][3]["answer"], "")
        self.assertTrue(data["session"]["shuffle_questions"])

    def test_an_open_game_idle_for_six_hours_is_stale_unless_finished(self):
        later = datetime(2026, 11, 28, 13, 30, 0)
        self.assertTrue(self.analyze(now=later)["session"]["stale"])
        self.session["status"] = "finished"
        self.assertFalse(self.analyze(now=later)["session"]["stale"])


@requires_postgres
class QuizSessionAnalysisRouteTests(unittest.IsolatedAsyncioTestCase):
    @classmethod
    def setUpClass(cls):
        cls.database_url = create_database("qazmath_quiz_analysis")
        cls.environment = patch.dict(os.environ, {"ENVIRONMENT": "development", "DATABASE_URL": cls.database_url,
                                                  "DATABASE_MIGRATION_URL": ""})
        cls.environment.start()
        try:
            cls.db = Database(cls.database_url, use_pool=False)
            asyncio.run(cls._seed())
        except Exception:
            cls.environment.stop()
            drop_database(cls.database_url)
            raise
        cls.app = FastAPI()
        cls.app.state.db = cls.db
        register_statistics_routes(cls.app, cls.db, Limiter(key_func=get_remote_address))

    @classmethod
    def tearDownClass(cls):
        drop_database(cls.database_url)
        cls.environment.stop()

    @classmethod
    async def _run(cls, sql, *params):
        async with storage.connect(cls.db.database_url) as connection:
            await connection.execute(sql, params)
            await connection.commit()

    @classmethod
    async def _seed(cls):
        db = cls.db
        await db.init()
        for email, role in (("qa-admin@example.test", "super_admin"), ("qa-reviewer@example.test", "reviewer")):
            await db.users.create_user_by_email(email, check_admin_email=email)
            await db.users.set_admin_with_role(email=email, is_admin=True, role=role)
        await db.users.create_user_by_email("qa-student@example.test")
        host = (await db.users.get_user_by_email("qa-admin@example.test"))["id"]
        student = (await db.users.get_user_by_email("qa-student@example.test"))["id"]
        await cls._run("INSERT INTO quizzes (id, title, created_by) VALUES (1, 'Бөлшектер', ?)", host)
        for question in (MCQ, INPUT):
            await cls._run("INSERT INTO quiz_questions (id, quiz_id, question_text, correct_answer) VALUES (?, 1, ?, ?)",
                           question["id"], question["question_text"], question["correct_answer"])
        # 1: an old game left open; 2: a game still being played; 3: an old lobby nobody started.
        for session_id, status, created in ((1, "in_progress", "2026-11-20 07:00:00"),
                                            (2, "in_progress", None), (3, "lobby", "2026-11-19 07:00:00")):
            if created:
                await cls._run("INSERT INTO quiz_sessions (id, quiz_id, host_id, pin_code, status, created_at, started_at) "
                               "VALUES (?, 1, ?, ?, ?, ?, ?)", session_id, host, f"10000{session_id}", status, created,
                               created if status == "in_progress" else None)
            else:
                await cls._run("INSERT INTO quiz_sessions (id, quiz_id, host_id, pin_code, status, started_at) "
                               "VALUES (?, 1, ?, ?, ?, mathbot_datetime('now'))", session_id, host, f"10000{session_id}", status)
        for position, question in enumerate((MCQ, INPUT)):
            for session_id in (1, 2):
                await cls._run("INSERT INTO quiz_session_questions (session_id, question_id, position, snapshot_json) "
                               "VALUES (?, ?, ?, ?)", session_id, question["id"], position, json.dumps(question))
        await cls._run("INSERT INTO quiz_participants (id, session_id, user_id, nickname, score, correct_count, "
                       "total_answered, is_finished, joined_at, last_active_at) "
                       "VALUES (1, 1, ?, 'Aru', 1500, 2, 2, 1, '2026-11-20 07:01:00', '2026-11-20 07:05:00')", student)
        # Every row of game 1 is old: last_active_at would otherwise default to now and keep it open.
        await cls._run("INSERT INTO quiz_participants (id, session_id, nickname, score, correct_count, total_answered, "
                       "joined_at, last_active_at) "
                       "VALUES (2, 1, 'Guest', 0, 0, 1, '2026-11-20 07:01:30', '2026-11-20 07:04:00')")
        await cls._run("INSERT INTO quiz_participants (id, session_id, nickname) VALUES (3, 2, 'Playing now')")
        for row in ((1, 11, "C", 1, 4.0, 900), (1, 12, "2", 1, 7.5, 600), (2, 11, "__timeout__", 0, 30.4, 0)):
            await cls._run("INSERT INTO quiz_answers (session_id, participant_id, question_id, user_answer, is_correct, "
                           "time_taken_seconds, points_awarded, answered_at) "
                           "VALUES (1, ?, ?, ?, ?, ?, ?, '2026-11-20 07:04:00')", *row)

    async def asyncSetUp(self):
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=self.app), base_url="http://quiz-analysis.test")

    async def asyncTearDown(self):
        await self.client.aclose()

    async def test_admins_get_the_breakdown_and_only_super_admins_see_emails(self):
        url = "/api/admin/statistics/quiz-sessions/1"
        admin = (await self.client.get(url, params={"email": "qa-admin@example.test"})).json()
        self.assertEqual((admin["session"]["title"], admin["summary"]["players"], admin["summary"]["answers"]),
                         ("Бөлшектер", 2, 3))
        self.assertEqual([q["question_id"] for q in admin["questions"]], [11, 12])
        self.assertEqual(admin["players"][0]["email"], "qa-student@example.test")
        self.assertEqual(admin["session"]["host_email"], "qa-admin@example.test")
        reviewer = (await self.client.get(url, params={"email": "qa-reviewer@example.test"})).json()
        self.assertTrue(all("email" not in player for player in reviewer["players"]))
        self.assertNotIn("host_email", reviewer["session"])
        self.assertEqual((await self.client.get(url, params={"email": "qa-student@example.test"})).status_code, 403)
        self.assertEqual((await self.client.get("/api/admin/statistics/quiz-sessions/999",
                                                params={"email": "qa-admin@example.test"})).status_code, 404)

    async def test_finish_closes_a_game_once_and_stale_games_close_at_night(self):
        finished = await self.client.post("/api/admin/statistics/quiz-sessions/2/finish",
                                          params={"email": "qa-reviewer@example.test"})
        self.assertEqual(finished.status_code, 200)
        self.assertEqual(finished.json()["session"]["status"], "finished")
        again = await self.client.post("/api/admin/statistics/quiz-sessions/2/finish",
                                       params={"email": "qa-reviewer@example.test"})
        self.assertEqual(again.status_code, 200)
        self.assertEqual((await self.client.post("/api/admin/statistics/quiz-sessions/2/finish",
                                                 params={"email": "qa-student@example.test"})).status_code, 403)

        self.assertEqual(await self.db.quizzes.finish_stale_sessions(), [1, 3])
        self.assertEqual(await self.db.quizzes.finish_stale_sessions(), [])
        statuses = {s: (await self.db.quizzes.get_session_by_id(s))["status"] for s in (1, 2, 3)}
        self.assertEqual(statuses, {1: "finished", 2: "finished", 3: "finished"})


if __name__ == "__main__":
    unittest.main()

"""«Жеке ойнау»: a quiz game with one player that starts at once (POST /api/quiz-sessions/solo).

Run from bot/: python -m pytest tests/test_quiz_solo.py
Needs TEST_DATABASE_URL (see tests/postgres_test_db.py).
"""
import httpx
from fastapi import FastAPI
from slowapi import Limiter
from slowapi.util import get_remote_address

from postgres_test_db import PostgresTestCase
from routes.quiz_game import setup_quiz_game_routes
from utils.quiz import is_solo_settings

STUDENT = "solo-student@example.test"
TEACHER = "solo-teacher@example.test"
OTHER = "solo-other@example.test"


class SoloQuizTests(PostgresTestCase):
    async def asyncSetUp(self):
        await super().asyncSetUp()
        self.teacher = await self.db.users.create_user_by_email(TEACHER)
        self.student = await self.db.users.create_user_by_email(STUDENT)
        await self.db.users.create_user_by_email(OTHER)
        async with self.seed() as c:
            await c.execute("UPDATE users SET nickname = 'Айша' WHERE id = ?", (self.student["id"],))
        quiz = await self.db.quizzes.create_quiz("Тригонометрия", self.teacher["id"], is_public=True)
        self.quiz_id = quiz["id"]
        for order, (text, answer) in enumerate((("2+2", "4"), ("3+3", "6"))):
            await self.db.quizzes.add_question(self.quiz_id, text, question_type="input", correct_answer=answer,
                                               time_limit_seconds=30, sort_order=order)

    def _client(self):
        app = FastAPI()
        app.state.db = self.db
        limiter = Limiter(key_func=get_remote_address)
        app.state.limiter = limiter
        setup_quiz_game_routes(app, self.db, limiter)
        return httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://quiz.test")

    async def _solo(self, client, email=STUDENT, **body):
        return await client.post("/api/quiz-sessions/solo", params={"email": email}, json={"quiz_id": self.quiz_id, **body})

    async def _play(self, client, session_id, participant_id, token, answers):
        headers = {"X-Quiz-Participant-Token": token}
        for answer in answers:
            progress = (await client.post(f"/api/quiz-sessions/{session_id}/current-question", headers=headers)).json()
            question_id = progress["current_question"]["id"]
            result = await client.post(f"/api/quiz-sessions/{session_id}/answers", headers=headers, json={
                "participant_id": participant_id, "question_id": question_id, "answer": answer})
            self.assertEqual(result.status_code, 200, result.text)
            if not result.json()["progress"]["participant"]["is_finished"]:
                await client.post(f"/api/quiz-sessions/{session_id}/next", headers=headers, json={"question_id": question_id})
        return result.json()

    async def test_a_signed_in_student_starts_and_plays_alone(self):
        async with self._client() as client:
            started = await self._solo(client)
            self.assertEqual(started.status_code, 200, started.text)
            body = started.json()
            session, participant = body["session"], body["participant"]
            self.assertEqual(session["status"], "in_progress")
            self.assertTrue(is_solo_settings(session["settings"]))
            self.assertEqual((session["host_id"], participant["nickname"]), (self.student["id"], "Айша"))
            final = await self._play(client, session["id"], participant["id"], body["participant_token"], ["4", "7"])
        self.assertTrue(final["progress"]["participant"]["is_finished"])
        self.assertEqual((final["progress"]["session"]["mode"], final["progress"]["session"]["quiz_id"]), ("solo", self.quiz_id))
        self.assertNotIn("settings", final["progress"]["session"])
        # The game ends with its only player.
        self.assertEqual((await self.db.quizzes.get_session_by_id(session["id"]))["status"], "finished")
        best = await self.db.quizzes.get_user_quiz_best(self.student["id"], self.quiz_id)
        self.assertEqual((best["plays"], best["best"]["correct"], best["best"]["total"]), (1, 1, 2))

    async def test_nobody_can_join_a_solo_game_by_pin(self):
        async with self._client() as client:
            session = (await self._solo(client)).json()["session"]
            lookup = await client.get(f"/api/quiz-sessions/pin/{session['pin_code']}")
            join = await client.post("/api/quiz-sessions/join", json={"pin_code": session["pin_code"], "nickname": "Бөгде"})
        self.assertEqual((lookup.status_code, join.status_code), (404, 404))
        with self.assertRaises(Exception):
            await self.db.quizzes.join_session(session["id"], "Бөгде", user_id=None)
        self.assertEqual(len(await self.db.quizzes.list_participants(session["id"])), 1)

    async def test_playing_again_closes_the_unfinished_game_and_starts_afresh(self):
        async with self._client() as client:
            first = (await self._solo(client)).json()["session"]
            second = (await self._solo(client)).json()["session"]
        self.assertNotEqual(first["id"], second["id"])
        self.assertEqual((await self.db.quizzes.get_session_by_id(first["id"]))["status"], "finished")
        self.assertEqual((await self.db.quizzes.get_session_by_id(second["id"]))["status"], "in_progress")

    async def test_guests_and_private_quizzes_are_refused(self):
        async with self.seed() as c:
            await c.execute("UPDATE quizzes SET is_public = 0 WHERE id = ?", (self.quiz_id,))
        async with self._client() as client:
            guest = await client.post("/api/quiz-sessions/solo", json={"quiz_id": self.quiz_id})
            private = await self._solo(client, email=OTHER)
            owner = await self._solo(client, email=TEACHER)
        self.assertIn(guest.status_code, (401, 403))
        self.assertEqual(private.status_code, 403)
        self.assertEqual(owner.status_code, 200, owner.text)

    async def test_the_best_game_counts_live_and_solo_games(self):
        async with self._client() as client:
            body = (await self._solo(client)).json()
            await self._play(client, body["session"]["id"], body["participant"]["id"], body["participant_token"], ["4", "6"])
            again = (await self._solo(client)).json()
            await self._play(client, again["session"]["id"], again["participant"]["id"], again["participant_token"], ["1", "1"])
            best = await client.get("/api/quiz-sessions/user/best", params={"email": STUDENT, "quiz_id": self.quiz_id})
            nothing = await client.get("/api/quiz-sessions/user/best", params={"email": OTHER, "quiz_id": self.quiz_id})
        self.assertEqual(best.json()["plays"], 2)
        self.assertEqual((best.json()["best"]["correct"], best.json()["best"]["session_id"]), (2, body["session"]["id"]))
        self.assertEqual(nothing.json(), {"quiz_id": self.quiz_id, "plays": 0, "best": None})

    async def test_live_games_still_wait_for_their_host(self):
        session = await self.db.quizzes.create_session(self.quiz_id, self.teacher["id"])
        joined = await self.db.quizzes.join_session(session["id"], "Нұр")
        await self.db.quizzes.update_session_status(session["id"], "in_progress")
        async with self._client() as client:
            final = await self._play(client, session["id"], joined["id"], joined["participant_token"], ["4", "6"])
        self.assertEqual(final["progress"]["session"]["mode"], "live")
        self.assertEqual((await self.db.quizzes.get_session_by_id(session["id"]))["status"], "in_progress")

    async def test_history_marks_solo_games(self):
        async with self._client() as client:
            await self._solo(client)
        history = await self.db.quizzes.get_user_quiz_history(self.student["id"])
        self.assertEqual([item["mode"] for item in history], ["solo"])

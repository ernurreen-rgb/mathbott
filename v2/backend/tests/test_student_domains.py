"""Unit, OpenAPI contract, and live PG 17 + Redis 7 tests for Stage 2 Student Core domains."""

from __future__ import annotations

import os
from datetime import UTC, date, datetime
from pathlib import Path

import httpx
import pytest
from httpx import ASGITransport

from qazmath.core.config import Settings
from qazmath.core.redis import RedisManager
from qazmath.core.storage import ObjectStorage
from qazmath.db.models.announcements import Announcement
from qazmath.db.models.bank import Item, ItemTopic, ItemVariant, Topic
from qazmath.db.models.curriculum import Lesson, LessonItem, MiniLesson, Module, Section
from qazmath.db.models.enums import AnswerMode, DifficultyLevel, ItemKind, ItemScope, ReviewStatus
from qazmath.db.models.exams import ExamFolder, ExamSlot, ExamTemplate
from qazmath.db.session import DatabaseManager
from qazmath.domains.learning.service import (
    advance_fsrs_schedule,
    almaty_today,
    build_public_item_view,
)
from qazmath.main import create_app
from qazmath.scripts.export_openapi import export_openapi_schema


def test_public_item_view_never_leaks_answers_and_supports_twin_variant() -> None:
    cfg = Settings(
        _env_file=None,  # type: ignore[call-arg]
        environment="test",
        media_public_base_url="https://pub-demo.r2.dev",
    )
    storage = ObjectStorage(cfg)
    item = Item(
        id=42,
        scope=ItemScope.BANK,
        kind=ItemKind.MATCHING,
        answer_mode=AnswerMode.CHOICES,
        difficulty=DifficultyLevel.B,
        text="Primary text",
        text_scale="md",
        payload={
            "options": [{"label": "A", "text": "4"}, {"label": "B", "text": "9"}],
            "subquestions": [{"text": "2^2", "correct": "A"}, {"text": "3^2", "correct": "B"}],
        },
        answer_key={"pairs": ["A", "B"]},
        image_key="bank/q42.webp",
        solution_image_key="solutions/s42.webp",
        is_quant_comp=False,
    )
    hidden = build_public_item_view(item, storage=storage, topic_names=["Algebra"], include_solution=False)
    dumped = hidden.model_dump()
    assert "answer_key" not in dumped
    assert hidden.solution_image_url is None
    assert hidden.image_url == "https://pub-demo.r2.dev/bank/q42.webp"
    assert dumped["subquestions"] == [{"text": "2^2"}, {"text": "3^2"}]

    revealed = build_public_item_view(item, storage=storage, include_solution=True)
    assert revealed.solution_image_url == "https://pub-demo.r2.dev/solutions/s42.webp"

    twin = ItemVariant(
        id=99,
        parent_item_id=42,
        status="approved",
        origin="ai",
        text="Twin text",
        text_scale="md",
        payload={"options": [{"label": "A", "text": "16"}, {"label": "B", "text": "25"}]},
        answer_key={"pairs": ["A", "B"]},
        image_key="bank/twin99.webp",
    )
    twin_view = build_public_item_view(item, storage=storage, variant=twin, include_solution=False)
    assert twin_view.item_id == 42
    assert twin_view.variant_id == 99
    assert twin_view.text == "Twin text"
    assert twin_view.image_url == "https://pub-demo.r2.dev/bank/twin99.webp"


def test_fsrs_schedule_progression_and_failure_reset() -> None:
    t0 = datetime(2026, 4, 10, 12, 0, tzinfo=UTC)

    st1, stab1, rep1, next1 = advance_fsrs_schedule(
        current_stability=1.0, current_repetitions=0, is_correct=True, now=t0
    )
    assert (st1, stab1, rep1) == (ReviewStatus.SCHEDULED, 1.0, 1)
    assert next1 is not None and (next1 - t0).days == 1

    st2, stab2, rep2, next2 = advance_fsrs_schedule(
        current_stability=stab1, current_repetitions=rep1, is_correct=True, now=t0
    )
    assert (st2, stab2, rep2) == (ReviewStatus.SCHEDULED, 3.0, 2)
    assert next2 is not None and (next2 - t0).days == 3

    st3, stab3, rep3, next3 = advance_fsrs_schedule(
        current_stability=stab2, current_repetitions=rep2, is_correct=True, now=t0
    )
    assert (st3, stab3, rep3) == (ReviewStatus.SCHEDULED, 7.0, 3)
    assert next3 is not None and (next3 - t0).days == 7

    st4, stab4, rep4, next4 = advance_fsrs_schedule(
        current_stability=stab3, current_repetitions=rep3, is_correct=True, now=t0
    )
    assert st4 == ReviewStatus.RESOLVED
    assert rep4 == 4 and stab4 >= 14.0 and next4 is None

    # Wrong answer resets repetitions and flags WEAK due in 12h
    stw, stabw, repw, nextw = advance_fsrs_schedule(
        current_stability=7.0, current_repetitions=3, is_correct=False, now=t0
    )
    assert (stw, stabw, repw) == (ReviewStatus.WEAK, 1.0, 0)
    assert nextw is not None and int((nextw - t0).total_seconds()) == 12 * 3600


def test_almaty_timezone_midnight_rollover() -> None:
    # 18:59 UTC == 23:59 Asia/Almaty (same date); 19:01 UTC == 00:01 next day in Asia/Almaty
    assert almaty_today(datetime(2026, 4, 10, 18, 59, tzinfo=UTC)) == date(2026, 4, 10)
    assert almaty_today(datetime(2026, 4, 10, 19, 1, tzinfo=UTC)) == date(2026, 4, 11)


def test_stage2_openapi_contains_all_student_core_routes(tmp_path: Path) -> None:
    schema = export_openapi_schema(tmp_path / "stage2-openapi.json")
    paths = schema["paths"]
    assert isinstance(paths, dict)
    expected = (
        "/api/v2/dashboard",
        "/api/v2/mastery",
        "/api/v2/review/queue",
        "/api/v2/review/{queue_id}/submit",
        "/api/v2/reports",
        "/api/v2/announcements/active",
        "/api/v2/announcements/{announcement_id}/dismiss",
        "/api/v2/modules",
        "/api/v2/modules/{module_id}",
        "/api/v2/lessons/{lesson_id}",
        "/api/v2/lesson-items/{lesson_item_id}/check",
        "/api/v2/exams",
        "/api/v2/exams/{exam_id}",
        "/api/v2/exams/{exam_id}/draft",
        "/api/v2/exams/{exam_id}/submit",
        "/api/v2/exams/history",
        "/api/v2/exams/attempts/{attempt_id}",
    )
    for route in expected:
        assert route in paths, f"Missing OpenAPI route: {route}"


@pytest.mark.skipif(
    not (os.getenv("DATABASE_URL") and os.getenv("REDIS_URL")),
    reason="Live PostgreSQL 17 + Redis 7 Stage 2 end-to-end student test (runs in CI)",
)
async def test_live_student_core_lessons_exams_mastery_and_fsrs_review() -> None:
    cfg = Settings(
        _env_file=None,  # type: ignore[call-arg]
        environment="test",
        database_url=os.environ["DATABASE_URL"],
        redis_url=os.environ["REDIS_URL"],
        session_secret=os.environ.get("SESSION_SECRET", "s" * 64),
        app_base_url=os.environ.get("APP_BASE_URL", "http://localhost:3000"),
    )
    db = DatabaseManager(cfg)
    kv = RedisManager(cfg)
    app = create_app(settings=cfg, db_manager=db, kv_store=kv)

    try:
        # Seed curriculum, items, twin variant, exam template, and announcement directly in PG 17
        async for session in db.session():
            topic = Topic(name="Linear Algebra S2", name_norm="linear algebra s2", path="t9001")
            session.add(topic)
            await session.flush()

            item_math = Item(
                scope=ItemScope.BANK,
                kind=ItemKind.MATH_INPUT,
                answer_mode=AnswerMode.WRITTEN,
                difficulty=DifficultyLevel.A,
                text=r"Compute $\frac{5}{2}$ as a mixed fraction or decimal.",
                payload={},
                answer_key={"value": "5/2"},
            )
            item_mcq6 = Item(
                scope=ItemScope.BANK,
                kind=ItemKind.MCQ_MULTI,
                answer_mode=AnswerMode.CHOICES,
                difficulty=DifficultyLevel.B,
                text="Pick A and C",
                payload={"options": [{"label": ch, "text": ch} for ch in "ABCDEF"]},
                answer_key={"labels": ["A", "C"]},
            )
            session.add_all([item_math, item_mcq6])
            await session.flush()

            session.add_all(
                [
                    ItemTopic(item_id=item_math.id, topic_id=topic.id),
                    ItemTopic(item_id=item_mcq6.id, topic_id=topic.id),
                ]
            )
            twin = ItemVariant(
                parent_item_id=item_math.id,
                status="approved",
                origin="ai",
                sort_order=1,
                text=r"Twin: compute $\frac{7}{2}$",
                payload={},
                answer_key={"value": "7/2"},
            )
            session.add(twin)

            mod = Module(name="Algebra Module S2", sort_order=1)
            session.add(mod)
            await session.flush()
            sec = Section(module_id=mod.id, name="Fractions S2", sort_order=1)
            session.add(sec)
            await session.flush()
            lesson = Lesson(section_id=sec.id, lesson_number=1, title="Mixed Fractions", sort_order=1)
            session.add(lesson)
            await session.flush()
            mini = MiniLesson(lesson_id=lesson.id, mini_index=1, title="Practice 1", sort_order=1)
            session.add(mini)
            await session.flush()
            li = LessonItem(mini_lesson_id=mini.id, item_id=item_math.id, sort_order=1)
            session.add(li)

            folder = ExamFolder(name="ENT 2026 S2", sort_order=1)
            session.add(folder)
            await session.flush()
            exam = ExamTemplate(folder_id=folder.id, title="Variant S2-1", expected_items_count=2)
            session.add(exam)
            await session.flush()
            slot1 = ExamSlot(exam_template_id=exam.id, item_id=item_math.id, sort_order=1)
            slot2 = ExamSlot(exam_template_id=exam.id, item_id=item_mcq6.id, sort_order=2)
            session.add_all([slot1, slot2])

            ann = Announcement(
                title="Welcome V2",
                body="Stage 2 live!",
                link_path="/mastery",
                client_request_id="stage2-test-ann-1",
            )
            session.add(ann)
            await session.flush()

            mod_id = mod.id
            lesson_id = lesson.id
            li_id = li.id
            exam_id = exam.id
            slot1_id = slot1.id
            slot2_id = slot2.id
            twin_id = twin.id
            ann_id = ann.id

        headers = {"Origin": "http://localhost:3000"}
        async with httpx.AsyncClient(
            transport=ASGITransport(app=app), base_url="http://localhost:3000"
        ) as client:
            r_login = await client.post(
                "/api/v2/auth/dev-login",
                json={"email": "student-stage2@qazmath.kz", "nickname": "Nurlan"},
                headers=headers,
            )
            assert r_login.status_code == 200

            # 1. Curriculum browse & zero answer-key leak
            r_mods = await client.get("/api/v2/modules")
            assert r_mods.status_code == 200
            assert any(m["id"] == mod_id for m in r_mods.json()["modules"])

            r_lesson = await client.get(f"/api/v2/lessons/{lesson_id}")
            assert r_lesson.status_code == 200
            prompt_json = r_lesson.json()["mini_lessons"][0]["items"][0]["prompt"]
            assert "answer_key" not in prompt_json

            # 2. Wrong lesson answer -> enqueues mistake + updates Mastery Map
            r_wrong = await client.post(
                f"/api/v2/lesson-items/{li_id}/check",
                json={"submitted_answer": "99"},
                headers=headers,
            )
            assert r_wrong.status_code == 200
            assert r_wrong.json()["is_correct"] is False

            # 3. Correct lesson answer (mixed fraction 2\frac{1}{2} == 5/2!) -> credits streak & solved once
            r_right = await client.post(
                f"/api/v2/lesson-items/{li_id}/check",
                json={"submitted_answer": r"2\frac{1}{2}"},
                headers=headers,
            )
            assert r_right.status_code == 200
            assert r_right.json()["is_correct"] is True
            assert r_right.json()["streak"] == 1
            assert r_right.json()["total_solved"] == 1
            assert r_right.json()["first_time_solved"] is True

            # Second correct solve of same item does NOT double-increment total_solved
            r_repeat = await client.post(
                f"/api/v2/lesson-items/{li_id}/check",
                json={"submitted_answer": "2,5"},
                headers=headers,
            )
            assert r_repeat.json()["total_solved"] == 1
            assert r_repeat.json()["first_time_solved"] is False

            # 4. Exam draft autosave + idempotent submit with UNT 0/1/2 partial scoring
            r_draft = await client.put(
                f"/api/v2/exams/{exam_id}/draft",
                json={"answers": {str(slot1_id): "99"}, "current_index": 1},
                headers=headers,
            )
            assert r_draft.status_code == 200

            r_exam = await client.get(f"/api/v2/exams/{exam_id}")
            assert r_exam.status_code == 200
            assert r_exam.json()["draft"]["current_index"] == 1

            # Submit: slot1 wrong (0/1), slot2 partial ["A"] for ["A","C"] (1/2) -> total 1 / 3
            r_sub1 = await client.post(
                f"/api/v2/exams/{exam_id}/submit",
                json={"answers": {str(slot1_id): "99", str(slot2_id): ["A"]}, "attempt_id": "idem-s2-1"},
                headers=headers,
            )
            assert r_sub1.status_code == 200
            res1 = r_sub1.json()
            assert res1["score"] == 1.0
            assert res1["max_score"] == 3.0

            # Idempotent re-submit returns exact same attempt ID
            r_sub2 = await client.post(
                f"/api/v2/exams/{exam_id}/submit",
                json={"answers": {str(slot1_id): "99", str(slot2_id): ["A"]}, "attempt_id": "idem-s2-1"},
                headers=headers,
            )
            assert r_sub2.status_code == 200
            assert r_sub2.json()["id"] == res1["id"]

            # 5. Mastery Map & Unified FSRS Review Queue (includes both lesson AND exam mistakes + twin!)
            r_mastery = await client.get("/api/v2/mastery")
            assert r_mastery.status_code == 200
            assert r_mastery.json()["topics_practiced"] >= 1
            assert r_mastery.json()["due_reviews_count"] >= 2

            r_rq = await client.get("/api/v2/review/queue")
            assert r_rq.status_code == 200
            rq_items = r_rq.json()["items"]
            math_entry = next(e for e in rq_items if e["variant_id"] == twin_id)

            r_rev = await client.post(
                f"/api/v2/review/{math_entry['queue_id']}/submit",
                json={"submitted_answer": r"3\frac{1}{2}", "variant_id": twin_id},
                headers=headers,
            )
            assert r_rev.status_code == 200
            assert r_rev.json()["is_correct"] is True
            assert r_rev.json()["new_status"] == "scheduled"
            assert r_rev.json()["repetitions"] == 1

            # 6. Dashboard, Report, and Announcement dismiss
            r_dash = await client.get("/api/v2/dashboard")
            assert r_dash.status_code == 200
            assert r_dash.json()["active_announcement"]["id"] == ann_id

            r_rep = await client.post(
                "/api/v2/reports",
                json={"surface": "lesson", "item_id": math_entry["item_id"], "message": "Typo check"},
                headers=headers,
            )
            assert r_rep.status_code == 201

            r_dis = await client.post(f"/api/v2/announcements/{ann_id}/dismiss", headers=headers)
            assert r_dis.status_code == 200
            r_ann_after = await client.get("/api/v2/announcements/active")
            assert r_ann_after.json()["announcement"] is None
    finally:
        await kv.close()
        await db.close()

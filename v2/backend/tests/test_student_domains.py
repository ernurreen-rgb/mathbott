"""Unit, OpenAPI contract, and live PG 17 + Redis 7 tests for Stage 2 Student Core domains."""

from __future__ import annotations

import asyncio
import os
from datetime import UTC, date, datetime, timedelta
from pathlib import Path

import httpx
import pytest
from httpx import ASGITransport
from sqlalchemy import func, select
from tests.test_config_and_security import InMemoryKVStore

from qazmath.core.config import Settings
from qazmath.core.limits import (
    has_submitted_answer,
    validate_exam_answers_map,
    validate_submitted_answer,
)
from qazmath.core.redis import RedisManager
from qazmath.core.storage import ObjectStorage
from qazmath.db.models.announcements import Announcement
from qazmath.db.models.bank import Item, ItemTopic, ItemVariant, Topic
from qazmath.db.models.curriculum import Lesson, LessonItem, MiniLesson, Module, Section
from qazmath.db.models.enums import (
    AnswerMode,
    AttemptContext,
    DifficultyLevel,
    ItemKind,
    ItemScope,
    ItemStatus,
    ReviewStatus,
)
from qazmath.db.models.exams import ExamFolder, ExamSlot, ExamTemplate
from qazmath.db.models.learning import Attempt, ReviewQueue
from qazmath.db.session import DatabaseManager
from qazmath.domains.exams.schemas import ExamResultResponse
from qazmath.domains.exams.service import fill_missing_solution_urls
from qazmath.domains.learning import fsrs
from qazmath.domains.learning.service import (
    almaty_today,
    build_public_item_view,
)
from qazmath.main import create_app
from qazmath.scripts.export_openapi import export_openapi_schema


def test_public_item_view_never_leaks_answers_or_written_mode_options() -> None:
    cfg = Settings(
        _env_file=None,  # type: ignore[call-arg]
        environment="test",
        media_public_base_url="https://pub-demo.r2.dev",
    )
    storage = ObjectStorage(cfg)
    item = Item(
        id=42,
        scope=ItemScope.BANK,
        status=ItemStatus.PUBLISHED,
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
    assert len(hidden.options) == 2

    # Written mode MUST strip choice options from the wire payload so the correct answer is never exposed
    written_item = Item(
        id=43,
        scope=ItemScope.BANK,
        status=ItemStatus.PUBLISHED,
        kind=ItemKind.MCQ_MULTI,
        answer_mode=AnswerMode.WRITTEN,
        difficulty=DifficultyLevel.B,
        text="Find both roots",
        text_scale="md",
        payload={"options": [{"label": "A", "text": "3"}, {"label": "B", "text": "-3"}]},
        answer_key={"labels": ["A", "B"]},
        is_quant_comp=False,
    )
    written_view = build_public_item_view(written_item, storage=storage, include_solution=False)
    assert written_view.options == []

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


def test_answer_payload_bounds_and_empty_detection() -> None:
    assert validate_submitted_answer("2\\frac{1}{2}") == "2\\frac{1}{2}"
    assert validate_submitted_answer(["A", "C"]) == ["A", "C"]
    assert validate_submitted_answer(False) is False

    with pytest.raises(ValueError, match="512"):
        validate_submitted_answer("x" * 600)
    with pytest.raises(ValueError, match="Nested"):
        validate_submitted_answer([{"evil": "object"}])
    with pytest.raises(ValueError, match="string, boolean"):
        validate_submitted_answer({"nested": "dict"})
    with pytest.raises(ValueError, match="120"):
        validate_exam_answers_map({str(i): "A" for i in range(125)})

    assert has_submitted_answer(None) is False
    assert has_submitted_answer("") is False
    assert has_submitted_answer("   ") is False
    assert has_submitted_answer([]) is False
    assert has_submitted_answer(["", "  "]) is False
    assert has_submitted_answer(False) is True
    assert has_submitted_answer(0) is True
    assert has_submitted_answer("A") is True
    assert has_submitted_answer(["", "A"]) is True


def _review_on_time(start: datetime, *, first_delay: timedelta) -> list[fsrs.ReviewSchedule]:
    """Answer a brand-new card correctly every time it falls due; return every step."""
    stability, difficulty, reps = fsrs.INITIAL_STABILITY_DAYS, fsrs.INITIAL_DIFFICULTY, 0
    last = start
    now = start + first_delay
    steps: list[fsrs.ReviewSchedule] = []
    for _ in range(12):
        step = fsrs.schedule_review(
            stability_days=stability,
            difficulty=difficulty,
            repetitions=reps,
            last_reviewed_at=last,
            now=now,
            is_correct=True,
        )
        steps.append(step)
        if step.next_review_at is None:
            break
        stability, difficulty, reps, last, now = (
            step.stability_days,
            step.difficulty,
            step.repetitions,
            now,
            step.next_review_at,
        )
    return steps


def test_fsrs_curve_matches_target_retention() -> None:
    # FSRS-4.5: at t = S the recall probability is exactly the 0.9 target, so the interval equals S.
    for stability in (0.5, 3.0, 20.0):
        assert fsrs.retrievability(stability, stability) == pytest.approx(0.9)
        assert fsrs.next_interval_days(stability) == pytest.approx(stability)
    assert fsrs.retrievability(0.0, 5.0) == pytest.approx(1.0)
    # A new queue card is a card first rated Again: S = w0, D = w4 + 2 * w5.
    assert pytest.approx(0.4872) == fsrs.INITIAL_STABILITY_DAYS
    assert pytest.approx(7.6214) == fsrs.INITIAL_DIFFICULTY


def test_fsrs_spacing_resolves_a_card_in_weeks_not_days() -> None:
    t0 = datetime(2026, 4, 10, 12, 0, tzinfo=UTC)
    steps = _review_on_time(t0, first_delay=timedelta(hours=12))
    intervals = [(s.next_review_at - t0).total_seconds() for s in steps if s.next_review_at is not None]
    assert steps[-1].status == ReviewStatus.RESOLVED and steps[-1].next_review_at is None
    assert all(s.status == ReviewStatus.SCHEDULED for s in steps[:-1])
    assert steps[-1].stability_days >= fsrs.RESOLVED_STABILITY_DAYS
    # Each correct on-time answer stretches the gap (FSRS grows stability ~2.5-3x here)
    gaps = [b.stability_days / a.stability_days for a, b in zip(steps, steps[1:], strict=False)]
    assert all(g > 2.0 for g in gaps)
    assert len(intervals) == len(steps) - 1
    total_days = sum(s.stability_days for s in steps[:-1]) + 0.5
    assert 14.0 <= total_days <= 30.0
    assert 3 <= len(steps) <= 6


def test_fsrs_answering_before_due_barely_helps() -> None:
    t0 = datetime(2026, 4, 10, 12, 0, tzinfo=UTC)
    stability, difficulty, reps, last = fsrs.INITIAL_STABILITY_DAYS, fsrs.INITIAL_DIFFICULTY, 0, t0
    for minute in range(1, 21):
        now = t0 + timedelta(minutes=minute)
        step = fsrs.schedule_review(
            stability_days=stability,
            difficulty=difficulty,
            repetitions=reps,
            last_reviewed_at=last,
            now=now,
            is_correct=True,
        )
        stability, difficulty, reps, last = step.stability_days, step.difficulty, step.repetitions, now
    # Twenty correct answers in twenty minutes must not resolve the card
    assert step.status == ReviewStatus.SCHEDULED
    assert stability < 1.0 and reps == 20

    early = fsrs.schedule_review(
        stability_days=4.0,
        difficulty=6.0,
        repetitions=1,
        last_reviewed_at=t0,
        now=t0 + timedelta(hours=6),
        is_correct=True,
    )
    overdue = fsrs.schedule_review(
        stability_days=4.0,
        difficulty=6.0,
        repetitions=1,
        last_reviewed_at=t0,
        now=t0 + timedelta(days=10),
        is_correct=True,
    )
    assert overdue.stability_days > early.stability_days > 4.0


def test_fsrs_lapse_shrinks_stability_and_raises_difficulty() -> None:
    t0 = datetime(2026, 4, 10, 12, 0, tzinfo=UTC)
    lapse = fsrs.schedule_review(
        stability_days=12.0,
        difficulty=6.0,
        repetitions=3,
        last_reviewed_at=t0 - timedelta(days=12),
        now=t0,
        is_correct=False,
    )
    assert lapse.status == ReviewStatus.WEAK and lapse.repetitions == 0
    assert 0.1 <= lapse.stability_days < 12.0
    assert lapse.difficulty > 6.0
    assert lapse.next_review_at is not None
    assert lapse.next_review_at - t0 == timedelta(days=fsrs.next_interval_days(lapse.stability_days))
    # A lapse never makes a card stronger than it was, even right after a review
    fresh = fsrs.schedule_review(
        stability_days=fsrs.INITIAL_STABILITY_DAYS,
        difficulty=fsrs.INITIAL_DIFFICULTY,
        repetitions=0,
        last_reviewed_at=t0,
        now=t0,
        is_correct=False,
    )
    assert fresh.stability_days <= fsrs.INITIAL_STABILITY_DAYS
    assert fresh.difficulty <= fsrs.MAX_DIFFICULTY


def test_review_queue_difficulty_default_matches_fsrs_initial_state() -> None:
    column = ReviewQueue.__table__.c.difficulty
    assert float(column.server_default.arg) == pytest.approx(fsrs.INITIAL_DIFFICULTY)  # type: ignore[union-attr]
    migration = (
        Path(__file__).resolve().parents[1] / "alembic" / "versions" / "0002_review_queue_difficulty.py"
    )
    assert f'"{fsrs.INITIAL_DIFFICULTY}"' in migration.read_text(encoding="utf-8")


async def test_exam_result_gets_solution_images_missing_from_migrated_snapshots() -> None:
    storage = ObjectStorage(
        Settings(
            _env_file=None,  # type: ignore[call-arg]
            environment="test",
            media_public_base_url="https://pub-demo.r2.dev",
        )
    )
    slot = {
        "position": 1,
        "is_correct": False,
        "score": 0.0,
        "max_score": 1.0,
        "reason": "unanswered",
        "text": "2+2",
    }
    result = ExamResultResponse.model_validate(
        {
            "id": 1,
            "exam_id": 1,
            "exam_title": "ENT",
            "score": 0,
            "max_score": 3,
            "percentage": 0,
            "completed_at": datetime(2026, 3, 2, tzinfo=UTC),
            "items": [
                {**slot, "slot_id": 1, "item_id": 10},  # migrated from V1: no URL stored
                {**slot, "slot_id": 2, "item_id": 11, "solution_image_url": "https://cdn.example/kept.png"},
                {**slot, "slot_id": 3, "item_id": 12},  # item has no solution image at all
            ],
        }
    )
    asked: list[object] = []

    class _Session:
        async def execute(self, stmt: object) -> object:
            asked.append(stmt)

            class _Rows:
                def all(self) -> list[tuple[int, str]]:
                    return [(10, "solutions/10.png")]

            return _Rows()

    filled = await fill_missing_solution_urls(_Session(), result, storage)  # type: ignore[arg-type]
    urls = [entry.solution_image_url for entry in filled.items]
    assert urls[0] == storage.build_public_url("solutions/10.png") and urls[0] is not None
    assert urls[1] == "https://cdn.example/kept.png"
    assert urls[2] is None
    assert len(asked) == 1

    # Nothing missing: no database round trip
    asked.clear()
    await fill_missing_solution_urls(
        _Session(), filled.model_copy(update={"items": filled.items[1:2]}), storage
    )  # type: ignore[arg-type]
    assert asked == []


def test_almaty_timezone_midnight_rollover() -> None:
    assert almaty_today(datetime(2026, 4, 10, 18, 59, tzinfo=UTC)) == date(2026, 4, 10)
    assert almaty_today(datetime(2026, 4, 10, 19, 1, tzinfo=UTC)) == date(2026, 4, 11)


async def test_lesson_check_enforces_anonymous_rate_limit_and_payload_bounds() -> None:
    class _EmptySession:
        async def execute(self, *_args: object, **_kwargs: object) -> object:
            class _Res:
                def first(self) -> None:
                    return None

            return _Res()

    class _StubDB:
        async def ping(self) -> bool:
            return True

        async def session(self):  # type: ignore[no-untyped-def]
            yield _EmptySession()

        async def close(self) -> None:
            return None

    store = InMemoryKVStore()
    cfg = Settings(
        _env_file=None,  # type: ignore[call-arg]
        environment="test",
        database_url="postgresql+asyncpg://u:p@localhost:5432/db",
        session_secret="r" * 64,
        app_base_url="http://localhost:3000",
    )
    app = create_app(settings=cfg, db_manager=_StubDB(), kv_store=store)  # type: ignore[arg-type]
    headers = {"Origin": "http://localhost:3000"}

    async with httpx.AsyncClient(
        transport=ASGITransport(app=app), base_url="http://localhost:3000"
    ) as client:
        # Huge payload rejected at Pydantic validation with 422
        r_big = await client.post(
            "/api/v2/lesson-items/1/check",
            json={"submitted_answer": "a" * 1000},
            headers=headers,
        )
        assert r_big.status_code == 422

        # 1 (r_big above) + 19 valid = 20 allowed; 21st hits 429 rate limit
        for _ in range(19):
            r = await client.post(
                "/api/v2/lesson-items/999/check",
                json={"submitted_answer": "5"},
                headers=headers,
            )
            assert r.status_code == 404

        r_limited = await client.post(
            "/api/v2/lesson-items/999/check",
            json={"submitted_answer": "5"},
            headers=headers,
        )
        assert r_limited.status_code == 429
        assert "Retry-After" in r_limited.headers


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
        async for session in db.session():
            topic = Topic(name="Linear Algebra S2", name_norm="linear algebra s2", path="t9001")
            session.add(topic)
            await session.flush()

            item_math = Item(
                scope=ItemScope.BANK,
                status=ItemStatus.PUBLISHED,
                kind=ItemKind.MATH_INPUT,
                answer_mode=AnswerMode.WRITTEN,
                difficulty=DifficultyLevel.A,
                text=r"Compute $\frac{5}{2}$ as a mixed fraction or decimal.",
                payload={},
                answer_key={"value": "5/2"},
            )
            item_mcq6 = Item(
                scope=ItemScope.BANK,
                status=ItemStatus.PUBLISHED,
                kind=ItemKind.MCQ_MULTI,
                answer_mode=AnswerMode.CHOICES,
                difficulty=DifficultyLevel.B,
                text="Pick A and C",
                payload={"options": [{"label": ch, "text": ch} for ch in "ABCDEF"]},
                answer_key={"labels": ["A", "C"]},
            )
            item_draft = Item(
                scope=ItemScope.BANK,
                status=ItemStatus.DRAFT,
                kind=ItemKind.MATH_INPUT,
                answer_mode=AnswerMode.WRITTEN,
                difficulty=DifficultyLevel.C,
                text="Unpublished draft item must never be shown to students",
                payload={},
                answer_key={"value": "42"},
            )
            session.add_all([item_math, item_mcq6, item_draft])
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
            li_draft = LessonItem(mini_lesson_id=mini.id, item_id=item_draft.id, sort_order=2)
            session.add_all([li, li_draft])

            folder = ExamFolder(name="ENT 2026 S2", sort_order=1)
            session.add(folder)
            await session.flush()
            exam = ExamTemplate(folder_id=folder.id, title="Variant S2-1", expected_items_count=2)
            session.add(exam)
            await session.flush()
            slot1 = ExamSlot(exam_template_id=exam.id, item_id=item_math.id, sort_order=1)
            slot2 = ExamSlot(exam_template_id=exam.id, item_id=item_mcq6.id, sort_order=2)
            slot_draft = ExamSlot(exam_template_id=exam.id, item_id=item_draft.id, sort_order=3)
            session.add_all([slot1, slot2, slot_draft])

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
            li_draft_id = li_draft.id
            exam_id = exam.id
            slot1_id = slot1.id
            slot2_id = slot2.id
            item_math_id = item_math.id
            item_mcq6_id = item_mcq6.id
            twin_id = twin.id
            ann_id = ann.id

        headers = {"Origin": "http://localhost:3000"}
        async with httpx.AsyncClient(
            transport=ASGITransport(app=app), base_url="http://localhost:3000"
        ) as client:
            # 0. Anonymous lesson check works WITHOUT polluting `attempts` table; draft item is hidden (404)
            r_anon = await client.post(
                f"/api/v2/lesson-items/{li_id}/check",
                json={"submitted_answer": "5/2"},
                headers=headers,
            )
            assert r_anon.status_code == 200
            assert r_anon.json()["is_correct"] is True
            async for session in db.session():
                anon_attempts = int(
                    (
                        await session.execute(select(func.count(Attempt.id)).where(Attempt.user_id.is_(None)))
                    ).scalar_one()
                    or 0
                )
                assert anon_attempts == 0

            r_draft_check = await client.post(
                f"/api/v2/lesson-items/{li_draft_id}/check",
                json={"submitted_answer": "42"},
                headers=headers,
            )
            assert r_draft_check.status_code == 404

            # Sign in
            r_login = await client.post(
                "/api/v2/auth/dev-login",
                json={"email": "student-stage2@qazmath.kz", "nickname": "Nurlan"},
                headers=headers,
            )
            assert r_login.status_code == 200
            user_id = int(r_login.json()["user"]["id"])

            # 1. Curriculum browse: draft item excluded, no answer_key leaked
            r_mods = await client.get("/api/v2/modules")
            assert r_mods.status_code == 200
            mod_row = next(m for m in r_mods.json()["modules"] if m["id"] == mod_id)
            assert mod_row["total_items"] == 1  # Draft item excluded!

            r_lesson = await client.get(f"/api/v2/lessons/{lesson_id}")
            assert r_lesson.status_code == 200
            lesson_items = r_lesson.json()["mini_lessons"][0]["items"]
            assert len(lesson_items) == 1
            assert "answer_key" not in lesson_items[0]["prompt"]

            # 2. Wrong lesson answer -> enqueues mistake + updates Mastery Map
            r_wrong = await client.post(
                f"/api/v2/lesson-items/{li_id}/check",
                json={"submitted_answer": "99"},
                headers=headers,
            )
            assert r_wrong.status_code == 200
            assert r_wrong.json()["is_correct"] is False

            # 3. Concurrent double-submit of correct lesson answer returns 200 on both (zero 500s!)
            r_c1, r_c2 = await asyncio.gather(
                client.post(
                    f"/api/v2/lesson-items/{li_id}/check",
                    json={"submitted_answer": r"2\frac{1}{2}"},
                    headers=headers,
                ),
                client.post(
                    f"/api/v2/lesson-items/{li_id}/check",
                    json={"submitted_answer": "2,5"},
                    headers=headers,
                ),
            )
            assert r_c1.status_code == 200 and r_c2.status_code == 200
            assert r_c1.json()["is_correct"] is True and r_c2.json()["is_correct"] is True
            assert max(r_c1.json()["total_solved"], r_c2.json()["total_solved"]) == 1

            # 4. Empty exam draft MUST NOT create a phantom draft in catalog
            r_empty_draft = await client.put(
                f"/api/v2/exams/{exam_id}/draft",
                json={"answers": {}, "current_index": 0},
                headers=headers,
            )
            assert r_empty_draft.status_code == 200
            r_exam_no_draft = await client.get(f"/api/v2/exams/{exam_id}")
            assert r_exam_no_draft.status_code == 200
            assert r_exam_no_draft.json()["draft"] is None
            assert len(r_exam_no_draft.json()["slots"]) == 2  # Draft slot excluded!

            # Non-empty draft persists properly
            r_draft = await client.put(
                f"/api/v2/exams/{exam_id}/draft",
                json={"answers": {str(slot1_id): "99"}, "current_index": 1},
                headers=headers,
            )
            assert r_draft.status_code == 200
            assert (await client.get(f"/api/v2/exams/{exam_id}")).json()["draft"]["current_index"] == 1

            # 5. Exam submit with slot2 SKIPPED (unanswered) + concurrent double-submit with same attempt_id
            # slot1 wrong (0/1), slot2 skipped (0/2) -> score 0/3, but ONLY slot1 enqueued into review_queue!
            r_s1, r_s2 = await asyncio.gather(
                client.post(
                    f"/api/v2/exams/{exam_id}/submit",
                    json={"answers": {str(slot1_id): "99"}, "attempt_id": "idem-s2-concurrent"},
                    headers=headers,
                ),
                client.post(
                    f"/api/v2/exams/{exam_id}/submit",
                    json={"answers": {str(slot1_id): "99"}, "attempt_id": "idem-s2-concurrent"},
                    headers=headers,
                ),
            )
            assert r_s1.status_code == 200 and r_s2.status_code == 200
            assert r_s1.json()["id"] == r_s2.json()["id"]
            assert r_s1.json()["score"] == 0.0 and r_s1.json()["max_score"] == 3.0

            # Verify skipped slot2 was NOT added to review_queue
            async for session in db.session():
                mcq6_rq = int(
                    (
                        await session.execute(
                            select(func.count(ReviewQueue.id)).where(
                                ReviewQueue.user_id == user_id,
                                ReviewQueue.item_id == item_mcq6_id,
                            )
                        )
                    ).scalar_one()
                    or 0
                )
                assert mcq6_rq == 0

            # 6. Retaking the SAME exam with the SAME wrong answer does NOT duplicate review_queue rows
            r_retake = await client.post(
                f"/api/v2/exams/{exam_id}/submit",
                json={"answers": {str(slot1_id): "88", str(slot2_id): ["A"]}, "attempt_id": "idem-s2-retake"},
                headers=headers,
            )
            assert r_retake.status_code == 200
            assert r_retake.json()["score"] == 1.0  # partial 1/2 on mcq6!

            async for session in db.session():
                exam_rq_math = int(
                    (
                        await session.execute(
                            select(func.count(ReviewQueue.id)).where(
                                ReviewQueue.user_id == user_id,
                                ReviewQueue.item_id == item_math_id,
                                ReviewQueue.source_context == AttemptContext.EXAM,
                            )
                        )
                    ).scalar_one()
                    or 0
                )
                assert exam_rq_math == 1  # Deduplicated across both exam attempts!

            # 7. Mastery Map & Unified FSRS Review Queue with approved twin variant
            r_mastery = await client.get("/api/v2/mastery")
            assert r_mastery.status_code == 200
            assert r_mastery.json()["topics_practiced"] >= 1

            r_rq = await client.get("/api/v2/review/queue")
            assert r_rq.status_code == 200
            math_entry = next(e for e in r_rq.json()["items"] if e["variant_id"] == twin_id)

            r_rev = await client.post(
                f"/api/v2/review/{math_entry['queue_id']}/submit",
                json={"submitted_answer": r"3\frac{1}{2}", "variant_id": twin_id},
                headers=headers,
            )
            assert r_rev.status_code == 200
            assert r_rev.json()["is_correct"] is True
            assert r_rev.json()["new_status"] == "scheduled"
            # Reviewed minutes after the mistake: FSRS keeps the card short-term (under a day)
            assert 0.0 < r_rev.json()["stability_days"] < 1.0
            assert r_rev.json()["next_review_at"] is not None

            # 8. Dashboard, Report, and Announcement dismiss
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
            assert (await client.get("/api/v2/announcements/active")).json()["announcement"] is None
    finally:
        await kv.close()
        await db.close()

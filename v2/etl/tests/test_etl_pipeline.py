"""Unit tests and live PostgreSQL 17 V1 -> V2 round-trip + idempotency tests for QazMath ETL."""

from __future__ import annotations

import io
import json
import os
import subprocess
import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path

import psycopg
import pytest
from PIL import Image

from qazmath_etl.backfill_mastery import (
    AttemptRecord,
    compute_mastery_rows,
    compute_review_queue_from_attempts,
)
from qazmath_etl.media_sync import collect_v1_to_v2_media_key_map, validate_and_convert_webp
from qazmath_etl.pipeline import run_migration
from qazmath_etl.transforms import (
    build_v2_exam_review_snapshot,
    compute_topic_ltree_rows,
    deduplicate_and_transform_users,
    extract_v1_source_media_key,
    format_expected_answer,
    normalize_media_key,
    normalize_v1_task_content,
    parse_v1_date,
    parse_v1_timestamp,
    split_bank_tasks_and_twins,
    transform_collection_and_items,
    transform_quiz_sessions,
    unpack_trial_test_result_to_attempts,
)
from qazmath_etl.verify import verify_migration


class TestPureTransforms:
    def test_timestamp_and_date_parsing(self) -> None:
        ts1 = parse_v1_timestamp("2026-03-10 14:30:00")
        assert ts1 == datetime(2026, 3, 10, 14, 30, 0, tzinfo=UTC)
        ts2 = parse_v1_timestamp("2026-03-10T14:30:00Z")
        assert ts2 == datetime(2026, 3, 10, 14, 30, 0, tzinfo=UTC)
        assert parse_v1_timestamp("not-a-date") is None
        assert parse_v1_date("2026-03-10") == datetime(2026, 3, 10, tzinfo=UTC).date()
        assert parse_v1_date("bad") is None

    def test_user_email_deduplication_preserves_canonical_id_and_highest_role(self) -> None:
        raw = [
            {
                "id": 10,
                "email": "Alice@Example.COM",
                "nickname": "Alice",
                "streak": 2,
                "total_solved": 15,
                "language": "kk",
                "is_admin": 0,
                "created_at": "2026-01-01 00:00:00",
            },
            {
                "id": 25,
                "email": "alice@example.com",
                "nickname": "Alice2",
                "streak": 7,
                "total_solved": 42,
                "admin_role": "content_editor",
                "created_at": "2026-02-01 00:00:00",
            },
            {
                "id": 30,
                "email": "bob@example.com",
                "is_admin": 1,
                "streak": -3,
                "total_solved": 5,
            },
        ]
        res = deduplicate_and_transform_users(raw)
        assert len(res.rows) == 2
        assert res.id_remap == {10: 10, 25: 10, 30: 30}
        alice = res.rows[0]
        assert alice["id"] == 10
        assert alice["email"] == "alice@example.com"
        assert alice["admin_role"] == "content_editor"
        assert alice["streak"] == 7
        assert alice["total_solved"] == 42
        assert alice["locale"] == "kk"

        bob = res.rows[1]
        assert bob["admin_role"] == "super_admin"
        assert bob["streak"] == 0

    def test_topic_ltree_paths_and_cycle_breaking(self) -> None:
        raw = [
            {"id": 1, "parent_id": None, "name": "Algebra", "name_norm": "algebra"},
            {"id": 2, "parent_id": 1, "name": "Quadratics", "name_norm": "quadratics"},
            {"id": 3, "parent_id": 2, "name": "Vieta", "name_norm": "vieta"},
            # Cycle 4 <-> 5 and self-parent 6 -> 6 and orphan 7 -> 999
            {"id": 4, "parent_id": 5, "name": "CycleA", "name_norm": "cyclea"},
            {"id": 5, "parent_id": 4, "name": "CycleB", "name_norm": "cycleb"},
            {"id": 6, "parent_id": 6, "name": "Self", "name_norm": "self"},
            {"id": 7, "parent_id": 999, "name": "Orphan", "name_norm": "orphan"},
        ]
        rows = compute_topic_ltree_rows(raw)
        by_id = {r["id"]: r for r in rows}
        assert by_id[1]["path"] == "t1"
        assert by_id[2]["path"] == "t1.t2"
        assert by_id[3]["path"] == "t1.t2.t3"
        assert by_id[6]["parent_id"] is None and by_id[6]["path"] == "t6"
        assert by_id[7]["parent_id"] is None and by_id[7]["path"] == "t7"
        # Cycle broken cleanly without recursion error
        assert by_id[4]["parent_id"] is None or by_id[5]["parent_id"] is None

    def test_v1_task_content_normalization_covers_all_kinds(self) -> None:
        # Quiz TF with legacy A/B answer
        kind, mode, _payload, key = normalize_v1_task_content(
            {"question_type": "tf", "answer": "B"}, is_quiz=True
        )
        assert kind == "true_false" and mode == "choices" and key == {"value": False}

        # Legacy 6-option MCQ -> mcq_multi
        opts6 = json.dumps([{"label": lbl, "text": lbl} for lbl in "ABCDEF"])
        kind, mode, payload, key = normalize_v1_task_content(
            {"question_type": "mcq", "answer_mode": "written", "answer": '["C", "A"]', "options": opts6}
        )
        assert kind == "mcq_multi" and mode == "written" and key == {"labels": ["A", "C"]}
        assert len(payload["options"]) == 6

        # Select -> matching
        kind, mode, _payload, key = normalize_v1_task_content(
            {"question_type": "select", "answer": '["D", "A"]'}
        )
        assert kind == "matching" and key == {"pairs": ["D", "A"]}

    def test_bank_and_twin_separation(self) -> None:
        bank = [
            {"id": 100, "question_type": "input", "answer": "5", "text": "2+3=?", "difficulty": "A"},
            {"id": 101, "question_type": "input", "answer": "7", "text": "3+4=?", "difficulty": "A"},
        ]
        twins = [
            {
                "id": 9,
                "parent_task_id": 100,
                "twin_task_id": 101,
                "status": "approved",
                "ai_model": "gpt-4o",
                "ai_check_status": "match",
                "ai_check_answer": "7",
            }
        ]
        split = split_bank_tasks_and_twins(bank, twins, user_id_remap={})
        assert [i["id"] for i in split.items] == [100]
        assert len(split.variants) == 1
        assert split.variants[0]["parent_item_id"] == 100
        assert split.variants[0]["legacy_bank_id"] == 101
        assert split.variants[0]["origin"] == "ai"
        assert split.twin_bank_to_parent == {101: 100}

    def test_unpack_trial_test_result_attempts_and_collection_items(self) -> None:
        res_row = {
            "answers": json.dumps(
                {
                    "501": {"answer": "B", "is_correct": True, "score": 1, "max_score": 1},
                    "502": {"answer": '["A"]', "is_correct": False, "score": 1, "max_score": 2},
                }
            ),
            "completed_at": "2026-04-01T10:00:00Z",
        }
        attempts = unpack_trial_test_result_to_attempts(
            res_row, user_id=10, exam_attempt_id=88, slot_to_item_id={501: 100, 502: 200}
        )
        assert len(attempts) == 2
        assert {a["item_id"] for a in attempts} == {100, 200}
        assert all(a["context_type"] == "exam" for a in attempts)

        # The shape V1 actually saves: `correct`, not `is_correct`; blank slots are skips
        v1_row = {
            "answers": json.dumps(
                {
                    "601": {
                        "answer": "B",
                        "correct": True,
                        "score": 1,
                        "max_score": 1,
                        "correct_answer": "B",
                    },
                    "602": {
                        "answer": "",
                        "correct": False,
                        "score": 0,
                        "max_score": 1,
                        "correct_answer": None,
                    },
                    "603": {"answer": '["", " "]', "correct": False, "score": 0, "max_score": 2},
                    "604": {"answer": '["A", ""]', "correct": False, "score": 1, "max_score": 2},
                    "605": {
                        "answer": "7",
                        "correct": False,
                        "score": 0,
                        "max_score": 1,
                        "correct_answer": "8",
                    },
                    "606": "   ",
                }
            ),
            "completed_at": "2026-04-02T10:00:00Z",
        }
        v1_attempts = unpack_trial_test_result_to_attempts(
            v1_row,
            user_id=10,
            exam_attempt_id=89,
            slot_to_item_id={601: 100, 602: 200, 603: 300, 604: 400, 605: 500, 606: 600},
        )
        by_item = {a["item_id"]: a for a in v1_attempts}
        assert set(by_item) == {100, 400, 500}
        assert by_item[100]["is_correct"] is True
        assert by_item[400]["is_correct"] is False and by_item[400]["score"] == 1
        assert by_item[500]["is_correct"] is False

        # List format: unanswered entries are skipped; no flag means full score is required
        list_attempts = unpack_trial_test_result_to_attempts(
            {
                "answers": [
                    {"task_id": 701, "answer": "C", "score": 2, "max_score": 2},
                    {"task_id": 702, "answer": None, "is_correct": False},
                    {"task_id": 703, "answer": "D", "score": 1, "max_score": 2},
                ],
                "completed_at": "2026-04-03T10:00:00Z",
            },
            user_id=10,
            exam_attempt_id=90,
            slot_to_item_id={701: 100, 702: 200, 703: 300},
        )
        assert [(a["item_id"], a["is_correct"]) for a in list_attempts] == [(100, True), (300, False)]

        col, items = transform_collection_and_items(
            {"id": 5, "user_id": 10, "title": "Worksheet 1", "task_ids": [101, 100, 999, "bad"]},
            user_id_remap={10: 10},
            valid_item_ids={100, 200},
            twin_bank_to_parent={101: 100},
        )
        assert col is not None
        # Twin 101 resolved to 100, duplicate 100 skipped, missing 999 skipped
        assert items == [{"collection_id": 5, "item_id": 100, "position": 0}]

    def test_v1_exam_result_becomes_v2_per_question_review(self) -> None:
        res_row = {
            "answers": json.dumps(
                {
                    "502": {
                        "answer": "",
                        "correct": False,
                        "score": 0,
                        "max_score": 1,
                        "correct_answer": None,
                    },
                    "501": {"answer": '["A", "C"]', "correct": False, "score": 1, "max_score": 2},
                    "503": {"answer": "12", "correct": True, "score": 1, "max_score": 1},
                    "999": {"answer": "5", "correct": True, "score": 1, "max_score": 1},
                }
            )
        }
        snap = build_v2_exam_review_snapshot(
            res_row,
            slot_to_item_id={501: 100, 502: 200, 503: 300},
            slot_sort_order={501: 2, 502: 1, 503: 2},
            items_by_id={
                100: {"id": 100, "text": "Pick two", "answer_key": {"labels": ["A", "B"]}},
                200: {"id": 200, "text": "2 + 3 = ?", "answer_key": {"value": "5"}},
                300: {"id": 300, "text": "3 * 4 = ?", "answer_key": {"value": "12"}},
            },
            topic_names_by_item={200: ["Algebra", "Sums"]},
        )
        items = snap["items"]
        # Slot 999 no longer exists; the rest follow the exam order (sort_order, then slot id)
        assert [(i["position"], i["slot_id"]) for i in items] == [(1, 502), (2, 501), (3, 503)]
        blank, partial, right = items
        assert blank["submitted_answer"] is None and blank["reason"] == "unanswered"
        assert blank["is_correct"] is False and blank["score"] == 0.0
        assert blank["expected_answer"] == "5" and blank["topic_names"] == ["Algebra", "Sums"]
        assert partial["submitted_answer"] == '["A", "C"]' and partial["expected_answer"] == ["A", "B"]
        assert partial["is_correct"] is False and (partial["score"], partial["max_score"]) == (1.0, 2.0)
        assert right["is_correct"] is True and right["text"] == "3 * 4 = ?"
        assert all(i["solution_image_url"] is None for i in items)
        json.dumps(snap)  # stored as JSONB

        assert format_expected_answer({"pairs": {"1": "A"}}) == {"1": "A"}
        assert format_expected_answer({"label": "B", "value": "x"}) == "B"
        assert format_expected_answer(None) is None

        # The V2 API must accept every migrated entry as it is
        schemas = pytest.importorskip("qazmath.domains.exams.schemas")
        for entry in items:
            schemas.GradedExamSlotView.model_validate(entry)

    def test_quiz_sessions_enforce_null_solo_pin_and_active_pin_uniqueness(self) -> None:
        raw = [
            {
                "id": 1,
                "quiz_id": 1,
                "host_id": 10,
                "mode": "solo",
                "pin_code": "123456",
                "status": "in_progress",
            },
            {
                "id": 2,
                "quiz_id": 1,
                "host_id": 10,
                "mode": "self_paced",
                "pin_code": "777777",
                "status": "lobby",
            },
            {
                "id": 3,
                "quiz_id": 1,
                "host_id": 10,
                "mode": "self_paced",
                "pin_code": "777777",
                "status": "lobby",
            },
        ]
        sessions = transform_quiz_sessions(raw, user_id_remap={10: 10}, valid_quiz_ids={1})
        by_id = {s["id"]: s for s in sessions}
        assert by_id[1]["pin_code"] is None
        # Newest session (id=3) keeps lobby, older colliding session (id=2) closed cleanly
        assert by_id[3]["status"] == "lobby"
        assert by_id[2]["status"] == "finished"

    def test_legacy_media_keys_extract_source_and_normalize_deterministically(self) -> None:
        import re

        safe_re = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9/_\-.]{1,254}$")

        # Clean keys stay untouched
        assert extract_v1_source_media_key("bank/q12.webp") == "bank/q12.webp"
        assert normalize_media_key("bank/q12.webp") == "bank/q12.webp"

        # Legacy spaces, parens, and ?v=2 query suffix
        raw_legacy = "bank/12/solution (1).jpg?v=2"
        assert extract_v1_source_media_key(raw_legacy) == "bank/12/solution (1).jpg"
        norm1 = normalize_media_key(raw_legacy)
        norm2 = normalize_media_key("bank/12/solution (1).jpg?v=99")
        assert norm1 is not None
        assert norm1 == norm2  # deterministic and query-invariant
        assert safe_re.match(norm1)
        assert norm1.startswith("bank/12/solution_1_")
        assert norm1.endswith(".jpg")

        # Legacy full URL with Cyrillic filename (with & without ASCII digits)
        cyr = "https://s3.example.com/uploads/%D0%B5%D1%81%D0%B5%D0%BF%20(2).png?v=5"
        assert extract_v1_source_media_key(cyr) == "uploads/есеп (2).png"
        cyr_norm = normalize_media_key(cyr)
        assert cyr_norm is not None
        assert safe_re.match(cyr_norm)
        assert cyr_norm.startswith("uploads/2_")
        assert cyr_norm.endswith(".png")

        pure_cyr_norm = normalize_media_key("uploads/есеп.png")
        assert pure_cyr_norm is not None
        assert safe_re.match(pure_cyr_norm)
        assert pure_cyr_norm.startswith("uploads/asset_")
        assert pure_cyr_norm.endswith(".png")

        # Traversal attempts rejected cleanly
        assert extract_v1_source_media_key("../etc/passwd") is None
        assert normalize_media_key("bank/../../secret.png") is None

    def test_real_v1_prod_column_names_twins_collections_users_and_quiz_sessions(self) -> None:
        users = deduplicate_and_transform_users(
            [{"id": 1, "email": "admin@qazmath.kz", "last_active": "2026-04-01 12:00:00"}]
        )
        assert users.rows[0]["last_active_at"] is not None

        split = split_bank_tasks_and_twins(
            [
                {
                    "id": 100,
                    "question_type": "input",
                    "answer": "5",
                    "text": "2+3",
                    "solution_filename": "sol_100.png",
                },
                {
                    "id": 101,
                    "question_type": "input",
                    "answer": "7",
                    "text": "3+4",
                    "solution_filename": "sol_101.png",
                },
            ],
            [{"id": 5, "source_bank_task_id": 100, "twin_bank_task_id": 101, "status": "approved"}],
            user_id_remap={1: 1},
        )
        assert split.items[0]["solution_image_key"] == "solutions/sol_100.png"
        assert split.variants[0]["parent_item_id"] == 100
        assert split.variants[0]["legacy_bank_id"] == 101
        assert split.variants[0]["solution_image_key"] == "solutions/sol_101.png"

        col, items = transform_collection_and_items(
            {
                "id": 9,
                "user_id": 1,
                "title": "ENT Sheet",
                "task_ids": [100],
                "title_image": "cover.png",
                "background_image": "bg.png",
            },
            user_id_remap={1: 1},
            valid_item_ids={100},
            twin_bank_to_parent={},
        )
        assert col is not None and len(items) == 1
        assert col["title_image_key"] == "collections/cover.png"
        assert col["background_image_key"] == "collections/bg.png"

        qs = transform_quiz_sessions(
            [
                {
                    "id": 20,
                    "quiz_id": 1,
                    "host_id": 1,
                    "pin_code": "111222",
                    "status": "in_progress",
                    "settings": '{"mode": "solo"}',
                }
            ],
            user_id_remap={1: 1},
            valid_quiz_ids={1},
        )
        assert qs[0]["mode"] == "solo"
        assert qs[0]["pin_code"] is None


class TestMasteryBackfillAndMedia:
    def test_mastery_and_unified_review_queue_cover_lessons_exams_and_quizzes(self) -> None:
        t0 = datetime(2026, 4, 1, 12, 0, tzinfo=UTC)
        attempts = [
            # Lesson fail then later solved -> scheduled
            AttemptRecord(1, 100, "lesson", 10, False, t0),
            AttemptRecord(1, 100, "review", 10, True, t0 + timedelta(hours=2)),
            # Exam fail (unsolved) -> pending
            AttemptRecord(1, 101, "exam", 50, False, t0 + timedelta(hours=3)),
            # Quiz fail (unsolved) -> pending
            AttemptRecord(1, 102, "quiz_live", 70, False, t0 + timedelta(hours=4)),
        ]
        mastery = compute_mastery_rows(attempts, {100: [1], 101: [1], 102: [1]})
        assert len(mastery) == 1
        m = mastery[0]
        assert m["user_id"] == 1 and m["topic_id"] == 1
        assert m["attempts_total"] == 4
        assert m["first_try_total"] == 3 and m["first_try_correct"] == 0
        assert m["weak_items_count"] == 2  # items 101 and 102 still weak; 100 resolved!
        assert 0 <= m["mastery_score"] <= 100

        rq = compute_review_queue_from_attempts(attempts, now=t0 + timedelta(days=1))
        by_ctx = {r["source_context"]: r for r in rq}
        assert set(by_ctx.keys()) == {"lesson", "exam", "quiz_live"}
        assert by_ctx["lesson"]["status"] == "scheduled"
        assert by_ctx["exam"]["status"] == "pending"
        assert by_ctx["quiz_live"]["status"] == "pending"

    def test_pillow_validation_and_webp_conversion(self) -> None:
        buf = io.BytesIO()
        Image.new("RGB", (16, 16), color=(37, 99, 235)).save(buf, format="PNG")
        valid, webp = validate_and_convert_webp(buf.getvalue())
        assert valid is True
        assert webp is not None and webp[:4] == b"RIFF"

        bad_valid, bad_webp = validate_and_convert_webp(b"not an image at all")
        assert bad_valid is False and bad_webp is None


@pytest.mark.skipif(
    not os.getenv("TEST_POSTGRES_ADMIN_URL"),
    reason="Live PostgreSQL 17 round-trip ETL test (runs in CI / Docker)",
)
def test_live_postgres_v1_to_v2_roundtrip_and_double_run_idempotency() -> None:
    admin_url = os.environ["TEST_POSTGRES_ADMIN_URL"]
    base_url = admin_url.rsplit("/", 1)[0]
    v1_db = "qazmath_etl_v1_sim"
    v2_db = "qazmath_etl_v2_sim"
    v1_dsn = f"{base_url}/{v1_db}"
    v2_dsn = f"{base_url}/{v2_db}"

    with psycopg.connect(admin_url, autocommit=True) as admin:
        admin.execute(f"DROP DATABASE IF EXISTS {v1_db}")
        admin.execute(f"DROP DATABASE IF EXISTS {v2_db}")
        admin.execute(f"CREATE DATABASE {v1_db}")
        admin.execute(f"CREATE DATABASE {v2_db}")

    try:
        # 1. Apply Alembic V2 schema onto v2_db
        backend_dir = Path(__file__).resolve().parents[2] / "backend"
        env = dict(os.environ)
        env["ENVIRONMENT"] = "test"
        env["DATABASE_URL"] = v2_dsn.replace("postgresql://", "postgresql+asyncpg://", 1)
        env["SESSION_SECRET"] = "etl-test-secret-0123456789abcdef0123456789abcdef"
        subprocess.run(
            [sys.executable, "-m", "alembic", "upgrade", "head"],
            cwd=backend_dir,
            env=env,
            check=True,
        )

        # 2. Seed realistic mini-V1 database (case-variant emails, twin, lesson, exam, solo quiz, collection)
        with psycopg.connect(v1_dsn) as v1:
            v1.execute(
                """
                CREATE TABLE users (
                    id SERIAL PRIMARY KEY, email TEXT, nickname TEXT, is_admin INT DEFAULT 0,
                    admin_role TEXT, language TEXT, streak INT DEFAULT 0, last_streak_date TEXT,
                    total_solved INT DEFAULT 0, last_active_at TEXT, last_seen_path TEXT, created_at TEXT
                );
                CREATE TABLE bank_topics (id SERIAL PRIMARY KEY, parent_id INT, name TEXT, name_norm TEXT);
                CREATE TABLE bank_sources (id SERIAL PRIMARY KEY, name TEXT, name_norm TEXT);
                CREATE TABLE bank_tasks (
                    id SERIAL PRIMARY KEY, text TEXT, answer TEXT, question_type TEXT, answer_mode TEXT,
                    options TEXT, difficulty TEXT, text_scale TEXT, current_version INT DEFAULT 1,
                    image_filename TEXT, created_by INT, created_at TEXT, updated_at TEXT, deleted_at TEXT
                );
                CREATE TABLE bank_task_twins (
                    id SERIAL PRIMARY KEY, parent_task_id INT, twin_task_id INT, status TEXT,
                    ai_model TEXT, ai_check_status TEXT, ai_check_answer TEXT,
                    sort_order INT DEFAULT 0, created_at TEXT
                );
                CREATE TABLE bank_task_topic_map (task_id INT, topic_id INT);
                CREATE TABLE modules (
                    id SERIAL PRIMARY KEY, name TEXT, sort_order INT DEFAULT 0, created_at TEXT
                );
                CREATE TABLE sections (
                    id SERIAL PRIMARY KEY, module_id INT, name TEXT,
                    sort_order INT DEFAULT 0, created_at TEXT
                );
                CREATE TABLE lessons (
                    id SERIAL PRIMARY KEY, section_id INT, lesson_number INT,
                    title TEXT, sort_order INT DEFAULT 0, created_at TEXT
                );
                CREATE TABLE mini_lessons (
                    id SERIAL PRIMARY KEY, lesson_id INT, mini_index INT,
                    title TEXT, sort_order INT DEFAULT 0, created_at TEXT
                );
                CREATE TABLE tasks (
                    id SERIAL PRIMARY KEY, mini_lesson_id INT, section_id INT, bank_task_id INT,
                    text TEXT, answer TEXT, question_type TEXT,
                    sort_order INT DEFAULT 0, created_at TEXT
                );
                CREATE TABLE solutions (
                    id SERIAL PRIMARY KEY, user_id INT, task_id INT,
                    answer TEXT, is_correct INT, created_at TEXT
                );
                CREATE TABLE trial_tests (
                    id SERIAL PRIMARY KEY, title TEXT, expected_tasks_count INT DEFAULT 40,
                    is_hidden INT DEFAULT 0, created_at TEXT
                );
                CREATE TABLE trial_test_tasks (
                    id SERIAL PRIMARY KEY, trial_test_id INT, bank_task_id INT,
                    sort_order INT DEFAULT 0, created_at TEXT
                );
                CREATE TABLE trial_test_results (
                    id SERIAL PRIMARY KEY, user_id INT, trial_test_id INT,
                    score NUMERIC, total NUMERIC, percentage NUMERIC,
                    answers TEXT, attempt_id TEXT, completed_at TEXT
                );
                CREATE TABLE quizzes (
                    id SERIAL PRIMARY KEY, title TEXT, created_by INT, grade INT,
                    topic TEXT, is_public INT DEFAULT 1, created_at TEXT
                );
                CREATE TABLE quiz_questions (
                    id SERIAL PRIMARY KEY, quiz_id INT, question_text TEXT,
                    question_type TEXT, correct_answer TEXT, time_limit INT DEFAULT 30,
                    points INT DEFAULT 1000, sort_order INT DEFAULT 0, created_at TEXT
                );
                CREATE TABLE quiz_sessions (
                    id SERIAL PRIMARY KEY, quiz_id INT, host_id INT, mode TEXT,
                    pin_code TEXT, status TEXT, settings TEXT, created_at TEXT
                );
                CREATE TABLE task_collections (
                    id SERIAL PRIMARY KEY, user_id INT, title TEXT,
                    task_ids JSONB, created_at TEXT, updated_at TEXT
                );
                CREATE TABLE announcements (
                    id SERIAL PRIMARY KEY, title TEXT, body TEXT,
                    client_request_id TEXT, created_by INT, created_at TEXT
                );
                """
            )
            v1.execute(
                """
                INSERT INTO users (id, email, nickname, streak, total_solved, language, created_at) VALUES
                    (1, 'Student@QazMath.kz', 'Aidos', 3, 10, 'kk', '2026-01-10 09:00:00'),
                    (2, 'student@qazmath.kz', 'Aidos Dup', 5, 12, 'kk', '2026-02-10 09:00:00');
                INSERT INTO bank_topics (id, parent_id, name, name_norm)
                    VALUES (1, NULL, 'Algebra', 'algebra');
                INSERT INTO bank_tasks (
                    id, text, answer, question_type, answer_mode, difficulty,
                    image_filename, created_by, created_at
                ) VALUES
                    (
                        10, '2 + 3 = ?', '5', 'input', 'written', 'A',
                        'bank/12/solution (1).jpg?v=2', 1, '2026-01-11 10:00:00'
                    ),
                    (
                        11, '4 + 3 = ?', '7', 'input', 'written', 'A',
                        NULL, 1, '2026-01-11 10:05:00'
                    );
                INSERT INTO bank_task_twins (
                    id, parent_task_id, twin_task_id, status, ai_model, ai_check_status, ai_check_answer
                ) VALUES (1, 10, 11, 'approved', 'gpt-4o', 'match', '7');
                INSERT INTO bank_task_topic_map (task_id, topic_id) VALUES (10, 1);
                INSERT INTO modules (id, name) VALUES (1, 'M1');
                INSERT INTO sections (id, module_id, name) VALUES (1, 1, 'S1');
                INSERT INTO lessons (id, section_id, lesson_number, title) VALUES (1, 1, 1, 'L1');
                INSERT INTO mini_lessons (id, lesson_id, mini_index, title) VALUES (1, 1, 1, 'ML1');
                INSERT INTO tasks (id, mini_lesson_id, bank_task_id, text, answer, question_type)
                    VALUES (100, 1, 10, '2+3=?', '5', 'input');
                INSERT INTO solutions (id, user_id, task_id, answer, is_correct, created_at) VALUES
                    (1, 2, 100, '4', 0, '2026-03-01 10:00:00'),
                    (2, 1, 100, '5', 1, '2026-03-01 10:05:00');
                INSERT INTO trial_tests (id, title) VALUES (1, 'ENT Variant 1');
                INSERT INTO trial_test_tasks (id, trial_test_id, bank_task_id) VALUES (50, 1, 10);
                INSERT INTO trial_test_results (
                    id, user_id, trial_test_id, score, total, percentage, answers, completed_at
                ) VALUES (
                    1, 1, 1, 0, 1, 0,
                    '{"50":{"answer":"9","is_correct":false,"score":0,"max_score":1}}',
                    '2026-03-02 12:00:00'
                ), (
                    2, 1, 1, 0, 1, 0,
                    '{"50":{"answer":"8","correct":false,"score":0,"max_score":1,"correct_answer":"5"}}',
                    '2026-03-03 12:00:00'
                ), (
                    3, 1, 1, 0, 1, 0,
                    '{"50":{"answer":"","correct":false,"score":0,"max_score":1,"correct_answer":null}}',
                    '2026-03-04 12:00:00'
                );
                INSERT INTO quizzes (id, title, created_by, grade) VALUES (1, 'Quick Quiz', 1, 10);
                INSERT INTO quiz_questions (id, quiz_id, question_text, question_type, correct_answer)
                    VALUES (1, 1, '2+2=4?', 'tf', 'A');
                INSERT INTO quiz_sessions (id, quiz_id, host_id, mode, pin_code, status)
                    VALUES (1, 1, 1, 'solo', '999999', 'in_progress');
                INSERT INTO task_collections (id, user_id, title, task_ids)
                    VALUES (1, 1, 'Sheet 1', '[11, 10]'::jsonb);
                INSERT INTO announcements (id, title, body, client_request_id, created_by)
                    VALUES (1, 'Welcome', 'Hello V2', 'req-1', 1);
                """
            )
            v1.commit()

        # 3. Dry-run first
        dry = run_migration(v1_dsn=v1_dsn, v2_dsn=v2_dsn, apply=False)
        assert dry.counts["users"] == 1
        assert dry.counts["item_variants"] == 1

        # 4. Apply TWICE to guarantee 100% idempotency
        run1 = run_migration(v1_dsn=v1_dsn, v2_dsn=v2_dsn, apply=True)
        run2 = run_migration(v1_dsn=v1_dsn, v2_dsn=v2_dsn, apply=True)
        assert run1.counts == run2.counts

        # 5. Automated Verification must pass 100%
        ver = verify_migration(v1_dsn=v1_dsn, v2_dsn=v2_dsn)
        assert ver.ok, f"Verification failed: {ver.to_dict()}"

        # 6. Exam retakes share one review card keyed by the exam; a blank answer is no attempt
        with psycopg.connect(v2_dsn) as v2:
            exam_attempt_rows = v2.execute(
                "SELECT context_id FROM attempts WHERE context_type = 'exam' ORDER BY context_id"
            ).fetchall()
            assert [r[0] for r in exam_attempt_rows] == [1, 2]
            exam_review_rows = v2.execute(
                "SELECT source_ref_id, status FROM review_queue WHERE source_context = 'exam'"
            ).fetchall()
            assert exam_review_rows == [(1, "pending")]
            snapshots = v2.execute("SELECT id, review_snapshot FROM exam_attempts ORDER BY id").fetchall()
            assert [r[0] for r in snapshots] == [1, 2, 3]
            first = snapshots[0][1]["items"]
            assert len(first) == 1
            assert first[0]["slot_id"] == 50 and first[0]["position"] == 1 and first[0]["item_id"] == 10
            assert first[0]["submitted_answer"] == "9" and first[0]["is_correct"] is False
            assert first[0]["text"] == "2 + 3 = ?" and first[0]["expected_answer"] == "5"
            assert first[0]["topic_names"] == ["Algebra"]
            blank = snapshots[2][1]["items"][0]
            assert blank["submitted_answer"] is None and blank["reason"] == "unanswered"

        # 7. Sanitized legacy V1 media key maps back cleanly for media-sync
        expected_v2_key = normalize_media_key("bank/12/solution (1).jpg?v=2", default_prefix="bank")
        assert expected_v2_key is not None
        key_map = collect_v1_to_v2_media_key_map(v1_dsn)
        assert key_map.get(expected_v2_key) == "bank/12/solution (1).jpg"
    finally:
        with psycopg.connect(admin_url, autocommit=True) as admin:
            admin.execute(f"DROP DATABASE IF EXISTS {v1_db} WITH (FORCE)")
            admin.execute(f"DROP DATABASE IF EXISTS {v2_db} WITH (FORCE)")

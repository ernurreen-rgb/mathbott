"""Schema metadata parity and Alembic initial migration verification."""

from __future__ import annotations

import importlib.util
from pathlib import Path

from sqlalchemy.dialects.postgresql import ARRAY, JSONB

from qazmath.db import models as _models  # noqa: F401
from qazmath.db.base import Base
from qazmath.db.types import CITEXT, LTREE

EXPECTED_TABLES: frozenset[str] = frozenset(
    {
        "users",
        "user_achievements",
        "push_subscriptions",
        "reminder_prompt_events",
        "user_page_visits",
        "admin_audit_logs",
        "topics",
        "sources",
        "items",
        "item_versions",
        "item_variants",
        "item_topics",
        "item_sources",
        "modules",
        "sections",
        "lessons",
        "mini_lessons",
        "lesson_items",
        "user_lesson_progress",
        "user_item_completions",
        "exam_folders",
        "exam_templates",
        "exam_slots",
        "exam_drafts",
        "exam_attempts",
        "quizzes",
        "quiz_items",
        "quiz_sessions",
        "quiz_session_items",
        "quiz_participants",
        "attempts",
        "user_topic_mastery",
        "review_queue",
        "item_reports",
        "collections",
        "collection_items",
        "collection_downloads",
        "announcements",
        "announcement_dismissals",
    }
)


def test_metadata_contains_all_39_native_tables() -> None:
    actual = set(Base.metadata.tables.keys())
    assert actual == EXPECTED_TABLES
    for table_name, table in Base.metadata.tables.items():
        assert len(table.primary_key.columns) >= 1, f"Table {table_name} has no PK"


def test_native_postgres_column_types_and_indexes() -> None:
    users = Base.metadata.tables["users"]
    assert isinstance(users.c.email.type, CITEXT)

    topics = Base.metadata.tables["topics"]
    assert isinstance(topics.c.path.type, LTREE)
    topic_indexes = {idx.name: idx for idx in topics.indexes}
    assert "ix_topics_path_gist" in topic_indexes

    items = Base.metadata.tables["items"]
    assert isinstance(items.c.payload.type, JSONB)
    assert isinstance(items.c.answer_key.type, JSONB)
    item_indexes = {idx.name: idx for idx in items.indexes}
    assert "ix_items_text_trgm" in item_indexes
    assert "ix_items_active_bank" in item_indexes

    quiz_sessions = Base.metadata.tables["quiz_sessions"]
    qs_indexes = {idx.name: idx for idx in quiz_sessions.indexes}
    assert "uq_quiz_sessions_active_pin" in qs_indexes
    assert qs_indexes["uq_quiz_sessions_active_pin"].unique is True

    review_queue = Base.metadata.tables["review_queue"]
    assert isinstance(review_queue.c.tried_variant_ids.type, ARRAY)


def test_alembic_initial_migration_loads_and_covers_all_tables() -> None:
    mig_path = Path(__file__).resolve().parents[1] / "alembic" / "versions" / "0001_v2_initial.py"
    assert mig_path.exists()
    source = mig_path.read_text(encoding="utf-8")
    for table_name in EXPECTED_TABLES:
        assert f'"{table_name}"' in source, f"Table {table_name} missing from 0001_v2_initial.py"

    spec = importlib.util.spec_from_file_location("v2_mig_0001", mig_path)
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    assert mod.revision == "0001_v2_initial"
    assert mod.down_revision is None
    assert callable(mod.upgrade)
    assert callable(mod.downgrade)

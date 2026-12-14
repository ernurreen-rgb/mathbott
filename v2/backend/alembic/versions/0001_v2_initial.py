"""Initial QazMath V2 native PostgreSQL 17 schema.

Revision ID: 0001_v2_initial
Revises:
Create Date: 2026-12-14 00:00:00.000000
"""
from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

from qazmath.db.types import CITEXT, LTREE

revision: str = "0001_v2_initial"
down_revision: str | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _enum_types() -> dict[str, postgresql.ENUM]:
    return {
        "admin_role": postgresql.ENUM(
            "super_admin",
            "content_editor",
            "reviewer",
            name="admin_role",
            create_type=False,
        ),
        "ui_locale": postgresql.ENUM("kk", "ru", name="ui_locale", create_type=False),
        "item_scope": postgresql.ENUM("bank", "quiz_custom", name="item_scope", create_type=False),
        "item_status": postgresql.ENUM(
            "draft", "in_review", "published", "archived", name="item_status", create_type=False
        ),
        "item_kind": postgresql.ENUM(
            "math_input",
            "mcq_single",
            "mcq_multi",
            "matching",
            "true_false",
            "context_group",
            name="item_kind",
            create_type=False,
        ),
        "answer_mode": postgresql.ENUM("choices", "written", name="answer_mode", create_type=False),
        "difficulty_level": postgresql.ENUM("A", "B", "C", name="difficulty_level", create_type=False),
        "attempt_context": postgresql.ENUM(
            "lesson", "exam", "quiz_live", "quiz_solo", "review", name="attempt_context", create_type=False
        ),
        "quiz_session_status": postgresql.ENUM(
            "lobby", "in_progress", "finished", name="quiz_session_status", create_type=False
        ),
        "review_status": postgresql.ENUM(
            "pending", "resolved", "weak", "scheduled", name="review_status", create_type=False
        ),
    }


def upgrade() -> None:
    # PostgreSQL 17 native extensions
    op.execute("CREATE EXTENSION IF NOT EXISTS citext")
    op.execute("CREATE EXTENSION IF NOT EXISTS pg_trgm")
    op.execute("CREATE EXTENSION IF NOT EXISTS ltree")

    enums = _enum_types()
    bind = op.get_bind()
    for enum_type in enums.values():
        enum_type.create(bind, checkfirst=True)

    # ------------------------------------------------------------------
    # Identity, RBAC, Telemetry, Push, Audit
    # ------------------------------------------------------------------
    op.create_table(
        "users",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=False), nullable=False),
        sa.Column("email", CITEXT(), nullable=False),
        sa.Column("nickname", sa.Text(), nullable=True),
        sa.Column("admin_role", enums["admin_role"], nullable=True),
        sa.Column("locale", enums["ui_locale"], nullable=True),
        sa.Column("streak", sa.Integer(), server_default="0", nullable=False),
        sa.Column("last_streak_on", sa.Date(), nullable=True),
        sa.Column("total_solved", sa.Integer(), server_default="0", nullable=False),
        sa.Column("last_active_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_seen_path", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_users"),
        sa.UniqueConstraint("email", name="uq_users_email"),
        sa.CheckConstraint("streak >= 0", name="ck_users_streak_non_negative"),
        sa.CheckConstraint("total_solved >= 0", name="ck_users_total_solved_non_negative"),
    )
    op.create_index("ix_users_last_active_at", "users", ["last_active_at"], unique=False)
    op.create_index("ix_users_created_at", "users", ["created_at"], unique=False)
    op.create_index("ix_users_admin_role", "users", ["admin_role"], unique=False)

    op.create_table(
        "user_achievements",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=False), nullable=False),
        sa.Column("user_id", sa.BigInteger(), nullable=False),
        sa.Column("achievement_key", sa.Text(), nullable=False),
        sa.Column("unlocked_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_user_achievements"),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name="fk_user_achievements_user_id_users", ondelete="CASCADE"
        ),
        sa.UniqueConstraint("user_id", "achievement_key", name="uq_user_achievements_user_id_achievement_key"),
    )

    op.create_table(
        "push_subscriptions",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=False), nullable=False),
        sa.Column("user_id", sa.BigInteger(), nullable=False),
        sa.Column("endpoint", sa.Text(), nullable=False),
        sa.Column("p256dh", sa.Text(), nullable=False),
        sa.Column("auth", sa.Text(), nullable=False),
        sa.Column("last_reminded_on", sa.Date(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_push_subscriptions"),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name="fk_push_subscriptions_user_id_users", ondelete="CASCADE"
        ),
        sa.UniqueConstraint("endpoint", name="uq_push_subscriptions_endpoint"),
    )
    op.create_index("ix_push_subscriptions_user_id", "push_subscriptions", ["user_id"], unique=False)

    op.create_table(
        "reminder_prompt_events",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=False), nullable=False),
        sa.Column("user_id", sa.BigInteger(), nullable=False),
        sa.Column("device_state", sa.Text(), nullable=False),
        sa.Column("action", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_reminder_prompt_events"),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name="fk_reminder_prompt_events_user_id_users", ondelete="CASCADE"
        ),
        sa.CheckConstraint(
            "device_state IN ('unsupported', 'install', 'denied', 'off', 'on')",
            name="ck_reminder_prompt_events_device_state_valid",
        ),
        sa.CheckConstraint(
            "action IN ('seen', 'offered', 'enabled', 'snoozed', 'failed')",
            name="ck_reminder_prompt_events_action_valid",
        ),
    )
    op.create_index("ix_reminder_prompt_events_created_at", "reminder_prompt_events", ["created_at"], unique=False)

    op.create_table(
        "user_page_visits",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=False), nullable=False),
        sa.Column("user_id", sa.BigInteger(), nullable=False),
        sa.Column("path", sa.Text(), nullable=False),
        sa.Column("visited_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_user_page_visits"),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name="fk_user_page_visits_user_id_users", ondelete="CASCADE"
        ),
    )
    op.create_index("ix_user_page_visits_user_id_id", "user_page_visits", ["user_id", "id"], unique=False)
    op.create_index("ix_user_page_visits_visited_at", "user_page_visits", ["visited_at"], unique=False)

    op.create_table(
        "admin_audit_logs",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=False), nullable=False),
        sa.Column("domain", sa.Text(), nullable=False),
        sa.Column("action", sa.Text(), nullable=False),
        sa.Column("entity_type", sa.Text(), nullable=False),
        sa.Column("entity_id", sa.BigInteger(), nullable=True),
        sa.Column("actor_user_id", sa.BigInteger(), nullable=True),
        sa.Column("actor_email", CITEXT(), nullable=False),
        sa.Column("summary", sa.Text(), nullable=False),
        sa.Column("changed_fields", postgresql.JSONB(astext_type=sa.Text()), server_default="[]", nullable=False),
        sa.Column("metadata_json", postgresql.JSONB(astext_type=sa.Text()), server_default="{}", nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_admin_audit_logs"),
        sa.ForeignKeyConstraint(
            ["actor_user_id"],
            ["users.id"],
            name="fk_admin_audit_logs_actor_user_id_users",
            ondelete="SET NULL",
        ),
    )
    op.create_index("ix_admin_audit_logs_domain_created", "admin_audit_logs", ["domain", "created_at"], unique=False)
    op.create_index(
        "ix_admin_audit_logs_entity_created",
        "admin_audit_logs",
        ["entity_type", "entity_id", "created_at"],
        unique=False,
    )

    # ------------------------------------------------------------------
    # Canonical Problem Bank
    # ------------------------------------------------------------------
    op.create_table(
        "topics",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=False), nullable=False),
        sa.Column("parent_id", sa.BigInteger(), nullable=True),
        sa.Column("name", sa.Text(), nullable=False),
        sa.Column("name_norm", sa.Text(), nullable=False),
        sa.Column("path", LTREE(), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_topics"),
        sa.ForeignKeyConstraint(
            ["parent_id"], ["topics.id"], name="fk_topics_parent_id_topics", ondelete="RESTRICT"
        ),
        sa.UniqueConstraint("name_norm", name="uq_topics_name_norm"),
        sa.CheckConstraint("parent_id IS NULL OR parent_id <> id", name="ck_topics_no_self_parent"),
    )
    op.create_index("ix_topics_parent_id", "topics", ["parent_id"], unique=False)
    op.create_index("ix_topics_path_gist", "topics", ["path"], unique=False, postgresql_using="gist")

    op.create_table(
        "sources",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=False), nullable=False),
        sa.Column("name", sa.Text(), nullable=False),
        sa.Column("name_norm", sa.Text(), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_sources"),
        sa.UniqueConstraint("name_norm", name="uq_sources_name_norm"),
    )

    op.create_table(
        "items",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=False), nullable=False),
        sa.Column("scope", enums["item_scope"], server_default="bank", nullable=False),
        sa.Column("status", enums["item_status"], server_default="published", nullable=False),
        sa.Column("kind", enums["item_kind"], server_default="math_input", nullable=False),
        sa.Column("answer_mode", enums["answer_mode"], server_default="choices", nullable=False),
        sa.Column("difficulty", enums["difficulty_level"], server_default="B", nullable=False),
        sa.Column("text", sa.Text(), server_default="", nullable=False),
        sa.Column("text_scale", sa.Text(), server_default="md", nullable=False),
        sa.Column("payload", postgresql.JSONB(astext_type=sa.Text()), server_default="{}", nullable=False),
        sa.Column("answer_key", postgresql.JSONB(astext_type=sa.Text()), server_default="{}", nullable=False),
        sa.Column("image_key", sa.Text(), nullable=True),
        sa.Column("solution_image_key", sa.Text(), nullable=True),
        sa.Column("current_version", sa.Integer(), server_default="1", nullable=False),
        sa.Column("is_quant_comp", sa.Boolean(), server_default="false", nullable=False),
        sa.Column("created_by", sa.BigInteger(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
        sa.PrimaryKeyConstraint("id", name="pk_items"),
        sa.ForeignKeyConstraint(
            ["created_by"], ["users.id"], name="fk_items_created_by_users", ondelete="SET NULL"
        ),
        sa.CheckConstraint("text_scale IN ('sm', 'md', 'lg')", name="ck_items_text_scale_valid"),
        sa.CheckConstraint("current_version >= 1", name="ck_items_version_positive"),
    )
    op.create_index(
        "ix_items_active_bank",
        "items",
        ["difficulty", "kind", "id"],
        unique=False,
        postgresql_where=sa.text("deleted_at IS NULL AND scope = 'bank'"),
    )
    op.create_index(
        "ix_items_text_trgm",
        "items",
        ["text"],
        unique=False,
        postgresql_using="gin",
        postgresql_ops={"text": "gin_trgm_ops"},
        postgresql_where=sa.text("deleted_at IS NULL AND scope = 'bank'"),
    )

    op.create_table(
        "item_versions",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=False), nullable=False),
        sa.Column("item_id", sa.BigInteger(), nullable=False),
        sa.Column("version_no", sa.Integer(), nullable=False),
        sa.Column("event_type", sa.Text(), nullable=False),
        sa.Column("source", sa.Text(), nullable=True),
        sa.Column("actor_user_id", sa.BigInteger(), nullable=True),
        sa.Column("reason", sa.Text(), nullable=True),
        sa.Column("rollback_from_version", sa.Integer(), nullable=True),
        sa.Column("changed_fields", postgresql.JSONB(astext_type=sa.Text()), server_default="[]", nullable=False),
        sa.Column("snapshot", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_item_versions"),
        sa.ForeignKeyConstraint(
            ["item_id"], ["items.id"], name="fk_item_versions_item_id_items", ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["actor_user_id"], ["users.id"], name="fk_item_versions_actor_user_id_users", ondelete="SET NULL"
        ),
        sa.UniqueConstraint("item_id", "version_no", name="uq_item_versions_item_id_version_no"),
    )

    op.create_table(
        "item_variants",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=False), nullable=False),
        sa.Column("parent_item_id", sa.BigInteger(), nullable=False),
        sa.Column("legacy_bank_id", sa.BigInteger(), nullable=True),
        sa.Column("status", sa.Text(), server_default="approved", nullable=False),
        sa.Column("origin", sa.Text(), server_default="manual", nullable=False),
        sa.Column("sort_order", sa.Integer(), server_default="0", nullable=False),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column("text_scale", sa.Text(), server_default="md", nullable=False),
        sa.Column("payload", postgresql.JSONB(astext_type=sa.Text()), server_default="{}", nullable=False),
        sa.Column("answer_key", postgresql.JSONB(astext_type=sa.Text()), server_default="{}", nullable=False),
        sa.Column("image_key", sa.Text(), nullable=True),
        sa.Column("solution_image_key", sa.Text(), nullable=True),
        sa.Column("ai_model", sa.Text(), nullable=True),
        sa.Column("ai_check_status", sa.Text(), nullable=True),
        sa.Column("ai_check_answer", sa.Text(), nullable=True),
        sa.Column("ai_checked_version", sa.Integer(), nullable=True),
        sa.Column("ai_checked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_by", sa.BigInteger(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
        sa.PrimaryKeyConstraint("id", name="pk_item_variants"),
        sa.ForeignKeyConstraint(
            ["parent_item_id"],
            ["items.id"],
            name="fk_item_variants_parent_item_id_items",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["created_by"], ["users.id"], name="fk_item_variants_created_by_users", ondelete="SET NULL"
        ),
        sa.UniqueConstraint("legacy_bank_id", name="uq_item_variants_legacy_bank_id"),
        sa.CheckConstraint("status IN ('draft', 'approved')", name="ck_item_variants_variant_status_valid"),
        sa.CheckConstraint("origin IN ('manual', 'ai')", name="ck_item_variants_variant_origin_valid"),
        sa.CheckConstraint(
            "ai_check_status IS NULL OR ai_check_status IN ('match', 'mismatch', 'error')",
            name="ck_item_variants_ai_check_status_valid",
        ),
    )
    op.create_index(
        "ix_item_variants_parent_order",
        "item_variants",
        ["parent_item_id", "status", "sort_order", "id"],
        unique=False,
    )

    op.create_table(
        "item_topics",
        sa.Column("item_id", sa.BigInteger(), nullable=False),
        sa.Column("topic_id", sa.BigInteger(), nullable=False),
        sa.PrimaryKeyConstraint("item_id", "topic_id", name="pk_item_topics"),
        sa.ForeignKeyConstraint(
            ["item_id"], ["items.id"], name="fk_item_topics_item_id_items", ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["topic_id"], ["topics.id"], name="fk_item_topics_topic_id_topics", ondelete="CASCADE"
        ),
    )
    op.create_index("ix_item_topics_topic_item", "item_topics", ["topic_id", "item_id"], unique=False)

    op.create_table(
        "item_sources",
        sa.Column("item_id", sa.BigInteger(), nullable=False),
        sa.Column("source_id", sa.BigInteger(), nullable=False),
        sa.PrimaryKeyConstraint("item_id", "source_id", name="pk_item_sources"),
        sa.ForeignKeyConstraint(
            ["item_id"], ["items.id"], name="fk_item_sources_item_id_items", ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["source_id"], ["sources.id"], name="fk_item_sources_source_id_sources", ondelete="CASCADE"
        ),
    )
    op.create_index("ix_item_sources_source_item", "item_sources", ["source_id", "item_id"], unique=False)

    # ------------------------------------------------------------------
    # Curriculum & Lesson Completions
    # ------------------------------------------------------------------
    op.create_table(
        "modules",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=False), nullable=False),
        sa.Column("name", sa.Text(), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("icon", sa.Text(), nullable=True),
        sa.Column("sort_order", sa.Integer(), server_default="0", nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_modules"),
    )

    op.create_table(
        "sections",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=False), nullable=False),
        sa.Column("module_id", sa.BigInteger(), nullable=False),
        sa.Column("name", sa.Text(), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("guide", sa.Text(), nullable=True),
        sa.Column("sort_order", sa.Integer(), server_default="0", nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_sections"),
        sa.ForeignKeyConstraint(
            ["module_id"], ["modules.id"], name="fk_sections_module_id_modules", ondelete="CASCADE"
        ),
    )
    op.create_index("ix_sections_module_sort", "sections", ["module_id", "sort_order", "id"], unique=False)

    op.create_table(
        "lessons",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=False), nullable=False),
        sa.Column("section_id", sa.BigInteger(), nullable=False),
        sa.Column("lesson_number", sa.Integer(), nullable=True),
        sa.Column("title", sa.Text(), nullable=True),
        sa.Column("sort_order", sa.Integer(), server_default="0", nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_lessons"),
        sa.ForeignKeyConstraint(
            ["section_id"], ["sections.id"], name="fk_lessons_section_id_sections", ondelete="CASCADE"
        ),
    )
    op.create_index("ix_lessons_section_sort", "lessons", ["section_id", "sort_order", "id"], unique=False)

    op.create_table(
        "mini_lessons",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=False), nullable=False),
        sa.Column("lesson_id", sa.BigInteger(), nullable=False),
        sa.Column("mini_index", sa.Integer(), nullable=False),
        sa.Column("title", sa.Text(), nullable=True),
        sa.Column("sort_order", sa.Integer(), server_default="0", nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_mini_lessons"),
        sa.ForeignKeyConstraint(
            ["lesson_id"], ["lessons.id"], name="fk_mini_lessons_lesson_id_lessons", ondelete="CASCADE"
        ),
        sa.UniqueConstraint("lesson_id", "mini_index", name="uq_mini_lessons_lesson_id_mini_index"),
    )

    op.create_table(
        "lesson_items",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=False), nullable=False),
        sa.Column("mini_lesson_id", sa.BigInteger(), nullable=True),
        sa.Column("section_id", sa.BigInteger(), nullable=True),
        sa.Column("item_id", sa.BigInteger(), nullable=True),
        sa.Column("sort_order", sa.Integer(), server_default="0", nullable=False),
        sa.Column("created_by", sa.BigInteger(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
        sa.PrimaryKeyConstraint("id", name="pk_lesson_items"),
        sa.ForeignKeyConstraint(
            ["mini_lesson_id"],
            ["mini_lessons.id"],
            name="fk_lesson_items_mini_lesson_id_mini_lessons",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["section_id"], ["sections.id"], name="fk_lesson_items_section_id_sections", ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["item_id"], ["items.id"], name="fk_lesson_items_item_id_items", ondelete="SET NULL"
        ),
        sa.ForeignKeyConstraint(
            ["created_by"], ["users.id"], name="fk_lesson_items_created_by_users", ondelete="SET NULL"
        ),
        sa.CheckConstraint(
            "(mini_lesson_id IS NOT NULL) OR (section_id IS NOT NULL)",
            name="ck_lesson_items_placement_owner_present",
        ),
    )
    op.create_index(
        "ix_lesson_items_mini_sort", "lesson_items", ["mini_lesson_id", "sort_order", "id"], unique=False
    )
    op.create_index("ix_lesson_items_item_id", "lesson_items", ["item_id"], unique=False)

    op.create_table(
        "user_lesson_progress",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=False), nullable=False),
        sa.Column("user_id", sa.BigInteger(), nullable=False),
        sa.Column("lesson_item_id", sa.BigInteger(), nullable=False),
        sa.Column("status", sa.Text(), server_default="not_started", nullable=False),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_user_lesson_progress"),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name="fk_user_lesson_progress_user_id_users", ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["lesson_item_id"],
            ["lesson_items.id"],
            name="fk_user_lesson_progress_lesson_item_id_lesson_items",
            ondelete="CASCADE",
        ),
        sa.UniqueConstraint("user_id", "lesson_item_id", name="uq_user_lesson_progress_user_id_lesson_item_id"),
        sa.CheckConstraint(
            "status IN ('not_started', 'in_progress', 'completed')",
            name="ck_user_lesson_progress_status_valid",
        ),
    )

    op.create_table(
        "user_item_completions",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=False), nullable=False),
        sa.Column("user_id", sa.BigInteger(), nullable=False),
        sa.Column("completion_key", sa.Text(), nullable=False),
        sa.Column("item_id", sa.BigInteger(), nullable=True),
        sa.Column("source", sa.Text(), nullable=False),
        sa.Column("source_ref_id", sa.BigInteger(), nullable=True),
        sa.Column("completed_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_user_item_completions"),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name="fk_user_item_completions_user_id_users", ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["item_id"], ["items.id"], name="fk_user_item_completions_item_id_items", ondelete="SET NULL"
        ),
        sa.UniqueConstraint("user_id", "completion_key", name="uq_user_item_completions_user_id_completion_key"),
    )
    op.create_index("ix_user_item_completions_item_id", "user_item_completions", ["item_id"], unique=False)

    # ------------------------------------------------------------------
    # Trial Tests / UNT-ENT Exams
    # ------------------------------------------------------------------
    op.create_table(
        "exam_folders",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=False), nullable=False),
        sa.Column("parent_id", sa.BigInteger(), nullable=True),
        sa.Column("name", sa.Text(), nullable=False),
        sa.Column("sort_order", sa.Integer(), server_default="0", nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_exam_folders"),
        sa.ForeignKeyConstraint(
            ["parent_id"], ["exam_folders.id"], name="fk_exam_folders_parent_id_exam_folders", ondelete="RESTRICT"
        ),
        sa.CheckConstraint("char_length(trim(name)) BETWEEN 1 AND 120", name="ck_exam_folders_name_length"),
        sa.CheckConstraint("parent_id IS NULL OR parent_id <> id", name="ck_exam_folders_no_self_parent"),
    )
    op.create_index(
        "uq_exam_folder_root",
        "exam_folders",
        ["name"],
        unique=True,
        postgresql_where=sa.text("parent_id IS NULL"),
    )
    op.create_index(
        "uq_exam_folder_child",
        "exam_folders",
        ["parent_id", "name"],
        unique=True,
        postgresql_where=sa.text("parent_id IS NOT NULL"),
    )

    op.create_table(
        "exam_templates",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=False), nullable=False),
        sa.Column("folder_id", sa.BigInteger(), nullable=True),
        sa.Column("title", sa.Text(), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("sort_order", sa.Integer(), server_default="0", nullable=False),
        sa.Column("expected_items_count", sa.Integer(), server_default="40", nullable=False),
        sa.Column("is_hidden", sa.Boolean(), server_default="false", nullable=False),
        sa.Column("created_by", sa.BigInteger(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_exam_templates"),
        sa.ForeignKeyConstraint(
            ["folder_id"], ["exam_folders.id"], name="fk_exam_templates_folder_id_exam_folders", ondelete="RESTRICT"
        ),
        sa.ForeignKeyConstraint(
            ["created_by"], ["users.id"], name="fk_exam_templates_created_by_users", ondelete="SET NULL"
        ),
        sa.CheckConstraint("expected_items_count >= 1", name="ck_exam_templates_expected_items_positive"),
    )
    op.create_index(
        "ix_exam_templates_folder_sort", "exam_templates", ["folder_id", "sort_order", "id"], unique=False
    )

    op.create_table(
        "exam_slots",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=False), nullable=False),
        sa.Column("exam_template_id", sa.BigInteger(), nullable=False),
        sa.Column("item_id", sa.BigInteger(), nullable=True),
        sa.Column("sort_order", sa.Integer(), server_default="0", nullable=False),
        sa.Column("created_by", sa.BigInteger(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
        sa.PrimaryKeyConstraint("id", name="pk_exam_slots"),
        sa.ForeignKeyConstraint(
            ["exam_template_id"],
            ["exam_templates.id"],
            name="fk_exam_slots_exam_template_id_exam_templates",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["item_id"], ["items.id"], name="fk_exam_slots_item_id_items", ondelete="SET NULL"
        ),
        sa.ForeignKeyConstraint(
            ["created_by"], ["users.id"], name="fk_exam_slots_created_by_users", ondelete="SET NULL"
        ),
    )
    op.create_index(
        "ix_exam_slots_template_sort", "exam_slots", ["exam_template_id", "sort_order", "id"], unique=False
    )
    op.create_index("ix_exam_slots_item_id", "exam_slots", ["item_id"], unique=False)

    op.create_table(
        "exam_drafts",
        sa.Column("user_id", sa.BigInteger(), nullable=False),
        sa.Column("exam_template_id", sa.BigInteger(), nullable=False),
        sa.Column("answers", postgresql.JSONB(astext_type=sa.Text()), server_default="{}", nullable=False),
        sa.Column("current_index", sa.Integer(), server_default="0", nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.PrimaryKeyConstraint("user_id", "exam_template_id", name="pk_exam_drafts"),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name="fk_exam_drafts_user_id_users", ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["exam_template_id"],
            ["exam_templates.id"],
            name="fk_exam_drafts_exam_template_id_exam_templates",
            ondelete="CASCADE",
        ),
    )
    op.create_index("ix_exam_drafts_updated_at", "exam_drafts", ["updated_at"], unique=False)

    op.create_table(
        "exam_attempts",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=False), nullable=False),
        sa.Column("user_id", sa.BigInteger(), nullable=False),
        sa.Column("exam_template_id", sa.BigInteger(), nullable=False),
        sa.Column("score", sa.Numeric(precision=6, scale=2), nullable=False),
        sa.Column("max_score", sa.Numeric(precision=6, scale=2), nullable=False),
        sa.Column("percentage", sa.Numeric(precision=5, scale=2), nullable=False),
        sa.Column("review_snapshot", postgresql.JSONB(astext_type=sa.Text()), server_default="{}", nullable=False),
        sa.Column("attempt_id", sa.Text(), nullable=True),
        sa.Column("completed_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_exam_attempts"),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name="fk_exam_attempts_user_id_users", ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["exam_template_id"],
            ["exam_templates.id"],
            name="fk_exam_attempts_exam_template_id_exam_templates",
            ondelete="CASCADE",
        ),
    )
    op.create_index(
        "ix_exam_attempts_user_template_completed",
        "exam_attempts",
        ["user_id", "exam_template_id", "completed_at"],
        unique=False,
    )
    op.create_index(
        "uq_exam_attempts_user_attempt_id",
        "exam_attempts",
        ["user_id", "attempt_id"],
        unique=True,
        postgresql_where=sa.text("attempt_id IS NOT NULL"),
    )

    # ------------------------------------------------------------------
    # Live Classroom Quizzes
    # ------------------------------------------------------------------
    op.create_table(
        "quizzes",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=False), nullable=False),
        sa.Column("title", sa.Text(), nullable=False),
        sa.Column("description", sa.Text(), server_default="", nullable=False),
        sa.Column("cover_image_key", sa.Text(), nullable=True),
        sa.Column("grade", sa.SmallInteger(), nullable=True),
        sa.Column("topic_label", sa.Text(), server_default="", nullable=False),
        sa.Column("created_by", sa.BigInteger(), nullable=False),
        sa.Column("is_public", sa.Boolean(), server_default="true", nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_quizzes"),
        sa.ForeignKeyConstraint(
            ["created_by"], ["users.id"], name="fk_quizzes_created_by_users", ondelete="CASCADE"
        ),
        sa.CheckConstraint("grade IS NULL OR grade BETWEEN 1 AND 11", name="ck_quizzes_grade_range"),
    )
    op.create_index("ix_quizzes_public_created", "quizzes", ["is_public", "created_at"], unique=False)

    op.create_table(
        "quiz_items",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=False), nullable=False),
        sa.Column("quiz_id", sa.BigInteger(), nullable=False),
        sa.Column("item_id", sa.BigInteger(), nullable=False),
        sa.Column("time_limit_seconds", sa.Integer(), server_default="30", nullable=False),
        sa.Column("points", sa.Integer(), server_default="1000", nullable=False),
        sa.Column("sort_order", sa.Integer(), server_default="0", nullable=False),
        sa.Column("explanation", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_quiz_items"),
        sa.ForeignKeyConstraint(
            ["quiz_id"], ["quizzes.id"], name="fk_quiz_items_quiz_id_quizzes", ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["item_id"], ["items.id"], name="fk_quiz_items_item_id_items", ondelete="RESTRICT"
        ),
    )
    op.create_index("ix_quiz_items_quiz_sort", "quiz_items", ["quiz_id", "sort_order", "id"], unique=False)

    op.create_table(
        "quiz_sessions",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=False), nullable=False),
        sa.Column("quiz_id", sa.BigInteger(), nullable=False),
        sa.Column("host_id", sa.BigInteger(), nullable=False),
        sa.Column("mode", sa.Text(), server_default="self_paced", nullable=False),
        sa.Column("pin_code", sa.Text(), nullable=True),
        sa.Column("status", enums["quiz_session_status"], server_default="lobby", nullable=False),
        sa.Column("settings", postgresql.JSONB(astext_type=sa.Text()), server_default="{}", nullable=False),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_quiz_sessions"),
        sa.ForeignKeyConstraint(
            ["quiz_id"], ["quizzes.id"], name="fk_quiz_sessions_quiz_id_quizzes", ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["host_id"], ["users.id"], name="fk_quiz_sessions_host_id_users", ondelete="CASCADE"
        ),
        sa.CheckConstraint("mode IN ('teacher_paced', 'self_paced', 'solo')", name="ck_quiz_sessions_mode_valid"),
        sa.CheckConstraint(
            "(mode = 'solo' AND pin_code IS NULL) OR (mode <> 'solo')",
            name="ck_quiz_sessions_solo_has_no_pin",
        ),
    )
    op.create_index(
        "uq_quiz_sessions_active_pin",
        "quiz_sessions",
        ["pin_code"],
        unique=True,
        postgresql_where=sa.text("pin_code IS NOT NULL AND status IN ('lobby', 'in_progress')"),
    )
    op.create_index("ix_quiz_sessions_quiz_created", "quiz_sessions", ["quiz_id", "created_at"], unique=False)
    op.create_index("ix_quiz_sessions_host_created", "quiz_sessions", ["host_id", "created_at"], unique=False)

    op.create_table(
        "quiz_session_items",
        sa.Column("session_id", sa.BigInteger(), nullable=False),
        sa.Column("quiz_item_id", sa.BigInteger(), nullable=False),
        sa.Column("item_id", sa.BigInteger(), nullable=True),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("snapshot", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.PrimaryKeyConstraint("session_id", "quiz_item_id", name="pk_quiz_session_items"),
        sa.ForeignKeyConstraint(
            ["session_id"],
            ["quiz_sessions.id"],
            name="fk_quiz_session_items_session_id_quiz_sessions",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["item_id"], ["items.id"], name="fk_quiz_session_items_item_id_items", ondelete="SET NULL"
        ),
        sa.UniqueConstraint("session_id", "position", name="uq_quiz_session_items_session_id_position"),
    )

    op.create_table(
        "quiz_participants",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=False), nullable=False),
        sa.Column("session_id", sa.BigInteger(), nullable=False),
        sa.Column("user_id", sa.BigInteger(), nullable=True),
        sa.Column("nickname", sa.Text(), nullable=False),
        sa.Column("avatar_color", sa.Text(), server_default="#2563eb", nullable=False),
        sa.Column("score", sa.Integer(), server_default="0", nullable=False),
        sa.Column("streak", sa.Integer(), server_default="0", nullable=False),
        sa.Column("correct_count", sa.Integer(), server_default="0", nullable=False),
        sa.Column("total_answered", sa.Integer(), server_default="0", nullable=False),
        sa.Column("is_finished", sa.Boolean(), server_default="false", nullable=False),
        sa.Column("token_hash", sa.Text(), nullable=True),
        sa.Column("current_question_index", sa.Integer(), server_default="0", nullable=False),
        sa.Column("question_started_at", sa.Float(), nullable=True),
        sa.Column("question_order", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column("joined_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("last_active_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_quiz_participants"),
        sa.ForeignKeyConstraint(
            ["session_id"],
            ["quiz_sessions.id"],
            name="fk_quiz_participants_session_id_quiz_sessions",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name="fk_quiz_participants_user_id_users", ondelete="SET NULL"
        ),
        sa.UniqueConstraint("session_id", "nickname", name="uq_quiz_participants_session_id_nickname"),
    )
    op.create_index("ix_quiz_participants_user_id", "quiz_participants", ["user_id"], unique=False)

    # ------------------------------------------------------------------
    # Unified Learning Ledger, Mastery Map, FSRS Review Queue & Reports
    # ------------------------------------------------------------------
    op.create_table(
        "attempts",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=False), nullable=False),
        sa.Column("user_id", sa.BigInteger(), nullable=True),
        sa.Column("item_id", sa.BigInteger(), nullable=True),
        sa.Column("variant_id", sa.BigInteger(), nullable=True),
        sa.Column("context_type", enums["attempt_context"], nullable=False),
        sa.Column("context_id", sa.BigInteger(), nullable=False),
        sa.Column("participant_id", sa.BigInteger(), nullable=True),
        sa.Column("submitted_answer", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("is_correct", sa.Boolean(), nullable=False),
        sa.Column("score", sa.Numeric(precision=6, scale=2), nullable=False),
        sa.Column("max_score", sa.Numeric(precision=6, scale=2), nullable=False),
        sa.Column("duration_ms", sa.Integer(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_attempts"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], name="fk_attempts_user_id_users", ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["item_id"], ["items.id"], name="fk_attempts_item_id_items", ondelete="SET NULL"),
        sa.ForeignKeyConstraint(
            ["variant_id"], ["item_variants.id"], name="fk_attempts_variant_id_item_variants", ondelete="SET NULL"
        ),
        sa.ForeignKeyConstraint(
            ["participant_id"],
            ["quiz_participants.id"],
            name="fk_attempts_participant_id_quiz_participants",
            ondelete="CASCADE",
        ),
    )
    op.create_index(
        "ix_attempts_user_item_created",
        "attempts",
        ["user_id", "item_id", "created_at"],
        unique=False,
        postgresql_where=sa.text("user_id IS NOT NULL"),
    )
    op.create_index("ix_attempts_context", "attempts", ["context_type", "context_id"], unique=False)
    op.create_index("ix_attempts_created_at", "attempts", ["created_at"], unique=False)
    op.create_index("ix_attempts_item_created", "attempts", ["item_id", "created_at"], unique=False)

    op.create_table(
        "user_topic_mastery",
        sa.Column("user_id", sa.BigInteger(), nullable=False),
        sa.Column("topic_id", sa.BigInteger(), nullable=False),
        sa.Column("attempts_total", sa.Integer(), server_default="0", nullable=False),
        sa.Column("first_try_total", sa.Integer(), server_default="0", nullable=False),
        sa.Column("first_try_correct", sa.Integer(), server_default="0", nullable=False),
        sa.Column("mastery_score", sa.SmallInteger(), server_default="0", nullable=False),
        sa.Column("weak_items_count", sa.Integer(), server_default="0", nullable=False),
        sa.Column("last_practiced_at", sa.DateTime(timezone=True), nullable=True),
        sa.PrimaryKeyConstraint("user_id", "topic_id", name="pk_user_topic_mastery"),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name="fk_user_topic_mastery_user_id_users", ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["topic_id"], ["topics.id"], name="fk_user_topic_mastery_topic_id_topics", ondelete="CASCADE"
        ),
        sa.CheckConstraint("mastery_score BETWEEN 0 AND 100", name="ck_user_topic_mastery_mastery_range"),
    )
    op.create_index("ix_user_topic_mastery_weak", "user_topic_mastery", ["user_id", "mastery_score"], unique=False)

    op.create_table(
        "review_queue",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=False), nullable=False),
        sa.Column("user_id", sa.BigInteger(), nullable=False),
        sa.Column("item_id", sa.BigInteger(), nullable=False),
        sa.Column("source_context", enums["attempt_context"], nullable=False),
        sa.Column("source_ref_id", sa.BigInteger(), nullable=False),
        sa.Column("status", enums["review_status"], server_default="pending", nullable=False),
        sa.Column("tried_variant_ids", postgresql.ARRAY(sa.BigInteger()), server_default="{}", nullable=False),
        sa.Column("stability_days", sa.Float(), server_default="1.0", nullable=False),
        sa.Column("repetitions", sa.Integer(), server_default="0", nullable=False),
        sa.Column("next_review_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_review_queue"),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name="fk_review_queue_user_id_users", ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["item_id"], ["items.id"], name="fk_review_queue_item_id_items", ondelete="CASCADE"
        ),
        sa.UniqueConstraint(
            "user_id",
            "item_id",
            "source_context",
            "source_ref_id",
            name="uq_review_queue_user_id_item_id_source_context_source_ref_id",
        ),
    )
    op.create_index(
        "ix_review_queue_due",
        "review_queue",
        ["user_id", "next_review_at"],
        unique=False,
        postgresql_where=sa.text("status IN ('pending', 'weak', 'scheduled')"),
    )

    op.create_table(
        "item_reports",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=False), nullable=False),
        sa.Column("surface", sa.Text(), nullable=False),
        sa.Column("user_id", sa.BigInteger(), nullable=False),
        sa.Column("item_id", sa.BigInteger(), nullable=True),
        sa.Column("context_ref_id", sa.BigInteger(), nullable=True),
        sa.Column("message", sa.Text(), nullable=False),
        sa.Column("status", sa.Text(), server_default="pending", nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("resolved_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("resolved_by", sa.BigInteger(), nullable=True),
        sa.PrimaryKeyConstraint("id", name="pk_item_reports"),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name="fk_item_reports_user_id_users", ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["item_id"], ["items.id"], name="fk_item_reports_item_id_items", ondelete="SET NULL"
        ),
        sa.ForeignKeyConstraint(
            ["resolved_by"], ["users.id"], name="fk_item_reports_resolved_by_users", ondelete="SET NULL"
        ),
        sa.CheckConstraint("surface IN ('lesson', 'exam', 'quiz', 'bank')", name="ck_item_reports_surface_valid"),
        sa.CheckConstraint("status IN ('pending', 'resolved', 'dismissed')", name="ck_item_reports_status_valid"),
    )
    op.create_index("ix_item_reports_status_created", "item_reports", ["status", "created_at"], unique=False)
    op.create_index("ix_item_reports_user_created", "item_reports", ["user_id", "created_at"], unique=False)

    # ------------------------------------------------------------------
    # Task Builder / Constructor
    # ------------------------------------------------------------------
    op.create_table(
        "collections",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=False), nullable=False),
        sa.Column("user_id", sa.BigInteger(), nullable=False),
        sa.Column("title", sa.Text(), nullable=False),
        sa.Column("header_text", sa.Text(), server_default="", nullable=False),
        sa.Column("pptx_font", sa.Text(), server_default="JUZ40 FONTS", nullable=False),
        sa.Column("title_image_key", sa.Text(), nullable=True),
        sa.Column("background_image_key", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
        sa.PrimaryKeyConstraint("id", name="pk_collections"),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name="fk_collections_user_id_users", ondelete="CASCADE"
        ),
        sa.CheckConstraint("char_length(title) BETWEEN 1 AND 120", name="ck_collections_title_length"),
        sa.CheckConstraint("char_length(header_text) <= 120", name="ck_collections_header_length"),
        sa.CheckConstraint("char_length(pptx_font) BETWEEN 1 AND 64", name="ck_collections_pptx_font_length"),
    )
    op.create_index(
        "ix_collections_live_user",
        "collections",
        ["user_id", "updated_at", "id"],
        unique=False,
        postgresql_where=sa.text("deleted_at IS NULL"),
    )

    op.create_table(
        "collection_items",
        sa.Column("collection_id", sa.BigInteger(), nullable=False),
        sa.Column("item_id", sa.BigInteger(), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.PrimaryKeyConstraint("collection_id", "item_id", name="pk_collection_items"),
        sa.ForeignKeyConstraint(
            ["collection_id"],
            ["collections.id"],
            name="fk_collection_items_collection_id_collections",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["item_id"], ["items.id"], name="fk_collection_items_item_id_items", ondelete="CASCADE"
        ),
        sa.UniqueConstraint("collection_id", "position", name="uq_collection_items_collection_id_position"),
        sa.CheckConstraint("position >= 0", name="ck_collection_items_position_non_negative"),
    )
    op.create_index("ix_collection_items_item_id", "collection_items", ["item_id"], unique=False)

    op.create_table(
        "collection_downloads",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=False), nullable=False),
        sa.Column("collection_id", sa.BigInteger(), nullable=True),
        sa.Column("collection_title", sa.Text(), server_default="", nullable=False),
        sa.Column("user_id", sa.BigInteger(), nullable=False),
        sa.Column("format", sa.Text(), nullable=False),
        sa.Column("include_answers", sa.Boolean(), server_default="true", nullable=False),
        sa.Column("item_count", sa.Integer(), server_default="0", nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_collection_downloads"),
        sa.ForeignKeyConstraint(
            ["collection_id"],
            ["collections.id"],
            name="fk_collection_downloads_collection_id_collections",
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name="fk_collection_downloads_user_id_users", ondelete="CASCADE"
        ),
        sa.CheckConstraint("format IN ('pdf', 'pptx')", name="ck_collection_downloads_format_valid"),
        sa.CheckConstraint("item_count >= 0", name="ck_collection_downloads_item_count_non_negative"),
    )
    op.create_index(
        "ix_collection_downloads_created", "collection_downloads", ["created_at", "id"], unique=False
    )
    op.create_index("ix_collection_downloads_user", "collection_downloads", ["user_id", "created_at"], unique=False)

    # ------------------------------------------------------------------
    # Platform Announcements
    # ------------------------------------------------------------------
    op.create_table(
        "announcements",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=False), nullable=False),
        sa.Column("title", sa.Text(), nullable=False),
        sa.Column("body", sa.Text(), nullable=False),
        sa.Column("link_path", sa.Text(), nullable=True),
        sa.Column("client_request_id", sa.Text(), nullable=False),
        sa.Column("created_by", sa.BigInteger(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("ended_by", sa.BigInteger(), nullable=True),
        sa.Column("ended_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("push_status", sa.Text(), server_default="none", nullable=False),
        sa.Column("push_cursor", sa.BigInteger(), server_default="0", nullable=False),
        sa.Column("push_sent", sa.Integer(), server_default="0", nullable=False),
        sa.Column("push_failed", sa.Integer(), server_default="0", nullable=False),
        sa.Column("push_removed", sa.Integer(), server_default="0", nullable=False),
        sa.Column("push_started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("push_updated_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("push_finished_at", sa.DateTime(timezone=True), nullable=True),
        sa.PrimaryKeyConstraint("id", name="pk_announcements"),
        sa.ForeignKeyConstraint(
            ["created_by"], ["users.id"], name="fk_announcements_created_by_users", ondelete="SET NULL"
        ),
        sa.ForeignKeyConstraint(
            ["ended_by"], ["users.id"], name="fk_announcements_ended_by_users", ondelete="SET NULL"
        ),
        sa.UniqueConstraint("client_request_id", name="uq_announcements_client_request_id"),
        sa.CheckConstraint("char_length(title) BETWEEN 1 AND 80", name="ck_announcements_title_length"),
        sa.CheckConstraint("char_length(body) BETWEEN 1 AND 300", name="ck_announcements_body_length"),
        sa.CheckConstraint(
            "link_path IS NULL OR (char_length(link_path) BETWEEN 1 AND 200 AND left(link_path, 1) = '/')",
            name="ck_announcements_link_path_valid",
        ),
        sa.CheckConstraint(
            "push_status IN ('none', 'disabled', 'sending', 'partial', 'done')",
            name="ck_announcements_push_status",
        ),
    )
    op.create_index(
        "ix_announcements_active",
        "announcements",
        ["id"],
        unique=False,
        postgresql_where=sa.text("ended_at IS NULL"),
    )

    op.create_table(
        "announcement_dismissals",
        sa.Column("announcement_id", sa.BigInteger(), nullable=False),
        sa.Column("user_id", sa.BigInteger(), nullable=False),
        sa.Column("dismissed_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.PrimaryKeyConstraint("announcement_id", "user_id", name="pk_announcement_dismissals"),
        sa.ForeignKeyConstraint(
            ["announcement_id"],
            ["announcements.id"],
            name="fk_announcement_dismissals_announcement_id_announcements",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name="fk_announcement_dismissals_user_id_users", ondelete="CASCADE"
        ),
    )
    op.create_index("ix_announcement_dismissals_user", "announcement_dismissals", ["user_id"], unique=False)


def downgrade() -> None:
    tables_reverse = [
        "announcement_dismissals",
        "announcements",
        "collection_downloads",
        "collection_items",
        "collections",
        "item_reports",
        "review_queue",
        "user_topic_mastery",
        "attempts",
        "quiz_participants",
        "quiz_session_items",
        "quiz_sessions",
        "quiz_items",
        "quizzes",
        "exam_attempts",
        "exam_drafts",
        "exam_slots",
        "exam_templates",
        "exam_folders",
        "user_item_completions",
        "user_lesson_progress",
        "lesson_items",
        "mini_lessons",
        "lessons",
        "sections",
        "modules",
        "item_sources",
        "item_topics",
        "item_variants",
        "item_versions",
        "items",
        "sources",
        "topics",
        "admin_audit_logs",
        "user_page_visits",
        "reminder_prompt_events",
        "push_subscriptions",
        "user_achievements",
        "users",
    ]
    for table_name in tables_reverse:
        op.drop_table(table_name)

    bind = op.get_bind()
    for enum_type in reversed(list(_enum_types().values())):
        enum_type.drop(bind, checkfirst=True)

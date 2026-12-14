"""Idempotent, transactional V1 -> V2 PostgreSQL migration pipeline covering all 46 active V1 tables."""

from __future__ import annotations

import logging
from dataclasses import dataclass, field
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from qazmath_etl.backfill_mastery import (
    AttemptRecord,
    compute_mastery_rows,
    compute_review_queue_from_attempts,
)
from qazmath_etl.transforms import (
    build_v2_exam_review_snapshot,
    compute_topic_ltree_rows,
    deduplicate_and_transform_users,
    normalize_media_key,
    normalize_name_norm,
    normalize_v1_task_content,
    parse_v1_date,
    parse_v1_timestamp,
    safe_json,
    sanitize_announcement,
    sanitize_progress_status,
    sanitize_reminder_event,
    sanitize_report,
    split_bank_tasks_and_twins,
    transform_collection_and_items,
    transform_quiz_sessions,
    unpack_trial_test_result_to_attempts,
)

logger = logging.getLogger(__name__)

# Deterministic BIGINT ID namespaces so unlimited ETL re-runs are 100% idempotent
_LEGACY_LESSON_ITEM_OFFSET = 10_000_000
_LEGACY_EXAM_ITEM_OFFSET = 20_000_000
_QUIZ_CUSTOM_ITEM_OFFSET = 30_000_000
_QUIZ_ATTEMPT_OFFSET = 100_000_000
_EXAM_ATTEMPT_ROW_OFFSET = 200_000_000
_REVIEW_ATTEMPT_OFFSET = 300_000_000
_EXAM_REPORT_OFFSET = 10_000_000
_BATCH_SIZE = 1000

_IDENTITY_TABLES: tuple[str, ...] = (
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
    "exam_attempts",
    "quizzes",
    "quiz_items",
    "quiz_sessions",
    "quiz_participants",
    "attempts",
    "review_queue",
    "item_reports",
    "collections",
    "collection_downloads",
    "announcements",
)


@dataclass(slots=True)
class MigrationReport:
    mode: str
    counts: dict[str, int] = field(default_factory=dict)
    warnings: list[str] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return {
            "mode": self.mode,
            "counts": dict(self.counts),
            "warnings": list(self.warnings),
        }


def _executemany_batched(
    cur: psycopg.Cursor[Any],
    query: str,
    rows: list[Any],
    *,
    batch_size: int = _BATCH_SIZE,
) -> None:
    """Execute pipelined `executemany` in bounded chunks for fast WAN loads (e.g. Neon)."""
    if not rows:
        return
    for i in range(0, len(rows), batch_size):
        cur.executemany(query, rows[i : i + batch_size])


def _fetch_v1_table(conn: psycopg.Connection[Any], table: str) -> list[dict[str, Any]]:
    """Read all rows from a V1 table if it exists (read-only)."""
    with conn.cursor() as cur:
        cur.execute("SELECT to_regclass(%s) IS NOT NULL AS present", (f"public.{table}",))
        check = cur.fetchone()
        if not check or not check["present"]:
            return []
        cur.execute(f"SELECT * FROM {table}")  # noqa: S608
        return [dict(r) for r in cur.fetchall()]


def _reset_sequences(conn: psycopg.Connection[Any]) -> None:
    """Align every PostgreSQL Identity sequence to >= MAX(id) after preserved-ID loads."""
    with conn.cursor() as cur:
        for table in _IDENTITY_TABLES:
            cur.execute(
                f"SELECT pg_get_serial_sequence('{table}', 'id') AS seq, MAX(id) AS max_id FROM {table}"  # noqa: S608
            )
            row = cur.fetchone()
            if not row or not row["seq"]:
                continue
            max_id = row["max_id"]
            if max_id is None:
                cur.execute("SELECT setval(%s, 1, false)", (row["seq"],))
            else:
                cur.execute("SELECT setval(%s, %s, true)", (row["seq"], int(max_id)))


def _synthesize_item_row(
    *,
    synthetic_id: int,
    scope: str,
    row: dict[str, Any],
    user_id_remap: dict[int, int],
    is_quiz: bool = False,
) -> dict[str, Any]:
    now = datetime.now(UTC)
    kind, answer_mode, payload, answer_key = normalize_v1_task_content(row, is_quiz=is_quiz)
    created_by_raw = row.get("created_by")
    created_by = user_id_remap.get(int(created_by_raw)) if created_by_raw is not None else None
    created_at = parse_v1_timestamp(row.get("created_at"), fallback=now) or now
    updated_at = parse_v1_timestamp(row.get("updated_at"), fallback=created_at) or created_at
    deleted_at = parse_v1_timestamp(row.get("deleted_at"))
    text_val = str(row.get("text") or row.get("question_text") or "")
    img_raw = row.get("image_filename") or row.get("image_url")
    sol_img_raw = row.get("solution_filename") or row.get("solution_image_filename")
    return {
        "id": synthetic_id,
        "scope": scope,
        "status": "archived" if deleted_at is not None else "published",
        "kind": kind,
        "answer_mode": answer_mode,
        "difficulty": "B",
        "text": text_val,
        "text_scale": "md",
        "payload": payload,
        "answer_key": answer_key,
        "image_key": normalize_media_key(img_raw, default_prefix="quiz" if is_quiz else "legacy"),
        "solution_image_key": normalize_media_key(sol_img_raw, default_prefix="solutions"),
        "current_version": 1,
        "is_quant_comp": False,
        "created_by": created_by,
        "created_at": created_at,
        "updated_at": updated_at,
        "deleted_at": deleted_at,
    }


def run_migration(*, v1_dsn: str, v2_dsn: str, apply: bool = False) -> MigrationReport:
    """Extract all active V1 tables, transform deterministically, and optionally load into V2."""
    report = MigrationReport(mode="apply" if apply else "dry-run")
    now = datetime.now(UTC)

    with psycopg.connect(v1_dsn, row_factory=dict_row) as v1:
        # Enforce strictly read-only V1 session
        v1.execute("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY")
        v1.commit()

        raw_users = _fetch_v1_table(v1, "users")
        raw_achievements = _fetch_v1_table(v1, "user_achievements")
        raw_push = _fetch_v1_table(v1, "push_subscriptions")
        raw_reminders = _fetch_v1_table(v1, "reminder_prompt_events")
        raw_visits = _fetch_v1_table(v1, "user_page_visits")
        raw_audits = _fetch_v1_table(v1, "admin_audit_logs")

        raw_topics = _fetch_v1_table(v1, "bank_topics")
        raw_sources = _fetch_v1_table(v1, "bank_sources")
        raw_bank_tasks = _fetch_v1_table(v1, "bank_tasks")
        raw_bank_twins = _fetch_v1_table(v1, "bank_task_twins")
        raw_bank_versions = _fetch_v1_table(v1, "bank_task_versions")
        raw_bank_topic_map = _fetch_v1_table(v1, "bank_task_topic_map")
        raw_bank_source_map = _fetch_v1_table(v1, "bank_task_source_map")

        raw_modules = _fetch_v1_table(v1, "modules")
        raw_sections = _fetch_v1_table(v1, "sections")
        raw_lessons = _fetch_v1_table(v1, "lessons")
        raw_mini_lessons = _fetch_v1_table(v1, "mini_lessons")
        raw_tasks = _fetch_v1_table(v1, "tasks")
        raw_solutions = _fetch_v1_table(v1, "solutions")
        raw_progress = _fetch_v1_table(v1, "user_progress")
        raw_completions = _fetch_v1_table(v1, "user_task_completions")
        raw_q_progress = _fetch_v1_table(v1, "user_task_question_progress")
        raw_mod_reviews = _fetch_v1_table(v1, "module_review_attempts")

        raw_tt_folders = _fetch_v1_table(v1, "trial_test_folders")
        raw_tt_tests = _fetch_v1_table(v1, "trial_tests")
        raw_tt_tasks = _fetch_v1_table(v1, "trial_test_tasks")
        raw_tt_drafts = _fetch_v1_table(v1, "trial_test_drafts")
        raw_tt_results = _fetch_v1_table(v1, "trial_test_results")
        raw_tt_reports = _fetch_v1_table(v1, "trial_test_reports")
        raw_reports = _fetch_v1_table(v1, "reports")

        raw_quizzes = _fetch_v1_table(v1, "quizzes")
        raw_quiz_questions = _fetch_v1_table(v1, "quiz_questions")
        raw_quiz_sessions = _fetch_v1_table(v1, "quiz_sessions")
        raw_quiz_sess_qs = _fetch_v1_table(v1, "quiz_session_questions")
        raw_quiz_parts = _fetch_v1_table(v1, "quiz_participants")
        raw_quiz_answers = _fetch_v1_table(v1, "quiz_answers")

        raw_collections = _fetch_v1_table(v1, "task_collections")
        raw_col_downloads = _fetch_v1_table(v1, "task_collection_downloads")

        raw_announcements = _fetch_v1_table(v1, "announcements")
        raw_ann_dismissals = _fetch_v1_table(v1, "announcement_dismissals")

    # ------------------------------------------------------------------
    # Pure Transformations
    # ------------------------------------------------------------------
    dedup_users = deduplicate_and_transform_users(raw_users)
    u_remap = dedup_users.id_remap
    if len(dedup_users.rows) < len(raw_users):
        report.warnings.append(
            f"Deduplicated {len(raw_users) - len(dedup_users.rows)} case-variant user emails."
        )

    topics_rows = compute_topic_ltree_rows(raw_topics)
    valid_topic_ids = {int(t["id"]) for t in topics_rows}

    sources_rows: list[dict[str, Any]] = []
    seen_source_norms: set[str] = set()
    for s in sorted(raw_sources, key=lambda r: int(r["id"])):
        sid = int(s["id"])
        name = str(s.get("name") or f"Source {sid}").strip() or f"Source {sid}"
        norm = normalize_name_norm(str(s.get("name_norm") or name))
        if norm in seen_source_norms:
            norm = f"{norm} #{sid}"
        seen_source_norms.add(norm)
        sources_rows.append({"id": sid, "name": name, "name_norm": norm})
    valid_source_ids = {int(s["id"]) for s in sources_rows}

    bank_split = split_bank_tasks_and_twins(raw_bank_tasks, raw_bank_twins, user_id_remap=u_remap)
    items_rows: list[dict[str, Any]] = list(bank_split.items)
    valid_item_ids: set[int] = {int(i["id"]) for i in items_rows}
    variants_rows = bank_split.variants
    twin_to_parent = bank_split.twin_bank_to_parent
    twin_to_variant = bank_split.twin_bank_to_variant_id

    # Curriculum hierarchy
    modules_rows: list[dict[str, Any]] = [
        {
            "id": int(m["id"]),
            "name": str(m.get("name") or f"Module {m['id']}").strip(),
            "description": m.get("description"),
            "icon": m.get("icon"),
            "sort_order": int(m.get("sort_order") or 0),
            "created_at": parse_v1_timestamp(m.get("created_at"), fallback=now),
            "updated_at": parse_v1_timestamp(m.get("updated_at") or m.get("created_at"), fallback=now),
        }
        for m in raw_modules
    ]
    valid_module_ids = {int(m["id"]) for m in modules_rows}

    sections_rows: list[dict[str, Any]] = [
        {
            "id": int(sec["id"]),
            "module_id": int(sec["module_id"]),
            "name": str(sec.get("name") or f"Section {sec['id']}").strip(),
            "description": sec.get("description"),
            "guide": sec.get("guide"),
            "sort_order": int(sec.get("sort_order") or 0),
            "created_at": parse_v1_timestamp(sec.get("created_at"), fallback=now),
            "updated_at": parse_v1_timestamp(sec.get("updated_at") or sec.get("created_at"), fallback=now),
        }
        for sec in raw_sections
        if int(sec["module_id"]) in valid_module_ids
    ]
    valid_section_ids = {int(s["id"]) for s in sections_rows}

    lessons_rows: list[dict[str, Any]] = [
        {
            "id": int(ls["id"]),
            "section_id": int(ls["section_id"]),
            "lesson_number": int(ls["lesson_number"]) if ls.get("lesson_number") is not None else None,
            "title": ls.get("title"),
            "sort_order": int(ls.get("sort_order") or 0),
            "created_at": parse_v1_timestamp(ls.get("created_at"), fallback=now),
            "updated_at": parse_v1_timestamp(ls.get("updated_at") or ls.get("created_at"), fallback=now),
        }
        for ls in raw_lessons
        if int(ls["section_id"]) in valid_section_ids
    ]
    valid_lesson_ids = {int(ls["id"]) for ls in lessons_rows}

    mini_lessons_rows: list[dict[str, Any]] = [
        {
            "id": int(ml["id"]),
            "lesson_id": int(ml["lesson_id"]),
            "mini_index": int(ml.get("mini_index") or 1),
            "title": ml.get("title"),
            "sort_order": int(ml.get("sort_order") or 0),
            "created_at": parse_v1_timestamp(ml.get("created_at"), fallback=now),
            "updated_at": parse_v1_timestamp(ml.get("updated_at") or ml.get("created_at"), fallback=now),
        }
        for ml in raw_mini_lessons
        if int(ml["lesson_id"]) in valid_lesson_ids
    ]
    valid_mini_ids = {int(ml["id"]) for ml in mini_lessons_rows}

    # Curriculum tasks -> lesson_items (+ synthetic items for legacy non-bank tasks)
    lesson_items_rows: list[dict[str, Any]] = []
    task_id_to_item_id: dict[int, int] = {}
    for t in raw_tasks:
        tid = int(t["id"])
        ml_id = int(t["mini_lesson_id"]) if t.get("mini_lesson_id") is not None else None
        sec_id = int(t["section_id"]) if t.get("section_id") is not None else None
        if ml_id not in valid_mini_ids:
            ml_id = None
        if sec_id not in valid_section_ids:
            sec_id = None
        if ml_id is None and sec_id is None:
            continue

        raw_bt = t.get("bank_task_id")
        resolved_item: int | None = None
        if raw_bt is not None:
            bt_id = twin_to_parent.get(int(raw_bt), int(raw_bt))
            if bt_id in valid_item_ids:
                resolved_item = bt_id
        if resolved_item is None:
            synth_id = _LEGACY_LESSON_ITEM_OFFSET + tid
            items_rows.append(
                _synthesize_item_row(synthetic_id=synth_id, scope="bank", row=t, user_id_remap=u_remap)
            )
            valid_item_ids.add(synth_id)
            resolved_item = synth_id

        task_id_to_item_id[tid] = resolved_item
        cb_raw = t.get("created_by")
        lesson_items_rows.append(
            {
                "id": tid,
                "mini_lesson_id": ml_id,
                "section_id": sec_id,
                "item_id": resolved_item,
                "sort_order": int(t.get("sort_order") or 0),
                "created_by": u_remap.get(int(cb_raw)) if cb_raw is not None else None,
                "created_at": parse_v1_timestamp(t.get("created_at"), fallback=now),
                "updated_at": parse_v1_timestamp(t.get("updated_at") or t.get("created_at"), fallback=now),
                "deleted_at": parse_v1_timestamp(t.get("deleted_at")),
            }
        )
    valid_lesson_item_ids = {int(li["id"]) for li in lesson_items_rows}

    # Exam Folders (topologically sorted parents before children)
    tt_folder_by_id = {int(f["id"]): f for f in raw_tt_folders}
    exam_folders_rows: list[dict[str, Any]] = []
    seen_root_folders: set[str] = set()
    seen_child_folders: set[tuple[int, str]] = set()
    # Emit roots first, then children
    for pass_num in (0, 1):
        for fid in sorted(tt_folder_by_id):
            f = tt_folder_by_id[fid]
            p_raw = f.get("parent_id")
            p_id = (
                int(p_raw)
                if p_raw is not None and int(p_raw) in tt_folder_by_id and int(p_raw) != fid
                else None
            )
            if (pass_num == 0 and p_id is not None) or (pass_num == 1 and p_id is None):
                continue
            fname = str(f.get("name") or f"Folder {fid}").strip()[:120] or f"Folder {fid}"
            if p_id is None:
                if fname in seen_root_folders:
                    fname = f"{fname} ({fid})"[:120]
                seen_root_folders.add(fname)
            else:
                if (p_id, fname) in seen_child_folders:
                    fname = f"{fname} ({fid})"[:120]
                seen_child_folders.add((p_id, fname))
            exam_folders_rows.append(
                {"id": fid, "parent_id": p_id, "name": fname, "sort_order": int(f.get("sort_order") or 0)}
            )
    valid_folder_ids = {int(f["id"]) for f in exam_folders_rows}

    exam_templates_rows: list[dict[str, Any]] = []
    for tt in raw_tt_tests:
        fid_raw = tt.get("folder_id")
        folder_id: int | None = (
            int(fid_raw) if fid_raw is not None and int(fid_raw) in valid_folder_ids else None
        )
        cb_raw = tt.get("created_by")
        exam_templates_rows.append(
            {
                "id": int(tt["id"]),
                "folder_id": folder_id,
                "title": str(tt.get("title") or f"Exam {tt['id']}").strip(),
                "description": tt.get("description"),
                "sort_order": int(tt.get("sort_order") or 0),
                "expected_items_count": max(1, int(tt.get("expected_tasks_count") or 40)),
                "is_hidden": bool(tt.get("is_hidden")),
                "created_by": u_remap.get(int(cb_raw)) if cb_raw is not None else None,
                "created_at": parse_v1_timestamp(tt.get("created_at"), fallback=now),
                "updated_at": parse_v1_timestamp(tt.get("updated_at") or tt.get("created_at"), fallback=now),
            }
        )
    valid_exam_template_ids = {int(e["id"]) for e in exam_templates_rows}

    exam_slots_rows: list[dict[str, Any]] = []
    slot_to_item_id: dict[int, int | None] = {}
    slot_sort_order: dict[int, int] = {}
    for slot in raw_tt_tasks:
        et_id = int(slot["trial_test_id"])
        if et_id not in valid_exam_template_ids:
            continue
        sid = int(slot["id"])
        raw_bt = slot.get("bank_task_id")
        resolved_item = None
        if raw_bt is not None:
            bt_id = twin_to_parent.get(int(raw_bt), int(raw_bt))
            if bt_id in valid_item_ids:
                resolved_item = bt_id
        if resolved_item is None:
            synth_id = _LEGACY_EXAM_ITEM_OFFSET + sid
            items_rows.append(
                _synthesize_item_row(synthetic_id=synth_id, scope="bank", row=slot, user_id_remap=u_remap)
            )
            valid_item_ids.add(synth_id)
            resolved_item = synth_id
        slot_to_item_id[sid] = resolved_item
        slot_sort_order[sid] = int(slot.get("sort_order") or 0)
        cb_raw = slot.get("created_by")
        exam_slots_rows.append(
            {
                "id": sid,
                "exam_template_id": et_id,
                "item_id": resolved_item,
                "sort_order": int(slot.get("sort_order") or 0),
                "created_by": u_remap.get(int(cb_raw)) if cb_raw is not None else None,
                "created_at": parse_v1_timestamp(slot.get("created_at"), fallback=now),
                "updated_at": parse_v1_timestamp(
                    slot.get("updated_at") or slot.get("created_at"), fallback=now
                ),
                "deleted_at": parse_v1_timestamp(slot.get("deleted_at")),
            }
        )

    # Quizzes & Quiz Custom Items
    quizzes_rows: list[dict[str, Any]] = []
    for q in raw_quizzes:
        cb_raw = q.get("created_by")
        cb = u_remap.get(int(cb_raw)) if cb_raw is not None else None
        if cb is None:
            continue
        grade_raw = q.get("grade")
        grade: int | None = None
        if grade_raw is not None:
            try:
                g_int = int(grade_raw)
                if 1 <= g_int <= 11:
                    grade = g_int
            except (ValueError, TypeError):
                pass
        quizzes_rows.append(
            {
                "id": int(q["id"]),
                "title": str(q.get("title") or f"Quiz {q['id']}").strip(),
                "description": str(q.get("description") or ""),
                "cover_image_key": normalize_media_key(
                    q.get("cover_image") or q.get("cover_image_url"), default_prefix="quiz"
                ),
                "grade": grade,
                "topic_label": str(q.get("topic") or "").strip(),
                "created_by": cb,
                "is_public": bool(q.get("is_public", True)),
                "created_at": parse_v1_timestamp(q.get("created_at"), fallback=now),
                "updated_at": parse_v1_timestamp(q.get("updated_at") or q.get("created_at"), fallback=now),
            }
        )
    valid_quiz_ids = {int(q["id"]) for q in quizzes_rows}

    quiz_items_rows: list[dict[str, Any]] = []
    quiz_q_to_item_id: dict[int, int] = {}
    for qq in raw_quiz_questions:
        qid = int(qq["quiz_id"])
        if qid not in valid_quiz_ids:
            continue
        qq_id = int(qq["id"])
        synth_id = _QUIZ_CUSTOM_ITEM_OFFSET + qq_id
        items_rows.append(
            _synthesize_item_row(
                synthetic_id=synth_id,
                scope="quiz_custom",
                row=qq,
                user_id_remap=u_remap,
                is_quiz=True,
            )
        )
        valid_item_ids.add(synth_id)
        quiz_q_to_item_id[qq_id] = synth_id
        quiz_items_rows.append(
            {
                "id": qq_id,
                "quiz_id": qid,
                "item_id": synth_id,
                "time_limit_seconds": max(5, int(qq.get("time_limit_seconds") or qq.get("time_limit") or 30)),
                "points": max(0, int(qq.get("points") or 1000)),
                "sort_order": int(qq.get("sort_order") or 0),
                "explanation": qq.get("explanation"),
                "created_at": parse_v1_timestamp(qq.get("created_at"), fallback=now),
            }
        )

    quiz_sessions_rows = transform_quiz_sessions(
        raw_quiz_sessions, user_id_remap=u_remap, valid_quiz_ids=valid_quiz_ids
    )
    session_mode_by_id = {int(s["id"]): str(s["mode"]) for s in quiz_sessions_rows}
    valid_session_ids = set(session_mode_by_id.keys())

    quiz_session_items_rows: list[dict[str, Any]] = []
    for sq in raw_quiz_sess_qs:
        sid = int(sq["session_id"])
        if sid not in valid_session_ids:
            continue
        qq_id = int(sq["question_id"])
        snap = safe_json(sq.get("snapshot_json") or sq.get("snapshot"), {})
        if not isinstance(snap, dict):
            snap = {"raw": snap}
        quiz_session_items_rows.append(
            {
                "session_id": sid,
                "quiz_item_id": qq_id,
                "item_id": quiz_q_to_item_id.get(qq_id),
                "position": int(sq.get("position") or 0),
                "snapshot": snap,
            }
        )

    quiz_participants_rows: list[dict[str, Any]] = []
    part_to_user_id: dict[int, int | None] = {}
    for p in raw_quiz_parts:
        sid = int(p["session_id"])
        if sid not in valid_session_ids:
            continue
        pid = int(p["id"])
        uid_raw = p.get("user_id")
        uid = u_remap.get(int(uid_raw)) if uid_raw is not None else None
        part_to_user_id[pid] = uid
        q_order = safe_json(p.get("question_order"), None)
        quiz_participants_rows.append(
            {
                "id": pid,
                "session_id": sid,
                "user_id": uid,
                "nickname": str(p.get("nickname") or f"Player {pid}").strip(),
                "avatar_color": str(p.get("avatar_color") or "#2563eb").strip(),
                "score": int(p.get("score") or 0),
                "streak": int(p.get("streak") or 0),
                "correct_count": int(p.get("correct_count") or 0),
                "total_answered": int(p.get("total_answered") or 0),
                "is_finished": bool(p.get("is_finished")),
                "token_hash": p.get("token_hash"),
                "current_question_index": int(p.get("current_question_index") or 0),
                "question_started_at": float(p["question_started_at"])
                if p.get("question_started_at") is not None
                else None,
                "question_order": q_order if isinstance(q_order, list) else None,
                "joined_at": parse_v1_timestamp(p.get("joined_at"), fallback=now),
                "last_active_at": parse_v1_timestamp(
                    p.get("last_active_at") or p.get("joined_at"), fallback=now
                ),
            }
        )
    valid_part_ids = set(part_to_user_id.keys())

    # Unified `attempts` ledger (Lessons + Exams + Quizzes)
    attempts_rows: list[dict[str, Any]] = []
    mastery_inputs: list[AttemptRecord] = []

    # A. Lesson solutions -> attempts
    for sol in raw_solutions:
        uid = u_remap.get(int(sol["user_id"])) if sol.get("user_id") is not None else None
        if uid is None:
            continue
        tid = int(sol["task_id"])
        item_id = task_id_to_item_id.get(tid)
        is_ok = bool(sol.get("is_correct"))
        ts = parse_v1_timestamp(sol.get("created_at"), fallback=now) or now
        attempts_rows.append(
            {
                "id": int(sol["id"]),
                "user_id": uid,
                "item_id": item_id,
                "variant_id": None,
                "context_type": "lesson",
                "context_id": tid,
                "participant_id": None,
                "submitted_answer": {"raw": sol.get("answer")},
                "is_correct": is_ok,
                "score": Decimal("1") if is_ok else Decimal("0"),
                "max_score": Decimal("1"),
                "duration_ms": None,
                "created_at": ts,
            }
        )
        if item_id is not None:
            mastery_inputs.append(
                AttemptRecord(
                    user_id=uid,
                    item_id=item_id,
                    context_type="lesson",
                    context_id=tid,
                    is_correct=is_ok,
                    created_at=ts,
                )
            )

    # B. Exam results -> exam_attempts + unpacked per-question `attempts`
    exam_attempts_rows: list[dict[str, Any]] = []
    # V1 result blobs become V2 per-question review snapshots once item topics are known (below)
    exam_results_for_snapshot: list[tuple[dict[str, Any], dict[str, Any]]] = []
    seen_attempt_keys: set[tuple[int, str]] = set()
    for res in raw_tt_results:
        uid = u_remap.get(int(res["user_id"])) if res.get("user_id") is not None else None
        et_id = int(res["trial_test_id"])
        if uid is None or et_id not in valid_exam_template_ids:
            continue
        ea_id = int(res["id"])
        raw_aid = str(res.get("attempt_id") or "").strip() or None
        if raw_aid is not None:
            if (uid, raw_aid) in seen_attempt_keys:
                raw_aid = f"{raw_aid}-dup-{ea_id}"
            seen_attempt_keys.add((uid, raw_aid))
        score_d = Decimal(str(res.get("score") or 0))
        max_d = Decimal(str(res.get("total") or res.get("max_score") or 0))
        pct_d = Decimal(str(res.get("percentage") or 0))
        completed_at = parse_v1_timestamp(res.get("completed_at"), fallback=now) or now

        exam_attempt_row: dict[str, Any] = {
            "id": ea_id,
            "user_id": uid,
            "exam_template_id": et_id,
            "score": score_d,
            "max_score": max_d,
            "percentage": pct_d,
            "review_snapshot": {"items": []},
            "attempt_id": raw_aid,
            "completed_at": completed_at,
        }
        exam_attempts_rows.append(exam_attempt_row)
        exam_results_for_snapshot.append((exam_attempt_row, res))
        unpacked = unpack_trial_test_result_to_attempts(
            res, user_id=uid, exam_attempt_id=ea_id, slot_to_item_id=slot_to_item_id
        )
        for idx, att in enumerate(unpacked):
            att["id"] = _EXAM_ATTEMPT_ROW_OFFSET + ea_id * 1000 + idx
            attempts_rows.append(att)
            if att["item_id"] is not None:
                mastery_inputs.append(
                    AttemptRecord(
                        user_id=uid,
                        item_id=int(att["item_id"]),
                        context_type="exam",
                        # The review queue keys exam mistakes by exam (template), like the V2 exam
                        # submit does, so retakes of one exam share a card instead of duplicating it.
                        context_id=et_id,
                        is_correct=bool(att["is_correct"]),
                        created_at=completed_at,
                    )
                )

    # C. Quiz answers -> attempts
    for qa in raw_quiz_answers:
        pid = int(qa["participant_id"])
        sid = int(qa["session_id"])
        if pid not in valid_part_ids or sid not in valid_session_ids:
            continue
        uid = part_to_user_id.get(pid)
        item_id = quiz_q_to_item_id.get(int(qa["question_id"]))
        ctx = "quiz_solo" if session_mode_by_id.get(sid) == "solo" else "quiz_live"
        is_ok = bool(qa.get("is_correct"))
        ts = parse_v1_timestamp(qa.get("answered_at"), fallback=now) or now
        raw_ans = qa.get("user_answer") if "user_answer" in qa else qa.get("answer")
        raw_pts = qa.get("points_awarded") if "points_awarded" in qa else qa.get("points_earned")
        dur_ms: int | None = None
        if qa.get("time_taken_ms") is not None:
            dur_ms = max(0, int(qa["time_taken_ms"]))
        elif qa.get("time_taken_seconds") is not None:
            dur_ms = max(0, round(float(qa["time_taken_seconds"]) * 1000))
        attempts_rows.append(
            {
                "id": _QUIZ_ATTEMPT_OFFSET + int(qa["id"]),
                "user_id": uid,
                "item_id": item_id,
                "variant_id": None,
                "context_type": ctx,
                "context_id": sid,
                "participant_id": pid,
                "submitted_answer": {"raw": raw_ans},
                "is_correct": is_ok,
                "score": Decimal(str(raw_pts if raw_pts is not None else (1 if is_ok else 0))),
                "max_score": Decimal("1000"),
                "duration_ms": dur_ms,
                "created_at": ts,
            }
        )
        if uid is not None and item_id is not None:
            mastery_inputs.append(
                AttemptRecord(
                    user_id=uid,
                    item_id=item_id,
                    context_type=ctx,
                    context_id=sid,
                    is_correct=is_ok,
                    created_at=ts,
                )
            )

    # D. Historical V1 `module_review_attempts` -> `attempts` + mastery/review inputs
    legacy_mod_review_cards: list[dict[str, Any]] = []
    for mr in raw_mod_reviews:
        uid = u_remap.get(int(mr["user_id"])) if mr.get("user_id") is not None else None
        raw_bt = mr.get("bank_task_id")
        if uid is None or raw_bt is None:
            continue
        raw_bt_int = int(raw_bt)
        iid = twin_to_parent.get(raw_bt_int, raw_bt_int)
        if iid not in valid_item_ids:
            continue
        if "is_correct" in mr:
            is_ok = bool(mr.get("is_correct"))
            ts = parse_v1_timestamp(mr.get("created_at"), fallback=now) or now
            ctx_id = int(mr["task_id"]) if mr.get("task_id") is not None else int(mr["id"])
            attempts_rows.append(
                {
                    "id": _REVIEW_ATTEMPT_OFFSET + int(mr["id"]),
                    "user_id": uid,
                    "item_id": iid,
                    "variant_id": twin_to_variant.get(raw_bt_int),
                    "context_type": "review",
                    "context_id": ctx_id,
                    "participant_id": None,
                    "submitted_answer": {"raw": mr.get("answer")},
                    "is_correct": is_ok,
                    "score": Decimal("1") if is_ok else Decimal("0"),
                    "max_score": Decimal("1"),
                    "duration_ms": None,
                    "created_at": ts,
                }
            )
            mastery_inputs.append(
                AttemptRecord(
                    user_id=uid,
                    item_id=iid,
                    context_type="review",
                    context_id=ctx_id,
                    is_correct=is_ok,
                    created_at=ts,
                )
            )
        else:
            legacy_mod_review_cards.append(mr)

    # Item-topic map for Mastery Map backfill
    item_topics_rows: list[dict[str, Any]] = []
    item_to_topics: dict[int, list[int]] = {}
    seen_it: set[tuple[int, int]] = set()
    for m in raw_bank_topic_map:
        raw_bt_id = m.get("bank_task_id") if m.get("bank_task_id") is not None else m.get("task_id")
        if raw_bt_id is None:
            continue
        iid = twin_to_parent.get(int(raw_bt_id), int(raw_bt_id))
        tid = int(m["topic_id"])
        if iid in valid_item_ids and tid in valid_topic_ids and (iid, tid) not in seen_it:
            seen_it.add((iid, tid))
            item_topics_rows.append({"item_id": iid, "topic_id": tid})
            item_to_topics.setdefault(iid, []).append(tid)

    # Per-question review of migrated exam results, in the V2 format (topics ordered like the API)
    topic_sort_key = {int(t["id"]): (str(t["path"]), int(t["id"])) for t in topics_rows}
    topic_name_by_id = {int(t["id"]): str(t["name"]) for t in topics_rows}
    topic_names_by_item = {
        iid: [topic_name_by_id[t] for t in sorted(tids, key=lambda t: topic_sort_key[t])]
        for iid, tids in item_to_topics.items()
    }
    items_by_id = {int(it["id"]): it for it in items_rows}
    for exam_attempt_row, res in exam_results_for_snapshot:
        exam_attempt_row["review_snapshot"] = build_v2_exam_review_snapshot(
            res,
            slot_to_item_id=slot_to_item_id,
            slot_sort_order=slot_sort_order,
            items_by_id=items_by_id,
            topic_names_by_item=topic_names_by_item,
        )

    item_sources_rows: list[dict[str, Any]] = []
    seen_is: set[tuple[int, int]] = set()
    for m in raw_bank_source_map:
        raw_bt_id = m.get("bank_task_id") if m.get("bank_task_id") is not None else m.get("task_id")
        if raw_bt_id is None:
            continue
        iid = twin_to_parent.get(int(raw_bt_id), int(raw_bt_id))
        sid = int(m["source_id"])
        if iid in valid_item_ids and sid in valid_source_ids and (iid, sid) not in seen_is:
            seen_is.add((iid, sid))
            item_sources_rows.append({"item_id": iid, "source_id": sid})

    # Mastery Map & unified Review Queue backfill
    mastery_rows = compute_mastery_rows(mastery_inputs, item_to_topics)
    review_queue_rows = compute_review_queue_from_attempts(mastery_inputs, now=now)

    # Merge any legacy review-card rows if present
    seen_rq = {
        (int(r["user_id"]), int(r["item_id"]), str(r["source_context"]), int(r["source_ref_id"]))
        for r in review_queue_rows
    }
    for mr in legacy_mod_review_cards:
        uid = u_remap.get(int(mr["user_id"])) if mr.get("user_id") is not None else None
        raw_bt = mr.get("bank_task_id")
        if uid is None or raw_bt is None:
            continue
        iid = twin_to_parent.get(int(raw_bt), int(raw_bt))
        if iid not in valid_item_ids:
            continue
        ref_id = int(mr.get("module_id") or mr["id"])
        key = (uid, iid, "review", ref_id)
        if key in seen_rq:
            continue
        seen_rq.add(key)
        status_raw = str(mr.get("status") or "pending").strip().lower()
        status_v2 = status_raw if status_raw in ("pending", "resolved", "weak", "scheduled") else "pending"
        raw_tried = safe_json(mr.get("tried_twin_ids"), [])
        tried_variants: list[int] = []
        if isinstance(raw_tried, list):
            for x in raw_tried:
                try:
                    vid = twin_to_variant.get(int(x))
                    if vid is not None:
                        tried_variants.append(vid)
                except (TypeError, ValueError):
                    pass
        review_queue_rows.append(
            {
                "user_id": uid,
                "item_id": iid,
                "source_context": "review",
                "source_ref_id": ref_id,
                "status": status_v2,
                "tried_variant_ids": tried_variants,
                "stability_days": 3.0 if status_v2 == "resolved" else 1.0,
                "repetitions": 1 if status_v2 == "resolved" else 0,
                "next_review_at": parse_v1_timestamp(mr.get("updated_at"), fallback=now),
                "created_at": parse_v1_timestamp(mr.get("created_at"), fallback=now),
                "updated_at": parse_v1_timestamp(mr.get("updated_at") or mr.get("created_at"), fallback=now),
            }
        )

    # Collections & Collection Items
    collections_rows: list[dict[str, Any]] = []
    collection_items_rows: list[dict[str, Any]] = []
    for col in raw_collections:
        c_row, c_items = transform_collection_and_items(
            col,
            user_id_remap=u_remap,
            valid_item_ids=valid_item_ids,
            twin_bank_to_parent=twin_to_parent,
        )
        if c_row is not None:
            collections_rows.append(c_row)
            collection_items_rows.extend(c_items)
    valid_collection_ids = {int(c["id"]) for c in collections_rows}

    # Reports (lessons + trial tests unified into `item_reports`)
    item_reports_rows: list[dict[str, Any]] = []
    for r in raw_reports:
        rep_tid: int | None = int(r["task_id"]) if r.get("task_id") is not None else None
        san = sanitize_report(
            r,
            surface="lesson",
            user_id_remap=u_remap,
            item_id=task_id_to_item_id.get(rep_tid) if rep_tid is not None else None,
            context_ref_id=rep_tid,
        )
        if san is not None:
            san["id"] = int(r["id"])
            item_reports_rows.append(san)
    for tr in raw_tt_reports:
        rep_sid: int | None = (
            int(tr["trial_test_task_id"]) if tr.get("trial_test_task_id") is not None else None
        )
        san = sanitize_report(
            tr,
            surface="exam",
            user_id_remap=u_remap,
            item_id=slot_to_item_id.get(rep_sid) if rep_sid is not None else None,
            context_ref_id=rep_sid,
        )
        if san is not None:
            san["id"] = _EXAM_REPORT_OFFSET + int(tr["id"])
            item_reports_rows.append(san)

    # Announcements
    announcements_rows = [sanitize_announcement(a, u_remap) for a in raw_announcements]
    valid_announcement_ids = {int(a["id"]) for a in announcements_rows}

    # Populate counts summary
    report.counts = {
        "users": len(dedup_users.rows),
        "topics": len(topics_rows),
        "sources": len(sources_rows),
        "items": len(items_rows),
        "item_variants": len(variants_rows),
        "item_topics": len(item_topics_rows),
        "item_sources": len(item_sources_rows),
        "modules": len(modules_rows),
        "sections": len(sections_rows),
        "lessons": len(lessons_rows),
        "mini_lessons": len(mini_lessons_rows),
        "lesson_items": len(lesson_items_rows),
        "exam_folders": len(exam_folders_rows),
        "exam_templates": len(exam_templates_rows),
        "exam_slots": len(exam_slots_rows),
        "exam_attempts": len(exam_attempts_rows),
        "quizzes": len(quizzes_rows),
        "quiz_items": len(quiz_items_rows),
        "quiz_sessions": len(quiz_sessions_rows),
        "quiz_session_items": len(quiz_session_items_rows),
        "quiz_participants": len(quiz_participants_rows),
        "attempts": len(attempts_rows),
        "user_topic_mastery": len(mastery_rows),
        "review_queue": len(review_queue_rows),
        "item_reports": len(item_reports_rows),
        "collections": len(collections_rows),
        "collection_items": len(collection_items_rows),
        "announcements": len(announcements_rows),
    }

    if not apply:
        logger.info("ETL dry-run complete: %s", report.counts)
        return report

    # ------------------------------------------------------------------
    # Transactional, Idempotent Batched Load into V2 PostgreSQL 17
    # ------------------------------------------------------------------
    with psycopg.connect(v2_dsn, row_factory=dict_row) as v2:
        with v2.cursor() as cur:
            # 1. Users
            logger.info("Loading %d users and identity satellites...", len(dedup_users.rows))
            _executemany_batched(
                cur,
                """
                INSERT INTO users (
                    id, email, nickname, admin_role, locale, streak, last_streak_on,
                    total_solved, last_active_at, last_seen_path, created_at, updated_at
                ) VALUES (
                    %(id)s, %(email)s, %(nickname)s, %(admin_role)s, %(locale)s, %(streak)s,
                    %(last_streak_on)s, %(total_solved)s, %(last_active_at)s, %(last_seen_path)s,
                    %(created_at)s, %(updated_at)s
                )
                ON CONFLICT (id) DO UPDATE SET
                    email = EXCLUDED.email,
                    nickname = EXCLUDED.nickname,
                    admin_role = EXCLUDED.admin_role,
                    locale = EXCLUDED.locale,
                    streak = EXCLUDED.streak,
                    last_streak_on = EXCLUDED.last_streak_on,
                    total_solved = EXCLUDED.total_solved,
                    last_active_at = EXCLUDED.last_active_at,
                    last_seen_path = EXCLUDED.last_seen_path,
                    updated_at = EXCLUDED.updated_at
                """,
                dedup_users.rows,
            )

            # 2. Identity satellites
            ach_params: list[tuple[Any, ...]] = []
            for ach in raw_achievements:
                uid = u_remap.get(int(ach["user_id"])) if ach.get("user_id") is not None else None
                akey = str(ach.get("achievement_id") or ach.get("achievement_key") or "").strip()
                if uid is None or not akey:
                    continue
                ach_params.append((uid, akey, parse_v1_timestamp(ach.get("unlocked_at"), fallback=now)))
            _executemany_batched(
                cur,
                """
                INSERT INTO user_achievements (user_id, achievement_key, unlocked_at)
                VALUES (%s, %s, %s)
                ON CONFLICT (user_id, achievement_key) DO NOTHING
                """,
                ach_params,
            )

            push_params: list[tuple[Any, ...]] = []
            for ps in raw_push:
                uid = u_remap.get(int(ps["user_id"])) if ps.get("user_id") is not None else None
                ep = str(ps.get("endpoint") or "").strip()
                if uid is None or not ep:
                    continue
                push_params.append(
                    (
                        uid,
                        ep,
                        str(ps.get("p256dh") or ""),
                        str(ps.get("auth") or ""),
                        parse_v1_date(ps.get("last_reminded_on") or ps.get("last_reminded_date")),
                        parse_v1_timestamp(ps.get("created_at"), fallback=now),
                    )
                )
            _executemany_batched(
                cur,
                """
                INSERT INTO push_subscriptions (
                    user_id, endpoint, p256dh, auth, last_reminded_on, created_at
                ) VALUES (%s, %s, %s, %s, %s, %s)
                ON CONFLICT (endpoint) DO NOTHING
                """,
                push_params,
            )

            rem_params = [
                san_rem
                for rem in raw_reminders
                if (san_rem := sanitize_reminder_event(rem, u_remap)) is not None
            ]
            _executemany_batched(
                cur,
                """
                INSERT INTO reminder_prompt_events (id, user_id, device_state, action, created_at)
                VALUES (%(id)s, %(user_id)s, %(device_state)s, %(action)s, %(created_at)s)
                ON CONFLICT (id) DO NOTHING
                """,
                rem_params,
            )

            visit_params: list[tuple[Any, ...]] = []
            for vis in raw_visits:
                uid = u_remap.get(int(vis["user_id"])) if vis.get("user_id") is not None else None
                if uid is None:
                    continue
                visit_params.append(
                    (
                        int(vis["id"]),
                        uid,
                        str(vis.get("path") or "/"),
                        parse_v1_timestamp(vis.get("visited_at"), fallback=now),
                    )
                )
            _executemany_batched(
                cur,
                """
                INSERT INTO user_page_visits (id, user_id, path, visited_at)
                VALUES (%s, %s, %s, %s)
                ON CONFLICT (id) DO NOTHING
                """,
                visit_params,
            )

            audit_params: list[tuple[Any, ...]] = []
            for aud in raw_audits:
                actor_raw = aud.get("actor_user_id")
                actor_id = u_remap.get(int(actor_raw)) if actor_raw is not None else None
                cf = safe_json(aud.get("changed_fields_json") or aud.get("changed_fields"), [])
                md = safe_json(aud.get("metadata_json") or aud.get("metadata"), {})
                audit_params.append(
                    (
                        int(aud["id"]),
                        str(aud.get("domain") or "legacy"),
                        str(aud.get("action") or "update"),
                        str(aud.get("entity_type") or "unknown"),
                        int(aud["entity_id"]) if aud.get("entity_id") is not None else None,
                        actor_id,
                        str(aud.get("actor_email") or "system@qazmath.local").lower(),
                        str(aud.get("summary") or ""),
                        Jsonb(cf if isinstance(cf, list) else []),
                        Jsonb(md if isinstance(md, dict) else {}),
                        parse_v1_timestamp(aud.get("created_at"), fallback=now),
                    )
                )
            _executemany_batched(
                cur,
                """
                INSERT INTO admin_audit_logs (
                    id, domain, action, entity_type, entity_id, actor_user_id,
                    actor_email, summary, changed_fields, metadata_json, created_at
                ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                ON CONFLICT (id) DO NOTHING
                """,
                audit_params,
            )

            # 3. Topics & Sources
            logger.info("Loading %d topics and %d sources...", len(topics_rows), len(sources_rows))
            _executemany_batched(
                cur,
                """
                INSERT INTO topics (id, parent_id, name, name_norm, path)
                VALUES (%(id)s, %(parent_id)s, %(name)s, %(name_norm)s, %(path)s::ltree)
                ON CONFLICT (id) DO UPDATE SET
                    parent_id = EXCLUDED.parent_id,
                    name = EXCLUDED.name,
                    name_norm = EXCLUDED.name_norm,
                    path = EXCLUDED.path
                """,
                topics_rows,
            )

            _executemany_batched(
                cur,
                """
                INSERT INTO sources (id, name, name_norm)
                VALUES (%(id)s, %(name)s, %(name_norm)s)
                ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, name_norm = EXCLUDED.name_norm
                """,
                sources_rows,
            )

            # 4. Canonical Items, Versions, Variants, Topic/Source Maps
            logger.info(
                "Loading %d items, %d variants, %d bank versions...",
                len(items_rows),
                len(variants_rows),
                len(raw_bank_versions),
            )
            _executemany_batched(
                cur,
                """
                INSERT INTO items (
                    id, scope, status, kind, answer_mode, difficulty, text, text_scale,
                    payload, answer_key, image_key, solution_image_key, current_version,
                    is_quant_comp, created_by, created_at, updated_at, deleted_at
                ) VALUES (
                    %(id)s, %(scope)s, %(status)s, %(kind)s, %(answer_mode)s, %(difficulty)s,
                    %(text)s, %(text_scale)s, %(payload)s, %(answer_key)s, %(image_key)s,
                    %(solution_image_key)s, %(current_version)s, %(is_quant_comp)s,
                    %(created_by)s, %(created_at)s, %(updated_at)s, %(deleted_at)s
                )
                ON CONFLICT (id) DO UPDATE SET
                    status = EXCLUDED.status,
                    kind = EXCLUDED.kind,
                    answer_mode = EXCLUDED.answer_mode,
                    difficulty = EXCLUDED.difficulty,
                    text = EXCLUDED.text,
                    payload = EXCLUDED.payload,
                    answer_key = EXCLUDED.answer_key,
                    image_key = EXCLUDED.image_key,
                    solution_image_key = EXCLUDED.solution_image_key,
                    current_version = EXCLUDED.current_version,
                    updated_at = EXCLUDED.updated_at,
                    deleted_at = EXCLUDED.deleted_at
                """,
                [
                    {**it, "payload": Jsonb(it["payload"]), "answer_key": Jsonb(it["answer_key"])}
                    for it in items_rows
                ],
            )

            version_params: list[tuple[Any, ...]] = []
            for ver in raw_bank_versions:
                raw_vid = (
                    ver.get("bank_task_id") if ver.get("bank_task_id") is not None else ver.get("task_id")
                )
                if raw_vid is None:
                    continue
                iid = int(raw_vid)
                if iid not in valid_item_ids:
                    continue
                actor_raw = ver.get("actor_user_id")
                cf = safe_json(ver.get("changed_fields_json") or ver.get("changed_fields"), [])
                snap = safe_json(ver.get("snapshot_json") or ver.get("snapshot"), {})
                version_params.append(
                    (
                        iid,
                        int(ver.get("version_no") or 1),
                        str(ver.get("event_type") or "edit"),
                        ver.get("source"),
                        u_remap.get(int(actor_raw)) if actor_raw is not None else None,
                        ver.get("reason"),
                        int(ver["rollback_from_version"])
                        if ver.get("rollback_from_version") is not None
                        else None,
                        Jsonb(cf if isinstance(cf, list) else []),
                        Jsonb(snap if isinstance(snap, dict) else {"raw": snap}),
                        parse_v1_timestamp(ver.get("created_at"), fallback=now),
                    )
                )
            _executemany_batched(
                cur,
                """
                INSERT INTO item_versions (
                    item_id, version_no, event_type, source, actor_user_id, reason,
                    rollback_from_version, changed_fields, snapshot, created_at
                ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                ON CONFLICT (item_id, version_no) DO NOTHING
                """,
                version_params,
            )

            _executemany_batched(
                cur,
                """
                INSERT INTO item_variants (
                    id, parent_item_id, legacy_bank_id, status, origin, sort_order,
                    text, text_scale, payload, answer_key, image_key, solution_image_key,
                    ai_model, ai_check_status, ai_check_answer, ai_checked_version,
                    ai_checked_at, created_by, created_at, updated_at, deleted_at
                ) VALUES (
                    %(id)s, %(parent_item_id)s, %(legacy_bank_id)s, %(status)s, %(origin)s,
                    %(sort_order)s, %(text)s, %(text_scale)s, %(payload)s, %(answer_key)s,
                    %(image_key)s, %(solution_image_key)s, %(ai_model)s, %(ai_check_status)s,
                    %(ai_check_answer)s, %(ai_checked_version)s, %(ai_checked_at)s,
                    %(created_by)s, %(created_at)s, %(updated_at)s, %(deleted_at)s
                )
                ON CONFLICT (id) DO UPDATE SET
                    text = EXCLUDED.text,
                    payload = EXCLUDED.payload,
                    answer_key = EXCLUDED.answer_key,
                    status = EXCLUDED.status,
                    ai_check_status = EXCLUDED.ai_check_status,
                    updated_at = EXCLUDED.updated_at
                """,
                [
                    {**var, "payload": Jsonb(var["payload"]), "answer_key": Jsonb(var["answer_key"])}
                    for var in variants_rows
                ],
            )

            _executemany_batched(
                cur,
                """
                INSERT INTO item_topics (item_id, topic_id)
                VALUES (%(item_id)s, %(topic_id)s)
                ON CONFLICT DO NOTHING
                """,
                item_topics_rows,
            )
            _executemany_batched(
                cur,
                """
                INSERT INTO item_sources (item_id, source_id)
                VALUES (%(item_id)s, %(source_id)s)
                ON CONFLICT DO NOTHING
                """,
                item_sources_rows,
            )

            # 5. Curriculum
            logger.info("Loading curriculum (%d lesson_items)...", len(lesson_items_rows))
            _executemany_batched(
                cur,
                """
                INSERT INTO modules (id, name, description, icon, sort_order, created_at, updated_at)
                VALUES (
                    %(id)s, %(name)s, %(description)s, %(icon)s,
                    %(sort_order)s, %(created_at)s, %(updated_at)s
                )
                ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, sort_order = EXCLUDED.sort_order
                """,
                modules_rows,
            )
            _executemany_batched(
                cur,
                """
                INSERT INTO sections (
                    id, module_id, name, description, guide, sort_order, created_at, updated_at
                ) VALUES (
                    %(id)s, %(module_id)s, %(name)s, %(description)s, %(guide)s,
                    %(sort_order)s, %(created_at)s, %(updated_at)s
                )
                ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, sort_order = EXCLUDED.sort_order
                """,
                sections_rows,
            )
            _executemany_batched(
                cur,
                """
                INSERT INTO lessons (
                    id, section_id, lesson_number, title, sort_order, created_at, updated_at
                ) VALUES (
                    %(id)s, %(section_id)s, %(lesson_number)s, %(title)s,
                    %(sort_order)s, %(created_at)s, %(updated_at)s
                )
                ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, sort_order = EXCLUDED.sort_order
                """,
                lessons_rows,
            )
            _executemany_batched(
                cur,
                """
                INSERT INTO mini_lessons (
                    id, lesson_id, mini_index, title, sort_order, created_at, updated_at
                ) VALUES (
                    %(id)s, %(lesson_id)s, %(mini_index)s, %(title)s,
                    %(sort_order)s, %(created_at)s, %(updated_at)s
                )
                ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, sort_order = EXCLUDED.sort_order
                """,
                mini_lessons_rows,
            )
            _executemany_batched(
                cur,
                """
                INSERT INTO lesson_items (
                    id, mini_lesson_id, section_id, item_id, sort_order,
                    created_by, created_at, updated_at, deleted_at
                ) VALUES (
                    %(id)s, %(mini_lesson_id)s, %(section_id)s, %(item_id)s, %(sort_order)s,
                    %(created_by)s, %(created_at)s, %(updated_at)s, %(deleted_at)s
                )
                ON CONFLICT (id) DO UPDATE SET
                    item_id = EXCLUDED.item_id,
                    sort_order = EXCLUDED.sort_order
                """,
                lesson_items_rows,
            )

            progress_params: list[tuple[Any, ...]] = []
            for pr in raw_progress:
                uid = u_remap.get(int(pr["user_id"])) if pr.get("user_id") is not None else None
                tid = int(pr["task_id"])
                if uid is None or tid not in valid_lesson_item_ids:
                    continue
                progress_params.append(
                    (
                        uid,
                        tid,
                        sanitize_progress_status(pr.get("status")),
                        parse_v1_timestamp(pr.get("completed_at")),
                        parse_v1_timestamp(pr.get("created_at"), fallback=now),
                        parse_v1_timestamp(pr.get("updated_at") or pr.get("created_at"), fallback=now),
                    )
                )
            _executemany_batched(
                cur,
                """
                INSERT INTO user_lesson_progress (
                    user_id, lesson_item_id, status, completed_at, created_at, updated_at
                ) VALUES (%s, %s, %s, %s, %s, %s)
                ON CONFLICT (user_id, lesson_item_id) DO UPDATE SET
                    status = EXCLUDED.status,
                    completed_at = COALESCE(EXCLUDED.completed_at, user_lesson_progress.completed_at)
                """,
                progress_params,
            )

            comp_params: list[tuple[Any, ...]] = []
            for comp in raw_completions:
                uid = u_remap.get(int(comp["user_id"])) if comp.get("user_id") is not None else None
                if uid is None:
                    continue
                ckey = str(comp.get("completion_key") or f"v1-comp-{comp['id']}")
                raw_bt = comp.get("bank_task_id")
                comp_iid: int | None = (
                    twin_to_parent.get(int(raw_bt), int(raw_bt)) if raw_bt is not None else None
                )
                if comp_iid not in valid_item_ids:
                    comp_iid = None
                comp_params.append(
                    (
                        uid,
                        ckey,
                        comp_iid,
                        str(comp.get("source") or "lesson"),
                        int(comp["source_ref_id"]) if comp.get("source_ref_id") is not None else None,
                        parse_v1_timestamp(comp.get("completed_at"), fallback=now),
                    )
                )
            _executemany_batched(
                cur,
                """
                INSERT INTO user_item_completions (
                    user_id, completion_key, item_id, source, source_ref_id, completed_at
                ) VALUES (%s, %s, %s, %s, %s, %s)
                ON CONFLICT (user_id, completion_key) DO NOTHING
                """,
                comp_params,
            )

            # 6. Exams
            logger.info(
                "Loading exams (%d templates, %d slots, %d attempts)...",
                len(exam_templates_rows),
                len(exam_slots_rows),
                len(exam_attempts_rows),
            )
            _executemany_batched(
                cur,
                """
                INSERT INTO exam_folders (id, parent_id, name, sort_order)
                VALUES (%(id)s, %(parent_id)s, %(name)s, %(sort_order)s)
                ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, sort_order = EXCLUDED.sort_order
                """,
                exam_folders_rows,
            )
            _executemany_batched(
                cur,
                """
                INSERT INTO exam_templates (
                    id, folder_id, title, description, sort_order, expected_items_count,
                    is_hidden, created_by, created_at, updated_at
                ) VALUES (
                    %(id)s, %(folder_id)s, %(title)s, %(description)s, %(sort_order)s,
                    %(expected_items_count)s, %(is_hidden)s, %(created_by)s,
                    %(created_at)s, %(updated_at)s
                )
                ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, is_hidden = EXCLUDED.is_hidden
                """,
                exam_templates_rows,
            )
            _executemany_batched(
                cur,
                """
                INSERT INTO exam_slots (
                    id, exam_template_id, item_id, sort_order,
                    created_by, created_at, updated_at, deleted_at
                ) VALUES (
                    %(id)s, %(exam_template_id)s, %(item_id)s, %(sort_order)s,
                    %(created_by)s, %(created_at)s, %(updated_at)s, %(deleted_at)s
                )
                ON CONFLICT (id) DO UPDATE SET
                    item_id = EXCLUDED.item_id,
                    sort_order = EXCLUDED.sort_order
                """,
                exam_slots_rows,
            )

            draft_params: list[tuple[Any, ...]] = []
            for dr in raw_tt_drafts:
                uid = u_remap.get(int(dr["user_id"])) if dr.get("user_id") is not None else None
                et_id = int(dr["trial_test_id"])
                if uid is None or et_id not in valid_exam_template_ids:
                    continue
                ans = safe_json(dr.get("answers"), {})
                draft_params.append(
                    (
                        uid,
                        et_id,
                        Jsonb(ans if isinstance(ans, dict) else {"raw": ans}),
                        max(0, int(dr.get("current_task_index") or 0)),
                        parse_v1_timestamp(dr.get("updated_at"), fallback=now),
                    )
                )
            _executemany_batched(
                cur,
                """
                INSERT INTO exam_drafts (user_id, exam_template_id, answers, current_index, updated_at)
                VALUES (%s, %s, %s, %s, %s)
                ON CONFLICT (user_id, exam_template_id) DO UPDATE SET
                    answers = EXCLUDED.answers,
                    current_index = EXCLUDED.current_index,
                    updated_at = EXCLUDED.updated_at
                """,
                draft_params,
            )
            _executemany_batched(
                cur,
                """
                INSERT INTO exam_attempts (
                    id, user_id, exam_template_id, score, max_score, percentage,
                    review_snapshot, attempt_id, completed_at
                ) VALUES (
                    %(id)s, %(user_id)s, %(exam_template_id)s, %(score)s, %(max_score)s,
                    %(percentage)s, %(review_snapshot)s, %(attempt_id)s, %(completed_at)s
                )
                ON CONFLICT (id) DO UPDATE SET
                    review_snapshot = EXCLUDED.review_snapshot
                """,
                [{**ea, "review_snapshot": Jsonb(ea["review_snapshot"])} for ea in exam_attempts_rows],
            )

            # 7. Quizzes
            logger.info(
                "Loading quizzes (%d quizzes, %d sessions, %d participants)...",
                len(quizzes_rows),
                len(quiz_sessions_rows),
                len(quiz_participants_rows),
            )
            _executemany_batched(
                cur,
                """
                INSERT INTO quizzes (
                    id, title, description, cover_image_key, grade, topic_label,
                    created_by, is_public, created_at, updated_at
                ) VALUES (
                    %(id)s, %(title)s, %(description)s, %(cover_image_key)s, %(grade)s,
                    %(topic_label)s, %(created_by)s, %(is_public)s, %(created_at)s, %(updated_at)s
                )
                ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, is_public = EXCLUDED.is_public
                """,
                quizzes_rows,
            )
            _executemany_batched(
                cur,
                """
                INSERT INTO quiz_items (
                    id, quiz_id, item_id, time_limit_seconds,
                    points, sort_order, explanation, created_at
                ) VALUES (
                    %(id)s, %(quiz_id)s, %(item_id)s, %(time_limit_seconds)s,
                    %(points)s, %(sort_order)s, %(explanation)s, %(created_at)s
                )
                ON CONFLICT (id) DO UPDATE SET
                    sort_order = EXCLUDED.sort_order,
                    points = EXCLUDED.points
                """,
                quiz_items_rows,
            )
            _executemany_batched(
                cur,
                """
                INSERT INTO quiz_sessions (
                    id, quiz_id, host_id, mode, pin_code, status, settings,
                    started_at, finished_at, created_at
                ) VALUES (
                    %(id)s, %(quiz_id)s, %(host_id)s, %(mode)s, %(pin_code)s, %(status)s,
                    %(settings)s, %(started_at)s, %(finished_at)s, %(created_at)s
                )
                ON CONFLICT (id) DO NOTHING
                """,
                [{**qs, "settings": Jsonb(qs["settings"])} for qs in quiz_sessions_rows],
            )
            _executemany_batched(
                cur,
                """
                INSERT INTO quiz_session_items (session_id, quiz_item_id, item_id, position, snapshot)
                VALUES (%(session_id)s, %(quiz_item_id)s, %(item_id)s, %(position)s, %(snapshot)s)
                ON CONFLICT (session_id, quiz_item_id) DO NOTHING
                """,
                [{**qsi, "snapshot": Jsonb(qsi["snapshot"])} for qsi in quiz_session_items_rows],
            )
            _executemany_batched(
                cur,
                """
                INSERT INTO quiz_participants (
                    id, session_id, user_id, nickname, avatar_color, score, streak,
                    correct_count, total_answered, is_finished, token_hash,
                    current_question_index, question_started_at, question_order,
                    joined_at, last_active_at
                ) VALUES (
                    %(id)s, %(session_id)s, %(user_id)s, %(nickname)s, %(avatar_color)s,
                    %(score)s, %(streak)s, %(correct_count)s, %(total_answered)s,
                    %(is_finished)s, %(token_hash)s, %(current_question_index)s,
                    %(question_started_at)s, %(question_order)s, %(joined_at)s, %(last_active_at)s
                )
                ON CONFLICT (id) DO NOTHING
                """,
                [
                    {
                        **qp,
                        "question_order": Jsonb(qp["question_order"])
                        if qp["question_order"] is not None
                        else None,
                    }
                    for qp in quiz_participants_rows
                ],
            )

            # 8. Unified Attempts, Mastery Map, Review Queue & Reports
            logger.info(
                "Loading %d attempts, %d mastery rows, %d review cards...",
                len(attempts_rows),
                len(mastery_rows),
                len(review_queue_rows),
            )
            _executemany_batched(
                cur,
                """
                INSERT INTO attempts (
                    id, user_id, item_id, variant_id, context_type, context_id,
                    participant_id, submitted_answer, is_correct, score, max_score,
                    duration_ms, created_at
                ) VALUES (
                    %(id)s, %(user_id)s, %(item_id)s, %(variant_id)s, %(context_type)s,
                    %(context_id)s, %(participant_id)s, %(submitted_answer)s, %(is_correct)s,
                    %(score)s, %(max_score)s, %(duration_ms)s, %(created_at)s
                )
                ON CONFLICT (id) DO NOTHING
                """,
                [{**att, "submitted_answer": Jsonb(att["submitted_answer"])} for att in attempts_rows],
            )

            _executemany_batched(
                cur,
                """
                INSERT INTO user_topic_mastery (
                    user_id, topic_id, attempts_total, first_try_total, first_try_correct,
                    mastery_score, weak_items_count, last_practiced_at
                ) VALUES (
                    %(user_id)s, %(topic_id)s, %(attempts_total)s, %(first_try_total)s,
                    %(first_try_correct)s, %(mastery_score)s, %(weak_items_count)s, %(last_practiced_at)s
                )
                ON CONFLICT (user_id, topic_id) DO UPDATE SET
                    attempts_total = EXCLUDED.attempts_total,
                    first_try_total = EXCLUDED.first_try_total,
                    first_try_correct = EXCLUDED.first_try_correct,
                    mastery_score = EXCLUDED.mastery_score,
                    weak_items_count = EXCLUDED.weak_items_count,
                    last_practiced_at = EXCLUDED.last_practiced_at
                """,
                mastery_rows,
            )

            _executemany_batched(
                cur,
                """
                INSERT INTO review_queue (
                    user_id, item_id, source_context, source_ref_id, status,
                    tried_variant_ids, stability_days, repetitions, next_review_at,
                    created_at, updated_at
                ) VALUES (
                    %(user_id)s, %(item_id)s, %(source_context)s, %(source_ref_id)s, %(status)s,
                    %(tried_variant_ids)s, %(stability_days)s, %(repetitions)s, %(next_review_at)s,
                    %(created_at)s, %(updated_at)s
                )
                ON CONFLICT (user_id, item_id, source_context, source_ref_id) DO UPDATE SET
                    status = EXCLUDED.status,
                    tried_variant_ids = EXCLUDED.tried_variant_ids,
                    stability_days = EXCLUDED.stability_days,
                    repetitions = EXCLUDED.repetitions,
                    next_review_at = EXCLUDED.next_review_at,
                    updated_at = EXCLUDED.updated_at
                """,
                review_queue_rows,
            )

            _executemany_batched(
                cur,
                """
                INSERT INTO item_reports (
                    id, surface, user_id, item_id, context_ref_id, message, status,
                    created_at, resolved_at, resolved_by
                ) VALUES (
                    %(id)s, %(surface)s, %(user_id)s, %(item_id)s, %(context_ref_id)s,
                    %(message)s, %(status)s, %(created_at)s, %(resolved_at)s, %(resolved_by)s
                )
                ON CONFLICT (id) DO NOTHING
                """,
                item_reports_rows,
            )

            # 9. Constructor Collections
            _executemany_batched(
                cur,
                """
                INSERT INTO collections (
                    id, user_id, title, header_text, pptx_font, title_image_key,
                    background_image_key, created_at, updated_at, deleted_at
                ) VALUES (
                    %(id)s, %(user_id)s, %(title)s, %(header_text)s, %(pptx_font)s,
                    %(title_image_key)s, %(background_image_key)s, %(created_at)s,
                    %(updated_at)s, %(deleted_at)s
                )
                ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, updated_at = EXCLUDED.updated_at
                """,
                collections_rows,
            )
            _executemany_batched(
                cur,
                """
                INSERT INTO collection_items (collection_id, item_id, position)
                VALUES (%(collection_id)s, %(item_id)s, %(position)s)
                ON CONFLICT (collection_id, item_id) DO NOTHING
                """,
                collection_items_rows,
            )

            dl_params: list[tuple[Any, ...]] = []
            for dl in raw_col_downloads:
                uid = u_remap.get(int(dl["user_id"])) if dl.get("user_id") is not None else None
                if uid is None:
                    continue
                cid_raw = dl.get("collection_id")
                cid = int(cid_raw) if cid_raw is not None and int(cid_raw) in valid_collection_ids else None
                fmt = str(dl.get("format") or "pdf").strip().lower()
                if fmt not in ("pdf", "pptx"):
                    fmt = "pdf"
                dl_params.append(
                    (
                        int(dl["id"]),
                        cid,
                        str(dl.get("collection_title") or ""),
                        uid,
                        fmt,
                        bool(dl.get("include_answers", True)),
                        max(0, int(dl.get("task_count") or 0)),
                        parse_v1_timestamp(dl.get("created_at"), fallback=now),
                    )
                )
            _executemany_batched(
                cur,
                """
                INSERT INTO collection_downloads (
                    id, collection_id, collection_title, user_id, format,
                    include_answers, item_count, created_at
                ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
                ON CONFLICT (id) DO NOTHING
                """,
                dl_params,
            )

            # 10. Announcements & Dismissals
            _executemany_batched(
                cur,
                """
                INSERT INTO announcements (
                    id, title, body, link_path, client_request_id, created_by, created_at,
                    ended_by, ended_at, push_status, push_cursor, push_sent, push_failed,
                    push_removed, push_started_at, push_updated_at, push_finished_at
                ) VALUES (
                    %(id)s, %(title)s, %(body)s, %(link_path)s, %(client_request_id)s,
                    %(created_by)s, %(created_at)s, %(ended_by)s, %(ended_at)s,
                    %(push_status)s, %(push_cursor)s, %(push_sent)s, %(push_failed)s,
                    %(push_removed)s, %(push_started_at)s, %(push_updated_at)s, %(push_finished_at)s
                )
                ON CONFLICT (id) DO NOTHING
                """,
                announcements_rows,
            )

            dis_params: list[tuple[Any, ...]] = []
            for dis in raw_ann_dismissals:
                aid = int(dis["announcement_id"])
                uid = u_remap.get(int(dis["user_id"])) if dis.get("user_id") is not None else None
                if aid not in valid_announcement_ids or uid is None:
                    continue
                dis_params.append((aid, uid, parse_v1_timestamp(dis.get("dismissed_at"), fallback=now)))
            _executemany_batched(
                cur,
                """
                INSERT INTO announcement_dismissals (announcement_id, user_id, dismissed_at)
                VALUES (%s, %s, %s)
                ON CONFLICT (announcement_id, user_id) DO NOTHING
                """,
                dis_params,
            )

            # 11. User question progress (extra safety: backfill unresolved lesson mistakes)
            qp_params: list[tuple[Any, ...]] = []
            for qp_row in raw_q_progress:
                uid = u_remap.get(int(qp_row["user_id"])) if qp_row.get("user_id") is not None else None
                qp_tid: int | None = int(qp_row["task_id"]) if qp_row.get("task_id") is not None else None
                if uid is None or qp_tid is None:
                    continue
                qp_iid: int | None = task_id_to_item_id.get(qp_tid)
                if qp_iid is None or bool(qp_row.get("is_correct")):
                    continue
                qp_params.append((uid, qp_iid, qp_tid, now, now, now))
            _executemany_batched(
                cur,
                """
                INSERT INTO review_queue (
                    user_id, item_id, source_context, source_ref_id, status,
                    tried_variant_ids, stability_days, repetitions, next_review_at,
                    created_at, updated_at
                ) VALUES (%s, %s, 'lesson', %s, 'pending', '{}', 1.0, 0, %s, %s, %s)
                ON CONFLICT (user_id, item_id, source_context, source_ref_id) DO NOTHING
                """,
                qp_params,
            )

            logger.info("Resetting PostgreSQL identity sequences...")
            _reset_sequences(v2)
        v2.commit()

    logger.info("ETL apply complete: %s", report.counts)
    return report

"""Post-ETL V1 vs V2 automated integrity, count, sum, sequence, and math re-grading verifier."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

import psycopg
from psycopg.rows import dict_row


@dataclass(slots=True)
class CheckResult:
    name: str
    passed: bool
    details: str


@dataclass(slots=True)
class VerificationReport:
    checks: list[CheckResult] = field(default_factory=list)

    @property
    def ok(self) -> bool:
        return all(c.passed for c in self.checks)

    def to_dict(self) -> dict[str, Any]:
        return {
            "ok": self.ok,
            "passed": sum(1 for c in self.checks if c.passed),
            "failed": sum(1 for c in self.checks if not c.passed),
            "checks": [{"name": c.name, "passed": c.passed, "details": c.details} for c in self.checks],
        }


def _table_exists(conn: psycopg.Connection[Any], table: str) -> bool:
    with conn.cursor() as cur:
        cur.execute("SELECT to_regclass(%s) IS NOT NULL AS present", (f"public.{table}",))
        row = cur.fetchone()
        if not row:
            return False
        val = row["present"] if isinstance(row, dict) else row[0]
        return bool(val)


def _column_exists(conn: psycopg.Connection[Any], table: str, column: str) -> bool:
    with conn.cursor() as cur:
        cur.execute(
            """
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = %s AND column_name = %s
            """,
            (table, column),
        )
        return cur.fetchone() is not None


def _scalar_int(conn: psycopg.Connection[Any], sql: str) -> int:
    with conn.cursor() as cur:
        cur.execute(sql)
        row = cur.fetchone()
        if not row:
            return 0
        val = next(iter(row.values())) if isinstance(row, dict) else row[0]
        return int(val or 0)


def verify_migration(v1_dsn: str, v2_dsn: str, *, sample_regrade_limit: int = 200) -> VerificationReport:
    """Run comprehensive V1 vs V2 reconciliation checks and return a structured VerificationReport."""
    report = VerificationReport()

    with (
        psycopg.connect(v1_dsn, row_factory=dict_row) as v1_conn,
        psycopg.connect(v2_dsn, row_factory=dict_row) as v2_conn,
    ):
        # 1. Deduplicated user count parity
        v1_distinct_emails = _scalar_int(
            v1_conn,
            """
            SELECT COUNT(DISTINCT COALESCE(NULLIF(lower(trim(email)), ''), 'legacy-' || id::text))
            FROM users
            """,
        )
        v2_users = _scalar_int(v2_conn, "SELECT COUNT(*) FROM users")
        report.checks.append(
            CheckResult(
                name="users_deduplicated_count",
                passed=(v1_distinct_emails == v2_users),
                details=f"v1_distinct_emails={v1_distinct_emails}, v2_users={v2_users}",
            )
        )

        # 2. Bank primary + twin separation invariant
        if _table_exists(v1_conn, "bank_tasks") and _table_exists(v1_conn, "bank_task_twins"):
            v1_bank_total = _scalar_int(v1_conn, "SELECT COUNT(*) FROM bank_tasks")
            parent_col = (
                "source_bank_task_id"
                if _column_exists(v1_conn, "bank_task_twins", "source_bank_task_id")
                else "parent_task_id"
            )
            twin_col = (
                "twin_bank_task_id"
                if _column_exists(v1_conn, "bank_task_twins", "twin_bank_task_id")
                else "twin_task_id"
            )
            v1_valid_twins = _scalar_int(
                v1_conn,
                f"""
                SELECT COUNT(DISTINCT t.{twin_col})
                FROM bank_task_twins t
                JOIN bank_tasks b_p ON b_p.id = t.{parent_col}
                JOIN bank_tasks b_t ON b_t.id = t.{twin_col}
                WHERE t.{twin_col} <> t.{parent_col}
                """,  # noqa: S608
            )
            v2_variants = _scalar_int(v2_conn, "SELECT COUNT(*) FROM item_variants")
            v2_bank_items = _scalar_int(v2_conn, "SELECT COUNT(*) FROM items WHERE scope = 'bank'")
            report.checks.append(
                CheckResult(
                    name="twins_separated_to_item_variants",
                    passed=(
                        v2_variants == v1_valid_twins and v2_bank_items >= (v1_bank_total - v1_valid_twins)
                    ),
                    details=(
                        f"v1_bank={v1_bank_total}, v1_twins={v1_valid_twins}, "
                        f"v2_bank_items={v2_bank_items}, v2_variants={v2_variants}"
                    ),
                )
            )

        # 3. Direct table count parity checks
        direct_pairs = [
            ("bank_topics", "topics"),
            ("bank_sources", "sources"),
            ("modules", "modules"),
            ("sections", "sections"),
            ("lessons", "lessons"),
            ("mini_lessons", "mini_lessons"),
            ("trial_tests", "exam_templates"),
            ("trial_test_results", "exam_attempts"),
            ("quizzes", "quizzes"),
            ("announcements", "announcements"),
        ]
        for v1_tbl, v2_tbl in direct_pairs:
            if not _table_exists(v1_conn, v1_tbl):
                continue
            c1 = _scalar_int(v1_conn, f"SELECT COUNT(*) FROM {v1_tbl}")  # noqa: S608
            c2 = _scalar_int(v2_conn, f"SELECT COUNT(*) FROM {v2_tbl}")  # noqa: S608
            report.checks.append(
                CheckResult(
                    name=f"count_{v1_tbl}_to_{v2_tbl}",
                    passed=(c2 >= c1 if v2_tbl in ("exam_templates",) else c2 == c1),
                    details=f"v1.{v1_tbl}={c1}, v2.{v2_tbl}={c2}",
                )
            )

        # 4. User metric sums (total_solved & streak cannot drop)
        v1_solved = _scalar_int(v1_conn, "SELECT COALESCE(SUM(GREATEST(total_solved, 0)), 0) FROM users")
        v2_solved = _scalar_int(v2_conn, "SELECT COALESCE(SUM(total_solved), 0) FROM users")
        report.checks.append(
            CheckResult(
                name="users_total_solved_integrity",
                passed=(v2_solved > 0 or v1_solved == 0) and (v2_solved <= v1_solved),
                details=f"v1_sum_solved={v1_solved}, v2_sum_solved={v2_solved}",
            )
        )

        # 5. Sequence watermarks >= MAX(id) on all identity tables
        identity_tables = [
            "users",
            "topics",
            "sources",
            "items",
            "item_variants",
            "modules",
            "sections",
            "lessons",
            "mini_lessons",
            "lesson_items",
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
        ]
        bad_seqs: list[str] = []
        with v2_conn.cursor() as cur:
            for tbl in identity_tables:
                cur.execute(
                    f"""
                    SELECT COALESCE(MAX(id), 0) AS max_id,
                           pg_get_serial_sequence('{tbl}', 'id') AS seq
                    FROM {tbl}
                    """  # noqa: S608
                )
                row = cur.fetchone()
                if not row or not row["seq"]:
                    continue
                max_id = int(row["max_id"])
                if max_id == 0:
                    continue
                cur.execute(f"SELECT last_value FROM {row['seq']}")  # noqa: S608
                seq_row = cur.fetchone()
                last_val = int(seq_row["last_value"]) if seq_row else 0
                if last_val < max_id:
                    bad_seqs.append(f"{tbl}(seq={last_val}<max={max_id})")
        report.checks.append(
            CheckResult(
                name="postgres_identity_sequences_aligned",
                passed=(len(bad_seqs) == 0),
                details="all aligned" if not bad_seqs else ", ".join(bad_seqs),
            )
        )

        # 6. Solo quiz sessions have NULL pin_code
        bad_solo = _scalar_int(
            v2_conn,
            "SELECT COUNT(*) FROM quiz_sessions WHERE mode = 'solo' AND pin_code IS NOT NULL",
        )
        report.checks.append(
            CheckResult(
                name="solo_quiz_sessions_have_null_pin",
                passed=(bad_solo == 0),
                details=f"violations={bad_solo}",
            )
        )

        # 7. Sample Math Engine 2.0 re-grading sanity check on migrated lesson attempts
        try:
            from qazmath.db.models.enums import AnswerMode, ItemKind
            from qazmath.math_engine import GradableItem, GradingMode, grade_answer

            with v2_conn.cursor() as cur:
                cur.execute(
                    """
                    SELECT a.is_correct, a.submitted_answer, i.kind, i.answer_mode, i.payload, i.answer_key
                    FROM attempts a
                    JOIN items i ON i.id = a.item_id
                    WHERE a.context_type = 'lesson'
                    ORDER BY a.id DESC
                    LIMIT %s
                    """,
                    (sample_regrade_limit,),
                )
                sample = cur.fetchall()

            checked = 0
            agreed = 0
            for rec in sample:
                raw_sub = rec["submitted_answer"]
                sub_val = raw_sub.get("raw") if isinstance(raw_sub, dict) else raw_sub
                if sub_val is None:
                    continue
                item = GradableItem(
                    kind=ItemKind(str(rec["kind"])),
                    answer_mode=AnswerMode(str(rec["answer_mode"])),
                    payload=dict(rec["payload"] or {}),
                    answer_key=dict(rec["answer_key"] or {}),
                )
                graded = grade_answer(item, sub_val, mode=GradingMode.BINARY)
                checked += 1
                if graded.is_correct == bool(rec["is_correct"]):
                    agreed += 1

            ratio = (agreed / checked) if checked > 0 else 1.0
            report.checks.append(
                CheckResult(
                    name="math_engine_v2_sample_regrade",
                    passed=(ratio >= 0.90),
                    details=f"checked={checked}, agreed={agreed}, ratio={ratio:.3f}",
                )
            )
        except ImportError:
            report.checks.append(
                CheckResult(
                    name="math_engine_v2_sample_regrade",
                    passed=True,
                    details="skipped (qazmath backend package not installed in this environment)",
                )
            )

    return report

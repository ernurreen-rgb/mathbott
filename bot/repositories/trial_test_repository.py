"""
Trial test repository (placement model with bank_tasks as content source).
"""
import storage as db_driver
import json
import logging
from typing import Optional, List, Dict, Any
from uuid import uuid4

from .base import BaseRepository
from utils.learning_progress import calculate_next_streak, insert_task_completion
from utils.trial_test_topic import pick_display_topic
from .bank.helpers import _is_missing_parent_column_error
from .bank_task_repository import BankTaskRepository
from .trial_folder_repository import TrialFolderMixin

logger = logging.getLogger(__name__)


class TrialTestRepository(TrialFolderMixin, BaseRepository):
    """Repository for trial test operations."""

    _cache_invalidate_prefix = "trial_tests:"

    _TRIAL_TASK_SELECT = """
        SELECT
            ttt.id,
            ttt.trial_test_id,
            ttt.bank_task_id,
            ttt.sort_order,
            ttt.created_by,
            ttt.created_at,
            ttt.updated_at,
            ttt.deleted_at,
            bt.text AS text,
            bt.answer AS answer,
            bt.question_type AS question_type,
            bt.answer_mode AS answer_mode,
            bt.accepted_answers AS accepted_answers,
            bt.text_scale AS text_scale,
            bt.options AS options,
            bt.subquestions AS subquestions,
            bt.image_filename AS image_filename,
            bt.solution_filename AS solution_filename,
            bt.difficulty AS bank_difficulty,
            bt.deleted_at AS bank_deleted_at
        FROM trial_test_tasks ttt
        LEFT JOIN bank_tasks bt ON bt.id = ttt.bank_task_id
    """

    @staticmethod
    def _to_json_or_none(value: Optional[Any]) -> Optional[str]:
        if value is None:
            return None
        if isinstance(value, str):
            return value
        return json.dumps(value)

    _calculate_next_streak = staticmethod(calculate_next_streak)

    async def _create_bank_task_for_inline(
        self,
        db: db_driver.Connection,
        *,
        text: str,
        answer: str,
        question_type: str,
        accepted_answers: Optional[List[str]],
        text_scale: str,
        options: Optional[List[Dict[str, Any]]],
        subquestions: Optional[List[Dict[str, Any]]],
        image_filename: Optional[str],
        solution_filename: Optional[str],
        created_by: Optional[int],
        difficulty: str = "B",
        answer_mode: str = "choices",
    ) -> int:
        bank_repo = BankTaskRepository(self.database_url, connection_pool=self.connection_pool)
        return await bank_repo._insert_bank_task(
            db,
            text=text or "",
            answer=answer or "",
            question_type=(question_type or "input").strip() or "input",
            difficulty=difficulty,
            answer_mode=answer_mode,
            accepted_answers=accepted_answers,
            text_scale=text_scale or "md",
            topics=[],
            options=options,
            subquestions=subquestions,
            image_filename=image_filename,
            solution_filename=solution_filename,
            created_by=created_by,
            source="trial_test_repository_create",
        )

    @staticmethod
    def _normalize_category(category: Optional[str]) -> str:
        return (category or "").strip() or "Жалпы"

    async def create_trial_test(
        self,
        title: str,
        description: Optional[str] = None,
        sort_order: int = 0,
        created_by: Optional[int] = None,
        expected_tasks_count: int = 40,
        category: str = "Жалпы",
        folder_id: Optional[int] = None,
        is_hidden: bool = False,
    ) -> Dict[str, Any]:
        async with self._write_transaction() as db:
            db.row_factory = db_driver.Row
            folder_id, category_val = await self._test_folder(db, folder_id, self._normalize_category(category))
            inserted = await db.execute(
                """
                INSERT INTO trial_tests (title, description, sort_order, expected_tasks_count, created_by, category, folder_id, is_hidden)
                VALUES (?, ?, ?, ?, ?, ?, ?, ? <> 0)
                """,
                (
                    title,
                    description,
                    sort_order,
                    max(1, int(expected_tasks_count or 40)),
                    created_by,
                    category_val,
                    folder_id,
                    bool(is_hidden),
                ),
            )
            async with db.execute("SELECT * FROM trial_tests WHERE id = ?", (inserted.lastrowid,)) as cursor:
                row = await cursor.fetchone()
                if not row:
                    return {}
                res = dict(row)
                res["category"] = self._normalize_category(res.get("category"))
                res["is_hidden"] = bool(res.get("is_hidden", False))
                return res

    async def get_trial_tests(
        self,
        category: Optional[str] = None,
        folder_id: Optional[int] = None,
        *,
        include_hidden: bool = False,
    ) -> List[Dict[str, Any]]:
        async with self._connection() as db:
            db.row_factory = db_driver.Row
            query = """
                SELECT t.*, COUNT(tt.id) AS task_count
                FROM trial_tests t
                LEFT JOIN trial_test_tasks tt
                  ON t.id = tt.trial_test_id
                 AND tt.deleted_at IS NULL
            """
            where_clauses = []
            params = []
            if not include_hidden:
                where_clauses.append("NOT COALESCE(t.is_hidden, FALSE)")
            category_filter = (category or "").strip()
            if folder_id is not None:
                where_clauses.append("t.folder_id = ?")
                params.append(folder_id)
            elif category_filter:
                where_clauses.append("COALESCE(NULLIF(TRIM(t.category), ''), 'Жалпы') = ?")
                params.append(category_filter)
            if where_clauses:
                query += " WHERE " + " AND ".join(where_clauses)
            query += """
                GROUP BY t.id
                ORDER BY t.sort_order ASC, t.created_at DESC
            """
            async with db.execute(query, params) as cursor:
                rows = await cursor.fetchall()
                results = []
                for row in rows:
                    item = dict(row)
                    item["category"] = self._normalize_category(item.get("category"))
                    item["is_hidden"] = bool(item.get("is_hidden", False))
                    results.append(item)
                return results

    async def get_trial_test_categories(self, *, include_hidden: bool = False) -> List[Dict[str, Any]]:
        async with self._connection() as db:
            db.row_factory = db_driver.Row
            where_sql = "" if include_hidden else "WHERE NOT COALESCE(is_hidden, FALSE)"
            async with db.execute(
                f"""
                SELECT
                    COALESCE(NULLIF(TRIM(category), ''), 'Жалпы') AS category,
                    COUNT(*) AS test_count,
                    MIN(COALESCE(sort_order, 0)) AS min_sort_order
                FROM trial_tests
                {where_sql}
                GROUP BY COALESCE(NULLIF(TRIM(category), ''), 'Жалпы')
                ORDER BY MIN(COALESCE(sort_order, 0)) ASC, category ASC
                """
            ) as cursor:
                rows = await cursor.fetchall()
                return [dict(row) for row in rows]

    async def get_trial_test_by_id(self, test_id: int) -> Optional[Dict[str, Any]]:
        async with self._connection() as db:
            db.row_factory = db_driver.Row
            async with db.execute("SELECT * FROM trial_tests WHERE id = ?", (test_id,)) as cursor:
                row = await cursor.fetchone()
                if not row:
                    return None
                item = dict(row)
                item["category"] = self._normalize_category(item.get("category"))
                item["is_hidden"] = bool(item.get("is_hidden", False))
                return item

    async def update_trial_test(
        self,
        test_id: int,
        title: Optional[str] = None,
        description: Optional[str] = None,
        sort_order: Optional[int] = None,
        expected_tasks_count: Optional[int] = None,
        category: Optional[str] = None,
        folder_id: Optional[int] = None,
        is_hidden: Optional[bool] = None,
    ) -> Optional[Dict[str, Any]]:
        async with self._write_transaction() as db:
            async with db.execute("SELECT id FROM trial_tests WHERE id = ?", (test_id,)) as cursor:
                if not await cursor.fetchone():
                    return None
            updates = []
            params = []
            if title is not None:
                updates.append("title = ?")
                params.append(title)
            if description is not None:
                updates.append("description = ?")
                params.append(description)
            if sort_order is not None:
                updates.append("sort_order = ?")
                params.append(sort_order)
            if expected_tasks_count is not None:
                updates.append("expected_tasks_count = ?")
                params.append(max(1, int(expected_tasks_count)))
            if category is not None or folder_id is not None:
                target_id, root_category = await self._test_folder(db, folder_id, self._normalize_category(category))
                updates.extend(["category = ?", "folder_id = ?"])
                params.extend([root_category, target_id])
            if is_hidden is not None:
                updates.append("is_hidden = (? <> 0)")
                params.append(bool(is_hidden))
            if not updates:
                db.row_factory = db_driver.Row
                async with db.execute("SELECT * FROM trial_tests WHERE id = ?", (test_id,)) as cursor:
                    row = dict(await cursor.fetchone())
                    row["category"] = self._normalize_category(row.get("category"))
                    row["is_hidden"] = bool(row.get("is_hidden", False))
                    return row

            updates.append("updated_at = mathbot_datetime('now')")
            params.append(test_id)
            await db.execute(f"UPDATE trial_tests SET {', '.join(updates)} WHERE id = ?", params)
        return await self.get_trial_test_by_id(test_id)

    async def delete_trial_test(self, test_id: int) -> bool:
        async with self._write_transaction() as db:
            await db.execute("DELETE FROM trial_tests WHERE id = ?", (test_id,))
            return True

    async def create_trial_test_task(
        self,
        trial_test_id: int,
        text: str,
        answer: str,
        question_type: str = "input",
        accepted_answers: Optional[List[str]] = None,
        text_scale: str = "md",
        options: Optional[List[Dict[str, str]]] = None,
        subquestions: Optional[List[Dict[str, Any]]] = None,
        image_filename: Optional[str] = None,
        solution_filename: Optional[str] = None,
        created_by: Optional[int] = None,
        sort_order: int = 0,
        bank_task_id: Optional[int] = None,
    ) -> Dict[str, Any]:
        """
        Create trial-test placement task atomically.
        If bank_task_id is omitted, create a versioned bank task inline first.
        """
        async with self._write_transaction(lock_key=f"trial_test:{trial_test_id}") as db:
            db.row_factory = db_driver.Row
            resolved_bank_task_id = bank_task_id
            if not resolved_bank_task_id:
                resolved_bank_task_id = await self._create_bank_task_for_inline(
                    db,
                    text=text,
                    answer=answer,
                    question_type=question_type,
                    accepted_answers=accepted_answers,
                    text_scale=text_scale,
                    options=options,
                    subquestions=subquestions,
                    image_filename=image_filename,
                    solution_filename=solution_filename,
                    created_by=created_by,
                    difficulty="B",
                )

            try:
                cursor = await db.execute(
                    """
                    INSERT INTO trial_test_tasks
                    (trial_test_id, bank_task_id, sort_order, created_by)
                    VALUES (?, ?, ?, ?)
                    """,
                    (trial_test_id, resolved_bank_task_id, sort_order, created_by),
                )
            except db_driver.IntegrityError:
                async with db.execute(
                    """
                    SELECT COALESCE(MAX(sort_order), -1)
                    FROM trial_test_tasks
                    WHERE trial_test_id = ? AND deleted_at IS NULL
                    """,
                    (trial_test_id,),
                ) as cursor_max:
                    max_row = await cursor_max.fetchone()
                next_sort = int(max_row[0]) + 1 if max_row and max_row[0] is not None else 0
                cursor = await db.execute(
                    """
                    INSERT INTO trial_test_tasks
                    (trial_test_id, bank_task_id, sort_order, created_by)
                    VALUES (?, ?, ?, ?)
                    """,
                    (trial_test_id, resolved_bank_task_id, next_sort, created_by),
                )
            task_id = int(cursor.lastrowid)

        task = await self.get_trial_test_task(task_id)
        return task or {}

    async def get_trial_test_task(self, task_id: int) -> Optional[Dict[str, Any]]:
        async with self._connection() as db:
            db.row_factory = db_driver.Row
            async with db.execute(
                f"{self._TRIAL_TASK_SELECT} WHERE ttt.id = ? AND ttt.deleted_at IS NULL",
                (task_id,),
            ) as cursor:
                row = await cursor.fetchone()
                return dict(row) if row else None

    async def update_trial_test_task(
        self,
        task_id: int,
        text: Optional[str] = None,
        answer: Optional[str] = None,
        question_type: Optional[str] = None,
        text_scale: Optional[str] = None,
        options: Optional[List[Dict[str, Any]]] = None,
        subquestions: Optional[List[Dict[str, Any]]] = None,
        sort_order: Optional[int] = None,
        image_filename: Optional[str] = None,
        solution_filename: Optional[str] = None,
        bank_task_id: Optional[int] = None,
    ) -> None:
        has_content_changes = any(
            val is not None
            for val in (
                text,
                answer,
                question_type,
                text_scale,
                options,
                subquestions,
                image_filename,
                solution_filename,
            )
        )
        lock_key = "bank_tasks" if has_content_changes else f"trial_task:{task_id}"
        async with self._write_transaction(lock_key=lock_key) as db:
            db.row_factory = db_driver.Row
            async with db.execute(
                "SELECT id, bank_task_id FROM trial_test_tasks WHERE id = ? AND deleted_at IS NULL",
                (task_id,),
            ) as cursor:
                placement = await cursor.fetchone()
            if not placement:
                return

            placement_updates: List[str] = []
            placement_params: List[Any] = []
            if sort_order is not None:
                placement_updates.append("sort_order = ?")
                placement_params.append(sort_order)
            if bank_task_id is not None:
                placement_updates.append("bank_task_id = ?")
                placement_params.append(int(bank_task_id))
            if placement_updates:
                placement_updates.append("updated_at = mathbot_datetime('now')")
                placement_params.append(task_id)
                await db.execute(
                    f"UPDATE trial_test_tasks SET {', '.join(placement_updates)} WHERE id = ?",
                    placement_params,
                )

            effective_bank_task_id = bank_task_id if bank_task_id is not None else placement["bank_task_id"]
            if effective_bank_task_id and has_content_changes:
                bank_repo = BankTaskRepository(self.database_url, connection_pool=self.connection_pool)
                await bank_repo._update_task_on_conn(
                    db,
                    task_id=int(effective_bank_task_id),
                    text=text,
                    answer=answer,
                    question_type=question_type,
                    text_scale=text_scale,
                    options=options if options is not None else None,
                    subquestions=subquestions if subquestions is not None else None,
                    image_filename=image_filename,
                    solution_filename=solution_filename,
                    source="trial_test_repository_update",
                )

    async def remove_task_from_trial_test(self, trial_test_id: int, task_id: int) -> bool:
        async with self._write_transaction(lock_key=f"trial_test:{trial_test_id}") as db:
            await db.execute(
                """
                UPDATE trial_test_tasks
                SET deleted_at = mathbot_datetime('now'), updated_at = mathbot_datetime('now')
                WHERE trial_test_id = ? AND id = ? AND deleted_at IS NULL
                """,
                (trial_test_id, task_id),
            )
            return True

    async def _attach_display_topics(self, db: db_driver.Connection, items: List[Dict[str, Any]]) -> None:
        bank_task_ids = list(
            dict.fromkeys(
                int(row["bank_task_id"])
                for row in items
                if row.get("bank_task_id") is not None
            )
        )
        if not bank_task_ids:
            for row in items:
                row["topic"] = None
            return

        topics_by_bank_id: Dict[int, List[Dict[str, Any]]] = {}
        parent_by_id: Dict[int, Optional[int]] = {}
        has_parent_col = True

        chunk_size = 500
        for start in range(0, len(bank_task_ids), chunk_size):
            chunk = bank_task_ids[start : start + chunk_size]
            placeholders = ",".join(["?"] * len(chunk))
            topic_rows = []
            if has_parent_col:
                try:
                    async with db.execute(
                        f"""
                        SELECT m.bank_task_id, t.id, t.name, t.name_norm, t.parent_id
                        FROM bank_task_topic_map m
                        JOIN bank_topics t ON t.id = m.topic_id
                        WHERE m.bank_task_id IN ({placeholders})
                        ORDER BY t.id ASC
                        """,
                        tuple(chunk),
                    ) as cursor:
                        topic_rows = await cursor.fetchall()
                except Exception as exc:
                    if not _is_missing_parent_column_error(exc):
                        raise
                    rollback = getattr(db, "rollback", None)
                    if callable(rollback):
                        await rollback()
                    has_parent_col = False
            if not has_parent_col:
                async with db.execute(
                    f"""
                    SELECT m.bank_task_id, t.id, t.name, t.name_norm
                    FROM bank_task_topic_map m
                    JOIN bank_topics t ON t.id = m.topic_id
                    WHERE m.bank_task_id IN ({placeholders})
                    ORDER BY t.id ASC
                    """,
                    tuple(chunk),
                ) as cursor:
                    topic_rows = await cursor.fetchall()

            for trow in topic_rows:
                bt_id = int(trow[0])
                tid = int(trow[1])
                tname = str(trow[2] or "").strip()
                tnorm = str(trow[3] or "").strip().lower() or " ".join(tname.split()).lower()
                pid = int(trow[4]) if (has_parent_col and trow[4] is not None) else None
                if not tname:
                    continue
                parent_by_id[tid] = pid
                topics_by_bank_id.setdefault(bt_id, []).append(
                    {"id": tid, "name": tname, "name_norm": tnorm, "parent_id": pid}
                )

        if has_parent_col:
            missing = {pid for pid in parent_by_id.values() if pid is not None and pid not in parent_by_id}
            hops = 0
            while missing and hops < 16:
                hops += 1
                batch = list(missing)
                missing = set()
                placeholders = ",".join(["?"] * len(batch))
                async with db.execute(
                    f"SELECT id, parent_id FROM bank_topics WHERE id IN ({placeholders})",
                    tuple(batch),
                ) as cursor:
                    anc_rows = await cursor.fetchall()
                for arow in anc_rows:
                    aid = int(arow[0])
                    apid = int(arow[1]) if arow[1] is not None else None
                    parent_by_id[aid] = apid
                    if apid is not None and apid not in parent_by_id:
                        missing.add(apid)

        for row in items:
            bt_id = row.get("bank_task_id")
            if bt_id is None:
                row["topic"] = None
                continue
            row["topic"] = pick_display_topic(topics_by_bank_id.get(int(bt_id), []), parent_by_id)

    async def get_trial_test_tasks(self, trial_test_id: int) -> List[Dict[str, Any]]:
        async with self._connection() as db:
            db.row_factory = db_driver.Row
            async with db.execute(
                f"{self._TRIAL_TASK_SELECT} "
                "WHERE ttt.trial_test_id = ? AND ttt.deleted_at IS NULL "
                "  AND ttt.bank_task_id IS NOT NULL AND bt.id IS NOT NULL AND bt.deleted_at IS NULL "
                "ORDER BY ttt.sort_order, ttt.id",
                (trial_test_id,),
            ) as cursor:
                rows = await cursor.fetchall()
                items = [dict(row) for row in rows]
            await self._attach_display_topics(db, items)
            return items

    async def upsert_trial_test_slot(
        self,
        trial_test_id: int,
        slot_index: int,
        *,
        bank_task_id: Optional[int],
        created_by: Optional[int],
    ) -> Dict[str, Any]:
        """
        Upsert one slot placement by sort_order atomically under trial-test write lock.
        slot_index is 1-based in API; stored sort_order is 0-based.
        """
        sort_order = max(0, int(slot_index) - 1)
        async with self._write_transaction(lock_key=f"trial_test:{trial_test_id}") as db:
            db.row_factory = db_driver.Row
            async with db.execute(
                """
                SELECT id FROM trial_test_tasks
                WHERE trial_test_id = ? AND sort_order = ? AND deleted_at IS NULL
                LIMIT 1
                """,
                (trial_test_id, sort_order),
            ) as cursor:
                existing = await cursor.fetchone()

            if existing:
                task_id = int(existing["id"])
                await db.execute(
                    """
                    UPDATE trial_test_tasks
                    SET bank_task_id = ?, created_by = COALESCE(created_by, ?), updated_at = mathbot_datetime('now')
                    WHERE id = ?
                    """,
                    (bank_task_id, created_by, task_id),
                )
            else:
                cursor = await db.execute(
                    """
                    INSERT INTO trial_test_tasks (trial_test_id, bank_task_id, sort_order, created_by)
                    VALUES (?, ?, ?, ?)
                    """,
                    (trial_test_id, bank_task_id, sort_order, created_by),
                )
                task_id = int(cursor.lastrowid)

        task = await self.get_trial_test_task(task_id)
        return task or {}

    async def clear_trial_test_slot(self, trial_test_id: int, slot_index: int) -> int:
        """Soft-delete active placement in slot (1-based index)."""
        sort_order = max(0, int(slot_index) - 1)
        async with self._write_transaction(lock_key=f"trial_test:{trial_test_id}") as db:
            cursor = await db.execute(
                """
                UPDATE trial_test_tasks
                SET deleted_at = mathbot_datetime('now'), updated_at = mathbot_datetime('now')
                WHERE trial_test_id = ? AND sort_order = ? AND deleted_at IS NULL
                """,
                (trial_test_id, sort_order),
            )
            return int(cursor.rowcount or 0)

    async def submit_trial_test_attempt(
        self,
        *,
        user_id: int,
        trial_test_id: int,
        score: int,
        total: int,
        percentage: float,
        answers: Dict[int, Dict[str, Any]],
        completions: List[Dict[str, Any]],
        should_update_streak: bool,
        delete_draft: bool = True,
        attempt_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Persist a trial-test submit in one transaction under a per-user advisory write lock."""
        normalized_attempt_id = attempt_id or uuid4().hex

        async with self._write_transaction(lock_key=f"user:{user_id}") as db:
            db.row_factory = db_driver.Row
            async with db.execute(
                """SELECT * FROM trial_test_results
                   WHERE user_id = ? AND trial_test_id = ?
                     AND submit_mode = 'solo' AND attempt_id = ?""",
                (user_id, trial_test_id, normalized_attempt_id),
            ) as saved_cursor:
                saved = await saved_cursor.fetchone()
            if saved:
                return {"result": dict(saved), "recorded_any": False,
                        "streak_milestone": None, "streak_updated": False, "reused": True}

            # Tasks whose correct_answer was already revealed in an earlier attempt of this
            # trial test must not award global completions, total_solved, streak or achievements
            # on subsequent retake attempts.
            async with db.execute(
                """SELECT answers FROM trial_test_results
                   WHERE user_id = ? AND trial_test_id = ?""",
                (user_id, trial_test_id),
            ) as prior_cursor:
                prior_rows = await prior_cursor.fetchall()

            revealed_task_ids: set[int] = set()
            for prior_row in prior_rows:
                raw_prior = prior_row["answers"] if hasattr(prior_row, "keys") else prior_row[0]
                try:
                    parsed_prior = json.loads(raw_prior) if isinstance(raw_prior, str) else (raw_prior or {})
                except Exception:
                    parsed_prior = {}
                if isinstance(parsed_prior, dict):
                    for tid_key, item in parsed_prior.items():
                        if isinstance(item, dict) and item.get("correct_answer") is not None:
                            try:
                                revealed_task_ids.add(int(tid_key))
                            except (TypeError, ValueError):
                                pass

            answers_json = json.dumps(answers)
            cursor = await db.execute(
                """
                INSERT INTO trial_test_results
                (user_id, trial_test_id, score, total, percentage, answers, submit_mode, attempt_id)
                VALUES (?, ?, ?, ?, ?, ?, 'solo', ?)
                """,
                (user_id, trial_test_id, score, total, percentage, answers_json,
                 normalized_attempt_id),
            )
            result_id = int(cursor.lastrowid)

            eligible_completions = [
                completion
                for completion in completions
                if int(completion.get("source_ref_id") or 0) not in revealed_task_ids
            ]
            recorded_any = False
            recorded_count = 0
            for completion in eligible_completions:
                if await insert_task_completion(db, user_id=user_id, **completion):
                    recorded_any = True
                    recorded_count += 1

            if recorded_count > 0:
                await db.execute(
                    """
                    UPDATE users SET
                        total_solved = total_solved + ?,
                        last_active = mathbot_datetime('now')
                    WHERE id = ?
                    """,
                    (recorded_count, user_id),
                )

            effective_should_update_streak = bool(
                should_update_streak
                and any(
                    int(task_id) not in revealed_task_ids
                    for task_id, item in answers.items()
                    if isinstance(item, dict) and (item.get("score") or 0) > 0
                )
            )
            streak_milestone = None
            if effective_should_update_streak:
                async with db.execute(
                    "SELECT streak, last_streak_date FROM users WHERE id = ?",
                    (user_id,),
                ) as cursor_user:
                    user_row = await cursor_user.fetchone()

                if user_row:
                    current_streak = int(user_row["streak"] or 0)
                    new_streak, streak_date = self._calculate_next_streak(
                        current_streak,
                        user_row["last_streak_date"],
                    )
                    await db.execute(
                        "UPDATE users SET streak = ?, last_streak_date = ? WHERE id = ?",
                        (new_streak, streak_date, user_id),
                    )
                    if new_streak > current_streak and new_streak in (7, 30, 100):
                        streak_milestone = new_streak

            if delete_draft:
                await db.execute(
                    "DELETE FROM trial_test_drafts WHERE user_id = ? AND trial_test_id = ?",
                    (user_id, trial_test_id),
                )

            async with db.execute(
                "SELECT * FROM trial_test_results WHERE id = ?",
                (result_id,),
            ) as cursor_result:
                result_row = await cursor_result.fetchone()

            return {
                "result": dict(result_row) if result_row else {"id": result_id},
                "recorded_any": recorded_any,
                "streak_milestone": streak_milestone,
                "streak_updated": effective_should_update_streak,
            }

    async def get_user_trial_test_results(self, user_id: int, trial_test_id: Optional[int] = None) -> List[Dict[str, Any]]:
        async with self._connection() as db:
            db.row_factory = db_driver.Row
            if trial_test_id:
                async with db.execute(
                    """
                    SELECT * FROM trial_test_results
                    WHERE user_id = ? AND trial_test_id = ?
                    ORDER BY completed_at DESC, id DESC
                    """,
                    (user_id, trial_test_id),
                ) as cursor:
                    rows = await cursor.fetchall()
                    return [dict(row) for row in rows]
            async with db.execute(
                """
                SELECT * FROM trial_test_results
                WHERE user_id = ?
                ORDER BY completed_at DESC, id DESC
                """,
                (user_id,),
            ) as cursor:
                rows = await cursor.fetchall()
                return [dict(row) for row in rows]

    async def get_trial_test_draft(self, user_id: int, trial_test_id: int) -> Optional[Dict[str, Any]]:
        async with self._connection() as db:
            db.row_factory = db_driver.Row
            async with db.execute(
                """
                SELECT answers, current_task_index FROM trial_test_drafts
                WHERE user_id = ? AND trial_test_id = ?
                """,
                (user_id, trial_test_id),
            ) as cursor:
                row = await cursor.fetchone()
                return dict(row) if row else None

    async def upsert_trial_test_draft(
        self,
        user_id: int,
        trial_test_id: int,
        answers: Dict[int, str],
        current_task_index: int,
    ) -> None:
        async with self._write_transaction(lock_key=f"user:{user_id}") as db:
            answers_json = json.dumps({str(k): v for k, v in answers.items()})
            await db.execute(
                """
                INSERT INTO trial_test_drafts (user_id, trial_test_id, answers, current_task_index, updated_at)
                VALUES (?, ?, ?, ?, mathbot_datetime('now'))
                ON CONFLICT(user_id, trial_test_id) DO UPDATE SET
                  answers = excluded.answers,
                  current_task_index = excluded.current_task_index,
                  updated_at = mathbot_datetime('now')
                """,
                (user_id, trial_test_id, answers_json, current_task_index),
            )

    async def get_user_trial_test_draft_ids(self, user_id: int) -> List[int]:
        async with self._connection() as db:
            async with db.execute(
                "SELECT trial_test_id FROM trial_test_drafts WHERE user_id = ?",
                (user_id,),
            ) as cursor:
                rows = await cursor.fetchall()
                return [int(row[0]) for row in rows]

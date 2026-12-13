"""
Task repository for module task placements (linked to bank_tasks).
"""
import json
import logging
from typing import Optional, Dict, Any, List

import storage as db_driver

from .base import BaseRepository
from .bank_task_repository import BankTaskRepository
from utils.validation import is_task_answer_correct

logger = logging.getLogger(__name__)


def _difficulty_to_bank_code(value: Any) -> str:
    try:
        n = int(value)
    except Exception:
        return "B"
    if n <= 1:
        return "A"
    if n >= 3:
        return "C"
    return "B"


class TaskRepository(BaseRepository):
    """Repository for module task placement operations."""

    _TASK_SELECT = """
        SELECT
            t.id,
            t.section_id,
            t.mini_lesson_id,
            t.bank_task_id,
            t.task_type,
            t.sort_order,
            t.created_by,
            t.created_at,
            t.updated_at,
            t.deleted_at,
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
            bt.difficulty AS difficulty,
            bt.deleted_at AS bank_deleted_at
        FROM tasks t
        LEFT JOIN bank_tasks bt ON bt.id = t.bank_task_id
    """

    @staticmethod
    def _parse_json_field(value: Any) -> Any:
        if value is None:
            return None
        if isinstance(value, (list, dict)):
            return value
        if isinstance(value, str):
            try:
                return json.loads(value)
            except Exception:
                return None
        return None

    async def _create_bank_task(
        self,
        db: db_driver.Connection,
        *,
        text: str,
        answer: str,
        question_type: str,
        accepted_answers: Optional[List[str]],
        text_scale: str,
        options: Optional[Any],
        subquestions: Optional[Any],
        image_filename: Optional[str],
        solution_filename: Optional[str],
        created_by: Optional[int],
        difficulty_code: str = "B",
        answer_mode: str = "choices",
    ) -> int:
        parsed_options = self._parse_json_field(options) if isinstance(options, str) else options
        parsed_subquestions = self._parse_json_field(subquestions) if isinstance(subquestions, str) else subquestions
        bank_repo = BankTaskRepository(self.database_url, connection_pool=self.connection_pool)
        return await bank_repo._insert_bank_task(
            db,
            text=text or "",
            answer=answer or "",
            question_type=(question_type or "input").strip() or "input",
            difficulty=difficulty_code,
            answer_mode=answer_mode,
            accepted_answers=accepted_answers,
            text_scale=text_scale or "md",
            topics=[],
            options=parsed_options,
            subquestions=parsed_subquestions,
            image_filename=image_filename,
            solution_filename=solution_filename,
            created_by=created_by,
            source="task_repository_create",
        )

    async def get_task_by_id(
        self, task_id: int, *, conn: Optional[db_driver.Connection] = None,
    ) -> Optional[Dict[str, Any]]:
        """Read joined content, borrowing a caller's connection without committing or closing it."""
        if conn is None:
            async with self._connection() as db:
                return await self.get_task_by_id(task_id, conn=db)
        conn.row_factory = db_driver.Row
        async with conn.execute(
            f"{self._TASK_SELECT} WHERE t.id = ?", (task_id,),
        ) as cursor:
            row = await cursor.fetchone()
            return dict(row) if row else None

    async def create_task(
        self,
        text: str,
        answer: str,
        created_by: int,
        image_filename: Optional[str] = None,
        solution_filename: Optional[str] = None,
        difficulty: int = 1,
        section_id: Optional[int] = None,
        mini_lesson_id: Optional[int] = None,
        question_type: str = "input",
        accepted_answers: Optional[List[str]] = None,
        text_scale: str = "md",
        options: Optional[Any] = None,
        subquestions: Optional[Any] = None,
        task_type: str = "standard",
        sort_order: int = 0,
        bank_task_id: Optional[int] = None,
    ) -> Dict[str, Any]:
        """Create a task placement atomically. If bank_task_id is missing, create a versioned bank task first."""
        async with self._write_transaction(lock_key="bank_tasks") as db:
            db.row_factory = db_driver.Row
            resolved_bank_task_id = bank_task_id
            if not resolved_bank_task_id:
                resolved_bank_task_id = await self._create_bank_task(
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
                    difficulty_code=_difficulty_to_bank_code(difficulty),
                )

            cursor = await db.execute(
                """
                INSERT INTO tasks
                (section_id, mini_lesson_id, bank_task_id, task_type, sort_order, created_by)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (
                    section_id,
                    mini_lesson_id,
                    resolved_bank_task_id,
                    task_type or "standard",
                    sort_order,
                    created_by,
                ),
            )
            task_id = int(cursor.lastrowid)

        task = await self.get_task_by_id(task_id)
        return task or {}

    async def update_task(
        self,
        task_id: int,
        text: Optional[str] = None,
        answer: Optional[str] = None,
        question_type: Optional[str] = None,
        accepted_answers: Optional[List[str]] = None,
        text_scale: Optional[str] = None,
        options: Optional[Any] = None,
        subquestions: Optional[Any] = None,
        image_filename: Optional[str] = None,
        solution_filename: Optional[str] = None,
        task_type: Optional[str] = None,
        sort_order: Optional[int] = None,
        bank_task_id: Optional[int] = None,
    ) -> None:
        """Atomically update placement fields and (when supplied) linked bank task content."""
        has_content_changes = any(
            val is not None
            for val in (
                text,
                answer,
                question_type,
                accepted_answers,
                text_scale,
                options,
                subquestions,
                image_filename,
                solution_filename,
            )
        )
        lock_key = "bank_tasks" if has_content_changes else "cms_tasks"
        async with self._write_transaction(lock_key=lock_key) as db:
            db.row_factory = db_driver.Row
            async with db.execute(
                "SELECT id, bank_task_id FROM tasks WHERE id = ?",
                (task_id,),
            ) as cursor:
                task_row = await cursor.fetchone()
            if not task_row:
                return

            placement_updates: List[str] = []
            placement_params: List[Any] = []
            if task_type is not None:
                placement_updates.append("task_type = ?")
                placement_params.append(task_type)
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
                    f"UPDATE tasks SET {', '.join(placement_updates)} WHERE id = ?",
                    placement_params,
                )

            effective_bank_task_id = bank_task_id if bank_task_id is not None else task_row["bank_task_id"]
            if effective_bank_task_id and has_content_changes:
                parsed_options = options
                if isinstance(options, str):
                    try:
                        parsed_options = json.loads(options) if options.strip() else []
                    except Exception:
                        parsed_options = None

                parsed_subquestions = subquestions
                if isinstance(subquestions, str):
                    try:
                        parsed_subquestions = json.loads(subquestions) if subquestions.strip() else []
                    except Exception:
                        parsed_subquestions = None

                bank_repo = BankTaskRepository(self.database_url, connection_pool=self.connection_pool)
                await bank_repo._update_task_on_conn(
                    db,
                    task_id=int(effective_bank_task_id),
                    text=text,
                    answer=answer,
                    question_type=question_type,
                    accepted_answers=accepted_answers,
                    text_scale=text_scale,
                    options=parsed_options if options is not None else None,
                    subquestions=parsed_subquestions if subquestions is not None else None,
                    image_filename=image_filename,
                    solution_filename=solution_filename,
                    source="task_repository_update",
                )

    async def reorder_tasks_in_mini_lesson(self, mini_lesson_id: int, task_ids: List[int]) -> int:
        """Atomically update sort_order for tasks belonging to the specified mini-lesson."""
        if not task_ids:
            return 0
        updated = 0
        async with self._write_transaction() as db:
            for order, task_id in enumerate(task_ids):
                async with db.execute(
                    """
                    UPDATE tasks
                    SET sort_order = ?, updated_at = mathbot_datetime('now')
                    WHERE id = ? AND mini_lesson_id = ? AND deleted_at IS NULL
                    """,
                    (order, task_id, mini_lesson_id),
                ) as cursor:
                    updated += max(0, int(cursor.rowcount or 0))
        return updated

    async def get_tasks_by_creator(
        self,
        creator_id: int,
        include_deleted: bool = False,
        limit: int = 50,
        offset: int = 0,
    ) -> List[Dict[str, Any]]:
        """Get placement tasks created by a user."""
        async with self._connection() as db:
            db.row_factory = db_driver.Row
            where = "t.created_by = ?"
            if not include_deleted:
                where += " AND t.deleted_at IS NULL"
            query = (
                f"{self._TASK_SELECT} "
                f"WHERE {where} "
                "ORDER BY t.id DESC LIMIT ? OFFSET ?"
            )
            async with db.execute(query, (creator_id, limit, offset)) as cursor:
                rows = await cursor.fetchall()
                return [dict(row) for row in rows]

    async def get_tasks_count_by_creator(self, creator_id: int, include_deleted: bool = False) -> int:
        async with self._connection() as db:
            where = "created_by = ?"
            if not include_deleted:
                where += " AND deleted_at IS NULL"
            async with db.execute(
                f"SELECT COUNT(*) FROM tasks WHERE {where}",
                (creator_id,),
            ) as cursor:
                row = await cursor.fetchone()
                return int(row[0]) if row else 0

    async def get_deleted_tasks_by_creator(self, creator_id: int) -> List[Dict[str, Any]]:
        """Get soft-deleted placements for a creator."""
        async with self._connection() as db:
            db.row_factory = db_driver.Row
            async with db.execute(
                f"{self._TASK_SELECT} "
                "WHERE t.created_by = ? AND t.deleted_at IS NOT NULL "
                "ORDER BY t.deleted_at DESC",
                (creator_id,),
            ) as cursor:
                rows = await cursor.fetchall()
                return [dict(row) for row in rows]

    async def soft_delete_task(self, task_id: int) -> None:
        async with self._write_transaction(lock_key="cms_tasks") as db:
            await db.execute(
                "UPDATE tasks SET deleted_at = mathbot_datetime('now'), updated_at = mathbot_datetime('now') WHERE id = ?",
                (task_id,),
            )

    async def restore_task(self, task_id: int) -> bool:
        async with self._write_transaction(lock_key="cms_tasks") as db:
            cursor = await db.execute(
                """
                UPDATE tasks
                SET deleted_at = NULL, updated_at = mathbot_datetime('now')
                WHERE id = ?
                  AND bank_task_id IS NOT NULL
                  AND EXISTS (
                      SELECT 1 FROM bank_tasks bt
                      WHERE bt.id = tasks.bank_task_id AND bt.deleted_at IS NULL
                  )
                """,
                (task_id,),
            )
            return bool(cursor.rowcount)

    async def cleanup_old_deleted_tasks(self, days: int = 10) -> int:
        """Delete placement tasks that stayed in trash longer than N days."""
        async with self._write_transaction(lock_key="cms_tasks") as db:
            cursor = await db.execute(
                """
                DELETE FROM tasks
                WHERE deleted_at IS NOT NULL
                  AND deleted_at < mathbot_datetime('now', '-' || ? || ' days')
                """,
                (days,),
            )
            return int(cursor.rowcount or 0)

    async def empty_trash(self, creator_id: Optional[int] = None) -> int:
        async with self._write_transaction(lock_key="cms_tasks") as db:
            if creator_id is not None:
                cursor = await db.execute(
                    "DELETE FROM tasks WHERE deleted_at IS NOT NULL AND created_by = ?",
                    (creator_id,),
                )
            else:
                cursor = await db.execute(
                    "DELETE FROM tasks WHERE deleted_at IS NOT NULL"
                )
            return int(cursor.rowcount or 0)

    async def get_tasks_by_section(self, section_id: int) -> List[Dict[str, Any]]:
        async with self._connection() as db:
            db.row_factory = db_driver.Row
            async with db.execute(
                f"{self._TASK_SELECT} "
                "WHERE t.section_id = ? AND t.deleted_at IS NULL "
                "  AND t.bank_task_id IS NOT NULL AND bt.id IS NOT NULL AND bt.deleted_at IS NULL "
                "ORDER BY t.sort_order, t.id",
                (section_id,),
            ) as cursor:
                rows = await cursor.fetchall()
                return [dict(row) for row in rows]

    async def get_tasks_by_mini_lesson(self, mini_lesson_id: int) -> List[Dict[str, Any]]:
        async with self._connection() as db:
            db.row_factory = db_driver.Row
            async with db.execute(
                f"{self._TASK_SELECT} "
                "WHERE t.mini_lesson_id = ? AND t.deleted_at IS NULL "
                "  AND t.bank_task_id IS NOT NULL AND bt.id IS NOT NULL AND bt.deleted_at IS NULL "
                "ORDER BY t.sort_order, t.id",
                (mini_lesson_id,),
            ) as cursor:
                rows = await cursor.fetchall()
                return [dict(row) for row in rows]

    async def get_tasks_by_mini_lessons(self, mini_lesson_ids: List[int]) -> Dict[int, List[Dict[str, Any]]]:
        """get_tasks_by_mini_lesson for several mini-lessons in one query, keyed by mini-lesson."""
        tasks: Dict[int, List[Dict[str, Any]]] = {int(mini_id): [] for mini_id in mini_lesson_ids}
        if not mini_lesson_ids:
            return tasks
        placeholders = ",".join("?" * len(mini_lesson_ids))
        async with self._connection() as db:
            db.row_factory = db_driver.Row
            async with db.execute(
                f"{self._TASK_SELECT} "
                f"WHERE t.mini_lesson_id IN ({placeholders}) AND t.deleted_at IS NULL "
                "  AND t.bank_task_id IS NOT NULL AND bt.id IS NOT NULL AND bt.deleted_at IS NULL "
                "ORDER BY t.mini_lesson_id, t.sort_order, t.id",
                tuple(mini_lesson_ids),
            ) as cursor:
                for row in await cursor.fetchall():
                    task = dict(row)
                    tasks[int(task["mini_lesson_id"])].append(task)
        return tasks

    async def check_answer(self, task_id: int, user_answer: str) -> bool:
        task = await self.get_task_by_id(task_id)
        if not task:
            return False
        return is_task_answer_correct(task, user_answer)

    async def get_task_questions(self, task_id: int) -> List[Dict[str, Any]]:
        """
        Legacy helper.
        For bank-only mode we interpret list-like options payload as question list.
        """
        task = await self.get_task_by_id(task_id)
        if not task:
            return []
        options = self._parse_json_field(task.get("options"))
        if isinstance(options, list):
            return [q for q in options if isinstance(q, dict)]
        return []

    async def check_task_question_answer(self, task_id: int, question_index: int, user_answer: str) -> bool:
        questions = await self.get_task_questions(task_id)
        if question_index < 0 or question_index >= len(questions):
            return False
        question = questions[question_index]
        correct_answer = str(question.get("answer", "")).strip()
        return user_answer.strip().lower() == correct_answer.lower()

    async def reset_task_id_counter(self) -> bool:
        """Restart the tasks id sequence, only when the table is empty."""
        # Same lock as create_task, so no placement can be inserted between the count and the restart.
        async with self._write_transaction(lock_key="bank_tasks") as db:
            async with db.execute("SELECT COUNT(*) FROM tasks") as cursor:
                row = await cursor.fetchone()
                count = int(row[0]) if row else 0
            if count > 0:
                return False
            await db.execute("ALTER TABLE tasks ALTER COLUMN id RESTART WITH 1")
            return True

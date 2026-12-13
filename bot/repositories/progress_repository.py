"""
Progress repository for user progress tracking
"""
import storage as db_driver
import json
import logging
from datetime import datetime
from typing import Dict, Any, List, Optional
from .base import BaseRepository

logger = logging.getLogger(__name__)


def _normalize_activity_ts(value: Any) -> Optional[str]:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value.strftime("%Y-%m-%d %H:%M:%S")
    cleaned = str(value).strip()
    return cleaned or None


def _max_activity_ts(left: Optional[str], right: Optional[str]) -> Optional[str]:
    if not left:
        return right
    if not right:
        return left
    return left if left >= right else right


class ProgressRepository(BaseRepository):
    """Repository for user progress operations"""
    
    async def update_task_progress(self, user_id: int, task_id: int, status: str = "completed"):
        """Atomically update or create user progress for a task, preserving initial completed_at."""
        async with self._write_transaction() as db:
            await db.execute(
                """
                INSERT INTO user_progress (user_id, task_id, status, completed_at)
                VALUES (?, ?, ?, CASE WHEN ? = 'completed' THEN mathbot_datetime('now') ELSE NULL END)
                ON CONFLICT(user_id, task_id) DO UPDATE SET
                    status = excluded.status,
                    completed_at = CASE
                        WHEN excluded.status = 'completed'
                            THEN COALESCE(user_progress.completed_at, mathbot_datetime('now'))
                        ELSE user_progress.completed_at
                    END,
                    updated_at = mathbot_datetime('now')
                """,
                (user_id, task_id, status, status),
            )

    async def get_user_progress_for_mini_lesson(self, user_id: int, mini_lesson_id: int) -> Dict[int, str]:
        """Get progress for all tasks in a mini-lesson (task_id -> status)."""
        async with self._connection() as db:
            async with db.execute(
                """SELECT task_id, status FROM user_progress
                   WHERE user_id = ? AND task_id IN (
                       SELECT id FROM tasks WHERE mini_lesson_id = ? AND deleted_at IS NULL
                   )""",
                (user_id, mini_lesson_id),
            ) as cursor:
                rows = await cursor.fetchall()
                return {row[0]: row[1] for row in rows}

    async def calculate_mini_lesson_completion(self, user_id: int, mini_lesson_id: int) -> Dict[str, Any]:
        """Calculate mini-lesson completion (based on tasks)."""
        async with self._connection() as db:
            async with db.execute(
                """
                SELECT
                    COUNT(t.id) AS total,
                    SUM(CASE WHEN up.status = 'completed' THEN 1 ELSE 0 END) AS completed_count
                FROM tasks t
                LEFT JOIN user_progress up
                    ON up.task_id = t.id AND up.user_id = ?
                WHERE t.mini_lesson_id = ? AND t.deleted_at IS NULL
                """,
                (user_id, mini_lesson_id),
            ) as cursor:
                row = await cursor.fetchone()
                total = int((row[0] or 0) if row else 0)
                completed_count = int((row[1] or 0) if row else 0)

        all_completed = total > 0 and completed_count == total
        return {
            "completed": all_completed,
            "total": total,
            "completed_count": completed_count,
            "progress": completed_count / total if total else 0.0,
        }

    async def get_user_progress_for_mini_lessons(self, user_id: int, mini_lesson_ids: List[int]) -> Dict[int, str]:
        """get_user_progress_for_mini_lesson for several mini-lessons in one query (task_id -> status)."""
        if not mini_lesson_ids:
            return {}
        placeholders = ",".join("?" * len(mini_lesson_ids))
        async with self._connection() as db:
            async with db.execute(
                f"""SELECT task_id, status FROM user_progress
                    WHERE user_id = ? AND task_id IN (
                        SELECT id FROM tasks WHERE mini_lesson_id IN ({placeholders}) AND deleted_at IS NULL
                    )""",
                (user_id, *mini_lesson_ids),
            ) as cursor:
                return {row[0]: row[1] for row in await cursor.fetchall()}

    async def calculate_lesson_page_progress(self, user_id: int, lesson_id: int, mini_lessons: List[Dict[str, Any]]):
        """For the lesson page: calculate_lesson_completion, and calculate_mini_lesson_completion for each of
        the lesson's mini-lessons, from the one grouped query the lesson needs anyway."""
        lesson_progress, counts_by_mini = await self._lesson_completion(user_id, lesson_id, mini_lessons)
        minis: Dict[int, Dict[str, Any]] = {}
        for ml in mini_lessons:
            counts = counts_by_mini.get(int(ml["id"]), {"total": 0, "completed_count": 0})
            total, completed_count = counts["total"], counts["completed_count"]
            minis[int(ml["id"])] = {
                "completed": total > 0 and completed_count == total,
                "total": total,
                "completed_count": completed_count,
                "progress": completed_count / total if total else 0.0,
            }
        return lesson_progress, minis

    async def calculate_lesson_completion(self, user_id: int, lesson_id: int, curriculum_repo) -> Dict[str, Any]:
        """Calculate lesson completion across non-empty mini-lessons (pure read; matches StatisticsRepository)."""
        mini_lessons = await curriculum_repo.get_mini_lessons_by_lesson(lesson_id)
        lesson_progress, _counts = await self._lesson_completion(user_id, lesson_id, mini_lessons)
        return lesson_progress

    async def _lesson_completion(self, user_id: int, lesson_id: int, mini_lessons: List[Dict[str, Any]]):
        """Lesson progress and the per-mini-lesson task counts it is made of."""
        if not mini_lessons:
            return {"completed": False, "total_mini_lessons": 0, "completed_mini_lessons": 0, "progress": 0.0}, {}

        counts_by_mini: Dict[int, Dict[str, int]] = {}
        async with self._connection() as db:
            async with db.execute(
                """
                SELECT
                    ml.id AS mini_id,
                    COUNT(t.id) AS total,
                    SUM(CASE WHEN up.status = 'completed' THEN 1 ELSE 0 END) AS completed_count
                FROM mini_lessons ml
                LEFT JOIN tasks t
                    ON t.mini_lesson_id = ml.id AND t.deleted_at IS NULL
                LEFT JOIN user_progress up
                    ON up.task_id = t.id AND up.user_id = ?
                WHERE ml.lesson_id = ?
                GROUP BY ml.id
                """,
                (user_id, lesson_id),
            ) as cursor:
                rows = await cursor.fetchall()
                for r in rows:
                    mini_id = int(r[0])
                    total = int(r[1] or 0)
                    completed_count = int(r[2] or 0)
                    counts_by_mini[mini_id] = {"total": total, "completed_count": completed_count}

        active_minis = [
            ml for ml in mini_lessons
            if counts_by_mini.get(int(ml["id"]), {}).get("total", 0) > 0
        ]
        if not active_minis:
            return {"completed": False, "total_mini_lessons": 0, "completed_mini_lessons": 0, "progress": 0.0}, counts_by_mini

        completed_mini = 0
        for ml in active_minis:
            c = counts_by_mini[int(ml["id"])]
            if c["completed_count"] == c["total"]:
                completed_mini += 1

        total_active = len(active_minis)
        return {
            "completed": completed_mini == total_active,
            "total_mini_lessons": total_active,
            "completed_mini_lessons": completed_mini,
            "progress": completed_mini / total_active,
        }, counts_by_mini

    async def calculate_section_completion(self, user_id: int, section_id: int) -> Dict[str, Any]:
        """Calculate section completion status - optimized with single query"""
        EXPECTED_LESSONS_PER_SECTION = 10
        
        async with self._connection() as db:
            db.row_factory = db_driver.Row
            
            async with db.execute(
                "SELECT COUNT(*) as count FROM lessons WHERE section_id = ?",
                (section_id,)
            ) as cursor:
                lessons_count = (await cursor.fetchone())[0]
            
            if lessons_count > 0:
                async with db.execute(
                    """
                    SELECT
                        l.id AS lesson_id,
                        COUNT(DISTINCT CASE
                            WHEN ml.id IS NOT NULL AND
                                 EXISTS (SELECT 1 FROM tasks active_task WHERE active_task.mini_lesson_id = ml.id AND active_task.deleted_at IS NULL)
                            THEN ml.id
                            ELSE NULL
                        END) AS total_mini_lessons,
                        COUNT(DISTINCT CASE 
                            WHEN ml.id IS NOT NULL AND
                                 EXISTS (SELECT 1 FROM tasks active_task WHERE active_task.mini_lesson_id = ml.id AND active_task.deleted_at IS NULL) AND
                                 (SELECT COUNT(*) FROM tasks t2 
                                  WHERE t2.mini_lesson_id = ml.id AND t2.deleted_at IS NULL) = 
                                 (SELECT COUNT(*) FROM user_progress up2 
                                  JOIN tasks t3 ON t3.id = up2.task_id 
                                  WHERE up2.user_id = ? AND t3.mini_lesson_id = ml.id AND t3.deleted_at IS NULL AND up2.status = 'completed')
                            THEN ml.id 
                            ELSE NULL 
                        END) AS completed_mini_lessons
                    FROM lessons l
                    LEFT JOIN mini_lessons ml ON ml.lesson_id = l.id
                    WHERE l.section_id = ?
                    GROUP BY l.id
                    """,
                    (user_id, section_id),
                ) as cursor:
                    rows = await cursor.fetchall()
                    completed_lessons = 0
                    total_lessons = len(rows)
                    
                    for row in rows:
                        total_mini = int(row[1] or 0)
                        completed_mini = int(row[2] or 0)
                        if total_mini > 0 and completed_mini == total_mini:
                            completed_lessons += 1
                
                all_completed = completed_lessons == total_lessons
                progress = completed_lessons / total_lessons if total_lessons else 0.0
                
                return {
                    "completed": all_completed,
                    "total": total_lessons,
                    "completed_count": completed_lessons,
                    "progress": progress,
                    "total_lessons": total_lessons,
                    "completed_lessons": completed_lessons,
                }

        async with self._connection() as db:
            db.row_factory = db_driver.Row
            
            async with db.execute(
                "SELECT COUNT(*) as count FROM tasks WHERE section_id = ? AND deleted_at IS NULL",
                (section_id,)
            ) as cursor:
                tasks_count = (await cursor.fetchone())[0]
            
            if tasks_count == 0:
                return {
                    "completed": False,
                    "total": EXPECTED_LESSONS_PER_SECTION,
                    "completed_count": 0,
                    "progress": 0.0,
                    "total_lessons": EXPECTED_LESSONS_PER_SECTION,
                    "completed_lessons": 0,
                }
            
            async with db.execute(
                """
                SELECT 
                    COUNT(*) as total,
                    SUM(CASE WHEN up.status = 'completed' THEN 1 ELSE 0 END) as completed_count
                FROM tasks t
                LEFT JOIN user_progress up ON up.task_id = t.id AND up.user_id = ?
                WHERE t.section_id = ? AND t.deleted_at IS NULL
                """,
                (user_id, section_id),
            ) as cursor:
                row = await cursor.fetchone()
                total = int(row[0] or 0)
                completed_count = int(row[1] or 0)
            
            all_completed = completed_count == total
            return {
                "completed": all_completed,
                "total": total,
                "completed_count": completed_count,
                "progress": completed_count / total if total else 0.0
            }

    async def calculate_module_page_progress(self, user_id: int, module_id: int) -> Dict[str, Dict[int, Dict[str, Any]]]:
        """Progress of every mini-lesson, lesson and section of a module, for the module page.

        One query instead of one per item; the results equal calculate_mini_lesson_completion,
        calculate_lesson_completion and calculate_section_completion (tests/test_module_page.py).
        Call it after missing default mini-lessons exist, as calculate_lesson_completion creates them.
        """
        async with self._connection() as db:
            async with db.execute(
                """
                SELECT s.id, l.id, ml.id,
                       COUNT(t.id),
                       COUNT(t.id) FILTER (WHERE up.status = 'completed')
                FROM sections s
                LEFT JOIN lessons l ON l.section_id = s.id
                LEFT JOIN mini_lessons ml ON ml.lesson_id = l.id
                LEFT JOIN tasks t ON t.mini_lesson_id = ml.id AND t.deleted_at IS NULL
                LEFT JOIN user_progress up ON up.task_id = t.id AND up.user_id = ?
                WHERE s.module_id = ?
                GROUP BY s.id, l.id, ml.id
                """,
                (user_id, module_id),
            ) as cursor:
                rows = await cursor.fetchall()

        minis: Dict[int, Dict[str, Any]] = {}
        lesson_minis: Dict[int, List[bool]] = {}
        section_lessons: Dict[int, List[int]] = {}
        for section_id, lesson_id, mini_id, total, completed_count in rows:
            section_lessons.setdefault(int(section_id), [])
            if lesson_id is None:
                continue
            if int(lesson_id) not in section_lessons[int(section_id)]:
                section_lessons[int(section_id)].append(int(lesson_id))
            lesson_minis.setdefault(int(lesson_id), [])
            if mini_id is None:
                continue
            total, completed_count = int(total or 0), int(completed_count or 0)
            done = total > 0 and completed_count == total
            minis[int(mini_id)] = {
                "completed": done,
                "total": total,
                "completed_count": completed_count,
                "progress": completed_count / total if total else 0.0,
            }
            if total > 0:
                lesson_minis[int(lesson_id)].append(done)

        lessons: Dict[int, Dict[str, Any]] = {}
        for lesson_id, done_flags in lesson_minis.items():
            if not done_flags:
                lessons[lesson_id] = {"completed": False, "total_mini_lessons": 0, "completed_mini_lessons": 0, "progress": 0.0}
                continue
            completed_mini = sum(done_flags)
            lessons[lesson_id] = {
                "completed": completed_mini == len(done_flags),
                "total_mini_lessons": len(done_flags),
                "completed_mini_lessons": completed_mini,
                "progress": completed_mini / len(done_flags),
            }

        sections: Dict[int, Dict[str, Any]] = {}
        for section_id, lesson_ids in section_lessons.items():
            if not lesson_ids:
                # A section without lessons is scored on its legacy section tasks; rare, so as before.
                sections[section_id] = await self.calculate_section_completion(user_id, section_id)
                continue
            completed_lessons = sum(
                1 for lesson_id in lesson_ids
                if lessons[lesson_id]["total_mini_lessons"] > 0 and lessons[lesson_id]["completed"]
            )
            total_lessons = len(lesson_ids)
            sections[section_id] = {
                "completed": completed_lessons == total_lessons,
                "total": total_lessons,
                "completed_count": completed_lessons,
                "progress": completed_lessons / total_lessons if total_lessons else 0.0,
                "total_lessons": total_lessons,
                "completed_lessons": completed_lessons,
            }
        return {"minis": minis, "lessons": lessons, "sections": sections}

    async def calculate_modules_map_progress(
        self,
        user_id: int,
        sections_by_module: Dict[int, List[Dict[str, Any]]],
    ) -> tuple[Dict[int, Dict[str, Any]], Dict[int, Dict[str, Any]]]:
        """Compute module and section completion maps for all modules in 1-2 batched queries (H-28)."""
        EXPECTED_LESSONS_PER_SECTION = 10
        all_section_ids = [
            int(section["id"])
            for sections in sections_by_module.values()
            for section in sections
        ]
        if not all_section_ids:
            module_map = {
                int(mid): {
                    "completed": False,
                    "total_sections": 0,
                    "completed_sections": 0,
                    "progress": 0.0,
                    "last_activity_at": None,
                    "last_solution_id": None,
                }
                for mid in sections_by_module
            }
            return module_map, {}

        placeholders = ",".join("?" * len(all_section_ids))
        activity_subquery = """
            SELECT task_id,
                   MAX(created_at) AS last_at,
                   MAX(sol_id) AS last_id
            FROM (
                SELECT task_id, created_at, id AS sol_id
                FROM solutions
                WHERE user_id = ?
                UNION ALL
                SELECT task_id, created_at, CAST(NULL AS BIGINT) AS sol_id
                FROM module_review_attempts
                WHERE user_id = ?
            ) act
            GROUP BY task_id
        """
        section_last_activity: Dict[int, Optional[str]] = {}
        section_last_solution_id: Dict[int, int] = {}
        async with self._connection() as db:
            async with db.execute(
                f"""
                SELECT s.id, l.id, ml.id,
                       COUNT(t.id),
                       COUNT(t.id) FILTER (WHERE up.status = 'completed'),
                       MAX(COALESCE(up.updated_at, up.completed_at)),
                       MAX(act.last_at),
                       MAX(act.last_id)
                FROM sections s
                LEFT JOIN lessons l ON l.section_id = s.id
                LEFT JOIN mini_lessons ml ON ml.lesson_id = l.id
                LEFT JOIN tasks t ON t.mini_lesson_id = ml.id AND t.deleted_at IS NULL
                LEFT JOIN user_progress up ON up.task_id = t.id AND up.user_id = ?
                LEFT JOIN ({activity_subquery}) act ON act.task_id = t.id
                WHERE s.id IN ({placeholders})
                GROUP BY s.id, l.id, ml.id
                """,
                (user_id, user_id, user_id, *all_section_ids),
            ) as cursor:
                rows = await cursor.fetchall()

        section_lessons: Dict[int, set[int]] = {sid: set() for sid in all_section_ids}
        lesson_minis: Dict[int, List[bool]] = {}
        for row in rows:
            section_id, lesson_id, mini_id, total, completed_count = row[:5]
            up_last_at = row[5] if len(row) > 5 else None
            sol_last_at = row[6] if len(row) > 6 else None
            sol_last_id = row[7] if len(row) > 7 else None
            sid = int(section_id)
            for ts_raw in (up_last_at, sol_last_at):
                ts_val = _normalize_activity_ts(ts_raw)
                if ts_val:
                    section_last_activity[sid] = _max_activity_ts(section_last_activity.get(sid), ts_val)
            if sol_last_id is not None:
                sol_id = int(sol_last_id)
                prev_sol = section_last_solution_id.get(sid)
                if prev_sol is None or sol_id > prev_sol:
                    section_last_solution_id[sid] = sol_id
            if lesson_id is None:
                continue
            lid = int(lesson_id)
            section_lessons[sid].add(lid)
            lesson_minis.setdefault(lid, [])
            if mini_id is None:
                continue
            total_i, completed_i = int(total or 0), int(completed_count or 0)
            if total_i > 0:
                lesson_minis[lid].append(completed_i == total_i)

        lesson_done: Dict[int, bool] = {
            lid: (bool(flags) and all(flags))
            for lid, flags in lesson_minis.items()
        }

        legacy_section_ids = [sid for sid in all_section_ids if not section_lessons[sid]]
        legacy_counts: Dict[int, tuple[int, int]] = {}
        if legacy_section_ids:
            leg_placeholders = ",".join("?" * len(legacy_section_ids))
            async with self._connection() as db:
                async with db.execute(
                    f"""
                    SELECT t.section_id,
                           COUNT(t.id) AS total,
                           COUNT(t.id) FILTER (WHERE up.status = 'completed') AS completed_count,
                           MAX(COALESCE(up.updated_at, up.completed_at)) AS up_last_at,
                           MAX(act.last_at) AS sol_last_at,
                           MAX(act.last_id) AS sol_last_id
                    FROM tasks t
                    LEFT JOIN user_progress up ON up.task_id = t.id AND up.user_id = ?
                    LEFT JOIN ({activity_subquery}) act ON act.task_id = t.id
                    WHERE t.section_id IN ({leg_placeholders}) AND t.deleted_at IS NULL
                    GROUP BY t.section_id
                    """,
                    (user_id, user_id, user_id, *legacy_section_ids),
                ) as cursor:
                    for r in await cursor.fetchall():
                        leg_sid = int(r[0])
                        legacy_counts[leg_sid] = (int(r[1] or 0), int(r[2] or 0))
                        for idx_ts in (3, 4):
                            if len(r) > idx_ts:
                                leg_ts = _normalize_activity_ts(r[idx_ts])
                                if leg_ts:
                                    section_last_activity[leg_sid] = _max_activity_ts(
                                        section_last_activity.get(leg_sid), leg_ts
                                    )
                        if len(r) > 5 and r[5] is not None:
                            sol_id = int(r[5])
                            prev_sol = section_last_solution_id.get(leg_sid)
                            if prev_sol is None or sol_id > prev_sol:
                                section_last_solution_id[leg_sid] = sol_id

        section_progress_map: Dict[int, Dict[str, Any]] = {}
        for sid in all_section_ids:
            lids = section_lessons[sid]
            if lids:
                total_lessons = len(lids)
                completed_lessons = sum(1 for lid in lids if lesson_done.get(lid, False))
                section_progress_map[sid] = {
                    "completed": completed_lessons == total_lessons,
                    "total": total_lessons,
                    "completed_count": completed_lessons,
                    "progress": completed_lessons / total_lessons if total_lessons else 0.0,
                    "total_lessons": total_lessons,
                    "completed_lessons": completed_lessons,
                }
            else:
                total_tasks, completed_tasks = legacy_counts.get(sid, (0, 0))
                if total_tasks == 0:
                    section_progress_map[sid] = {
                        "completed": False,
                        "total": EXPECTED_LESSONS_PER_SECTION,
                        "completed_count": 0,
                        "progress": 0.0,
                        "total_lessons": EXPECTED_LESSONS_PER_SECTION,
                        "completed_lessons": 0,
                    }
                else:
                    section_progress_map[sid] = {
                        "completed": completed_tasks == total_tasks,
                        "total": total_tasks,
                        "completed_count": completed_tasks,
                        "progress": completed_tasks / total_tasks,
                    }

        module_progress_map: Dict[int, Dict[str, Any]] = {}
        for raw_module_id, sections in sections_by_module.items():
            mid = int(raw_module_id)
            if not sections:
                module_progress_map[mid] = {
                    "completed": False,
                    "total_sections": 0,
                    "completed_sections": 0,
                    "progress": 0.0,
                    "last_activity_at": None,
                    "last_solution_id": None,
                }
                continue
            total_lessons = 0
            completed_lessons = 0
            completed_sections = 0
            module_last_activity: Optional[str] = None
            module_last_solution_id: Optional[int] = None
            for section in sections:
                sec_id = int(section["id"])
                module_last_activity = _max_activity_ts(module_last_activity, section_last_activity.get(sec_id))
                sec_sol_id = section_last_solution_id.get(sec_id)
                if sec_sol_id is not None and (module_last_solution_id is None or sec_sol_id > module_last_solution_id):
                    module_last_solution_id = sec_sol_id
                lids = section_lessons.get(sec_id, set())
                if not lids:
                    continue
                sec_total = len(lids)
                sec_done = sum(1 for lid in lids if lesson_done.get(lid, False))
                total_lessons += sec_total
                completed_lessons += sec_done
                if sec_total > 0 and sec_done == sec_total:
                    completed_sections += 1
            module_progress_map[mid] = {
                "completed": completed_lessons >= total_lessons and total_lessons > 0,
                "total_sections": len(sections),
                "completed_sections": completed_sections,
                "total_lessons": total_lessons,
                "completed_lessons": completed_lessons,
                "progress": completed_lessons / total_lessons if total_lessons > 0 else 0.0,
                "last_activity_at": module_last_activity,
                "last_solution_id": module_last_solution_id,
            }
        return module_progress_map, section_progress_map

    async def calculate_module_completion(self, user_id: int, module_id: int, curriculum_repo) -> Dict[str, Any]:
        """Calculate module completion status"""
        sections = await curriculum_repo.get_sections_by_module(module_id)
        if not sections:
            return {"completed": False, "total_sections": 0, "completed_sections": 0, "progress": 0.0}

        sections_sorted = sorted(sections, key=lambda s: (s.get("sort_order", 0), s["id"]))

        total_lessons = 0
        completed_lessons = 0
        completed_sections = 0

        section_ids = [s["id"] for s in sections_sorted]
        if not section_ids:
            return {"completed": False, "total_sections": 0, "completed_sections": 0, "progress": 0.0}
        
        async with self._connection() as db:
            db.row_factory = db_driver.Row
            
            placeholders = ','.join('?' * len(section_ids))
            async with db.execute(
                f"""
                SELECT 
                    l.id AS lesson_id,
                    l.section_id,
                    l.sort_order,
                    l.lesson_number,
                    COUNT(DISTINCT CASE
                        WHEN ml.id IS NOT NULL AND
                             EXISTS (SELECT 1 FROM tasks active_task WHERE active_task.mini_lesson_id = ml.id AND active_task.deleted_at IS NULL)
                        THEN ml.id
                        ELSE NULL
                    END) AS total_mini_lessons,
                    COUNT(DISTINCT CASE 
                        WHEN ml.id IS NOT NULL AND
                                 EXISTS (SELECT 1 FROM tasks active_task WHERE active_task.mini_lesson_id = ml.id AND active_task.deleted_at IS NULL) AND
                             (SELECT COUNT(*) FROM tasks t2 
                              WHERE t2.mini_lesson_id = ml.id AND t2.deleted_at IS NULL) = 
                             (SELECT COUNT(*) FROM user_progress up2 
                              JOIN tasks t3 ON t3.id = up2.task_id 
                              WHERE up2.user_id = ? AND t3.mini_lesson_id = ml.id AND t3.deleted_at IS NULL AND up2.status = 'completed')
                        THEN ml.id 
                        ELSE NULL 
                    END) AS completed_mini_lessons
                FROM lessons l
                LEFT JOIN mini_lessons ml ON ml.lesson_id = l.id
                WHERE l.section_id IN ({placeholders})
                GROUP BY l.id, l.section_id, l.sort_order, l.lesson_number
                ORDER BY l.section_id, l.sort_order, l.lesson_number, l.id
                """,
                (user_id, *section_ids),
            ) as cursor:
                lesson_rows = await cursor.fetchall()
        
        lessons_by_section: Dict[int, List[Dict]] = {}
        for row in lesson_rows:
            section_id = row["section_id"]
            if section_id not in lessons_by_section:
                lessons_by_section[section_id] = []
            lessons_by_section[section_id].append({
                "id": row["lesson_id"],
                "sort_order": row["sort_order"],
                "lesson_number": row["lesson_number"],
                "total_mini_lessons": int(row["total_mini_lessons"] or 0),
                "completed_mini_lessons": int(row["completed_mini_lessons"] or 0),
            })
        
        for section in sections_sorted:
            section_id = section["id"]
            lessons = lessons_by_section.get(section_id, [])
            
            if not lessons:
                continue

            lessons_sorted = sorted(lessons, key=lambda l: (l.get("sort_order", 0), l.get("lesson_number", 0), l["id"]))
            
            section_total_lessons = len(lessons_sorted)
            total_lessons += section_total_lessons
            
            section_completed_lessons = sum(
                1 for lesson in lessons_sorted
                if lesson["total_mini_lessons"] > 0
                and lesson["completed_mini_lessons"] == lesson["total_mini_lessons"]
            )
            completed_lessons += section_completed_lessons
            if section_total_lessons > 0 and section_completed_lessons == section_total_lessons:
                completed_sections += 1

        progress_percentage = completed_lessons / total_lessons if total_lessons > 0 else 0.0
        all_completed = completed_lessons >= total_lessons and total_lessons > 0

        return {
            "completed": all_completed,
            "total_sections": len(sections_sorted),
            "completed_sections": completed_sections,
            "total_lessons": total_lessons,
            "completed_lessons": completed_lessons,
            "progress": progress_percentage,
        }

    async def get_task_questions(self, task_id: int) -> List[Dict[str, Any]]:
        """Get legacy question-list payload for a placement task."""
        async with self._connection() as db:
            db.row_factory = db_driver.Row
            async with db.execute(
                """
                SELECT bt.options
                FROM tasks t
                LEFT JOIN bank_tasks bt ON bt.id = t.bank_task_id
                WHERE t.id = ?
                """,
                (task_id,),
            ) as cursor:
                row = await cursor.fetchone()
                if not row or not row[0]:
                    return []
                try:
                    payload = json.loads(row[0]) if isinstance(row[0], str) else row[0]
                    if isinstance(payload, list) and payload and isinstance(payload[0], dict):
                        if "answer" in payload[0]:
                            return payload
                    return []
                except (json.JSONDecodeError, TypeError):
                    return []

    async def check_task_question_answer(self, task_id: int, question_index: int, user_answer: str) -> bool:
        """Check if answer for a specific question in a task is correct using the math grading engine."""
        from utils.validation import is_task_answer_correct

        questions = await self.get_task_questions(task_id)
        if question_index < 0 or question_index >= len(questions):
            return False

        question = questions[question_index]
        return is_task_answer_correct(
            {
                "question_type": question.get("question_type") or "input",
                "answer": question.get("answer", ""),
                "accepted_answers": question.get("accepted_answers"),
                "options": question.get("options"),
            },
            user_answer,
        )

    async def record_task_question_progress(self, user_id: int, task_id: int, question_index: int, is_correct: bool):
        """Atomically record user progress for a question in a task."""
        async with self._write_transaction() as db:
            await db.execute(
                """
                INSERT INTO user_task_question_progress (user_id, task_id, question_index, is_correct)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(user_id, task_id, question_index) DO UPDATE SET
                    is_correct = excluded.is_correct,
                    completed_at = mathbot_datetime('now')
                """,
                (user_id, task_id, question_index, 1 if is_correct else 0),
            )

    async def get_user_task_question_progress(self, user_id: int, task_id: int) -> Dict[int, bool]:
        """Get user progress for all questions in a task (returns dict: question_index -> is_correct)"""
        async with self._connection() as db:
            async with db.execute(
                """SELECT question_index, is_correct FROM user_task_question_progress 
                   WHERE user_id = ? AND task_id = ?""",
                (user_id, task_id)
            ) as cursor:
                rows = await cursor.fetchall()
                return {row[0]: bool(row[1]) for row in rows}

    async def check_if_task_all_questions_completed(self, user_id: int, task_id: int) -> bool:
        """Check if all questions in a task are completed correctly"""
        questions = await self.get_task_questions(task_id)
        if not questions:
            return False
        progress = await self.get_user_task_question_progress(user_id, task_id)
        if len(progress) < len(questions):
            return False
        for i in range(len(questions)):
            if i not in progress or not progress[i]:
                return False
        return True

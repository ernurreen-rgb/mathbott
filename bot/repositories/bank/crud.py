"""
Core CRUD, listing, export, usage and trial-test copy.
"""
from typing import Optional, List, Dict, Any
import json
import storage as db_driver
from utils.validation import normalize_accepted_answers, normalize_answer_mode

from .helpers import (
    _TAXONOMY_TABLES,
    _is_missing_parent_column_error,
    fetch_sources_for_task_safe,
    fetch_sources_map_safe,
    with_snapshot_sources,
)
from .twins import IS_TWIN_SQL, NOT_DRAFT_TWIN_SQL, NOT_TWIN_SQL
from .versions import BankTaskVersionConflictError


class BankTopicHierarchyError(ValueError):
    """Raised when a topic parent assignment is invalid (missing parent or cycle)."""

# Quantitative comparison tasks ("Количественные характеристики" / "Сандық сипаттамаларын")
# stay in the bank for modules, trial tests and admin, but are hidden from the task constructor.
NOT_QUANTITATIVE_COMPARISON_SQL = """(
    NOT (bt.text LIKE '%[[A]]%' AND bt.text LIKE '%[[B]]%')
    AND LOWER(bt.text COLLATE "pg_c_utf8") NOT LIKE '%сандық сипаттама%'
    AND LOWER(bt.text COLLATE "pg_c_utf8") NOT LIKE '%количественн%характеристик%'
    AND NOT EXISTS (
        SELECT 1
        FROM bank_task_topic_map qm
        JOIN bank_topics qt ON qt.id = qm.topic_id
        WHERE qm.bank_task_id = bt.id
          AND (
              qt.name_norm LIKE '%сандық сипаттама%'
              OR qt.name_norm LIKE '%количественн%характеристик%'
          )
    )
    AND NOT EXISTS (
        SELECT 1
        FROM bank_task_source_map qsm
        JOIN bank_sources qs ON qs.id = qsm.source_id
        WHERE qsm.bank_task_id = bt.id
          AND (
              qs.name_norm LIKE '%сандық сипаттама%'
              OR qs.name_norm LIKE '%количественн%характеристик%'
          )
    )
)"""


_QUANT_CTES_SQL = """WITH quant_topic_ids AS MATERIALIZED (
    SELECT id FROM bank_topics
    WHERE name_norm LIKE '%сандық сипаттама%' OR name_norm LIKE '%количественн%характеристик%'
),
quant_source_ids AS MATERIALIZED (
    SELECT id FROM bank_sources
    WHERE name_norm LIKE '%сандық сипаттама%' OR name_norm LIKE '%количественн%характеристик%'
)
"""

_NOT_QUANT_WITH_CTES_SQL = """(
    NOT (bt.text LIKE '%[[A]]%' AND bt.text LIKE '%[[B]]%')
    AND LOWER(bt.text COLLATE "pg_c_utf8") NOT LIKE '%сандық сипаттама%'
    AND LOWER(bt.text COLLATE "pg_c_utf8") NOT LIKE '%количественн%характеристик%'
    AND NOT EXISTS (
        SELECT 1
        FROM bank_task_topic_map qm
        WHERE qm.bank_task_id = bt.id
          AND qm.topic_id IN (SELECT id FROM quant_topic_ids)
    )
    AND NOT EXISTS (
        SELECT 1
        FROM bank_task_source_map qsm
        WHERE qsm.bank_task_id = bt.id
          AND qsm.source_id IN (SELECT id FROM quant_source_ids)
    )
)"""


class BankTaskCrudMixin:
    async def list_tasks(
        self,
        include_deleted: bool = False,
        search: Optional[str] = None,
        difficulty: Optional[str] = None,
        topics: Optional[List[str]] = None,
        exclude_topics: Optional[List[str]] = None,
        sources: Optional[List[str]] = None,
        limit: int = 20,
        offset: int = 0,
        question_type: Optional[str] = None,
        usage: str = "all",
        has_topics: Optional[bool] = None,
        has_sources: Optional[bool] = None,
        has_image: Optional[bool] = None,
        topic_match: str = "any",
        sort: str = "newest",
        twins: str = "exclude",
        exclude_quantitative_comparison: bool = False,
        source_match: str = "any",
    ) -> Dict[str, Any]:
        async with self._connection() as db:
            db.row_factory = db_driver.Row
            where = ["bt.deleted_at IS NOT NULL" if include_deleted else "bt.deleted_at IS NULL"]
            params: List[Any] = []
            if twins == "exclude":
                where.append(NOT_TWIN_SQL)
            elif twins == "only":
                where.append(IS_TWIN_SQL)
            if exclude_quantitative_comparison:
                where.append(NOT_QUANTITATIVE_COMPARISON_SQL)

            cleaned_search = (search or "").strip().lower()
            if cleaned_search:
                search_id = cleaned_search.lstrip("#")
                if search_id.isascii() and search_id.isdigit() and len(search_id) <= 15:
                    where.append("(bt.id = ? OR LOWER(bt.text COLLATE \"pg_c_utf8\") LIKE ? ESCAPE '\\')")
                    params.extend([int(search_id), self._contains_like_pattern(cleaned_search)])
                else:
                    where.append("LOWER(bt.text COLLATE \"pg_c_utf8\") LIKE ? ESCAPE '\\'")
                    params.append(self._contains_like_pattern(cleaned_search))

            if difficulty:
                where.append("bt.difficulty = ?")
                params.append(difficulty)

            if question_type:
                where.append("bt.question_type = ?")
                params.append(question_type)

            if usage in {"used", "unused"}:
                usage_clause = """(
                    EXISTS (SELECT 1 FROM tasks p WHERE p.bank_task_id = bt.id AND p.deleted_at IS NULL)
                    OR EXISTS (SELECT 1 FROM trial_test_tasks p WHERE p.bank_task_id = bt.id AND p.deleted_at IS NULL)
                )"""
                where.append(usage_clause if usage == "used" else f"NOT {usage_clause}")

            if has_topics is not None:
                topic_clause = "EXISTS (SELECT 1 FROM bank_task_topic_map m WHERE m.bank_task_id = bt.id)"
                where.append(topic_clause if has_topics else f"NOT {topic_clause}")

            if has_image is not None:
                where.append(
                    "(bt.image_filename IS NOT NULL AND BTRIM(bt.image_filename) <> '')"
                    if has_image
                    else "(bt.image_filename IS NULL OR BTRIM(bt.image_filename) = '')"
                )

            normalized_sources = [self._normalize_topic(s) for s in self._normalize_topics(sources)]
            source_exists_clause = "EXISTS (SELECT 1 FROM bank_task_source_map sm WHERE sm.bank_task_id = bt.id)"
            if normalized_sources:
                placeholders = ",".join(["?"] * len(normalized_sources))
                source_params: List[Any] = list(normalized_sources)
                if source_match == "all":
                    # In every chosen source (their intersection), not just in one of them.
                    matching_source_clause = f"""(
                        SELECT COUNT(DISTINCT s.name_norm)
                        FROM bank_task_source_map sm
                        JOIN bank_sources s ON s.id = sm.source_id
                        WHERE sm.bank_task_id = bt.id
                          AND s.name_norm IN ({placeholders})
                    ) = ?"""
                    source_params.append(len(set(normalized_sources)))
                else:
                    matching_source_clause = f"""EXISTS (
                        SELECT 1
                        FROM bank_task_source_map sm
                        JOIN bank_sources s ON s.id = sm.source_id
                        WHERE sm.bank_task_id = bt.id
                          AND s.name_norm IN ({placeholders})
                    )"""
                if has_sources is False:
                    where.append(f"({matching_source_clause} OR NOT {source_exists_clause})")
                else:
                    where.append(matching_source_clause)
                params.extend(source_params)
            elif has_sources is not None:
                where.append(source_exists_clause if has_sources else f"NOT {source_exists_clause}")

            normalized_topics = [self._normalize_topic(t) for t in self._normalize_topics(topics)]
            if normalized_topics:
                placeholders = ",".join(["?"] * len(normalized_topics))
                if topic_match == "all":
                    where.append(f"""(
                        SELECT COUNT(DISTINCT t.name_norm)
                        FROM bank_task_topic_map m JOIN bank_topics t ON t.id = m.topic_id
                        WHERE m.bank_task_id = bt.id AND t.name_norm IN ({placeholders})
                    ) = ?""")
                    params.extend([*normalized_topics, len(normalized_topics)])
                else:
                    where.append(f"""
                    EXISTS (
                        SELECT 1
                        FROM bank_task_topic_map m
                        JOIN bank_topics t ON t.id = m.topic_id
                        WHERE m.bank_task_id = bt.id
                          AND t.name_norm IN ({placeholders})
                    )
                    """)
                    params.extend(normalized_topics)

            normalized_excluded = [self._normalize_topic(t) for t in self._normalize_topics(exclude_topics)]
            if normalized_excluded:
                placeholders = ",".join(["?"] * len(normalized_excluded))
                where.append(f"""
                NOT EXISTS (
                    SELECT 1
                    FROM bank_task_topic_map m
                    JOIN bank_topics t ON t.id = m.topic_id
                    WHERE m.bank_task_id = bt.id
                      AND t.name_norm IN ({placeholders})
                )
                """)
                params.extend(normalized_excluded)

            where_clause = " AND ".join(where)
            async with db.execute(
                f"SELECT COUNT(*) FROM bank_tasks bt WHERE {where_clause}",
                params,
            ) as count_cursor:
                total_row = await count_cursor.fetchone()
                total = int(total_row[0]) if total_row else 0

            order_clause = {
                "newest": "bt.deleted_at DESC, bt.id DESC" if include_deleted else "bt.created_at DESC, bt.id DESC",
                "oldest": "bt.created_at ASC, bt.id ASC",
                "updated": "bt.updated_at DESC, bt.id DESC",
            }.get(sort, "bt.created_at DESC, bt.id DESC")
            query_params = [*params, limit, offset]
            async with db.execute(
                f"""
                SELECT bt.*
                FROM bank_tasks bt
                WHERE {where_clause}
                ORDER BY {order_clause}
                LIMIT ? OFFSET ?
                """,
                query_params,
            ) as cursor:
                rows = await cursor.fetchall()

            task_ids = [int(row["id"]) for row in rows]
            topics_map = await self._fetch_topics_map(db, task_ids)
            sources_map = await fetch_sources_map_safe(self, db, task_ids)
            usage_counts = await self._fetch_active_usage_counts(db, task_ids)

            items: List[Dict[str, Any]] = []
            for row in rows:
                task_id = int(row["id"])
                item = self._serialize_task_row(row, topics_map.get(task_id, []))
                item["sources"] = sources_map.get(task_id, [])
                item["active_usage_count"] = usage_counts.get(task_id, 0)
                item["current_version"] = int(item.get("current_version") or 1)
                items.append(item)
            await self._attach_twin_info(db, items)

            return {
                "items": items,
                "total": total,
                "limit": limit,
                "offset": offset,
                "has_more": (offset + limit) < total,
            }

    async def export_tasks(
        self,
        *,
        include_deleted: bool = False,
    ) -> List[Dict[str, Any]]:
        async with self._connection() as db:
            db.row_factory = db_driver.Row

            where_parts = [NOT_TWIN_SQL]
            if not include_deleted:
                where_parts.append("bt.deleted_at IS NULL")
            where_clause = f"WHERE {' AND '.join(where_parts)}"

            async with db.execute(
                f"""
                SELECT bt.*
                FROM bank_tasks bt
                {where_clause}
                ORDER BY bt.id ASC
                """
            ) as cursor:
                rows = await cursor.fetchall()

            task_ids = [int(row["id"]) for row in rows]
            topics_map = await self._fetch_topics_map(db, task_ids)
            sources_map = await fetch_sources_map_safe(self, db, task_ids)

            items: List[Dict[str, Any]] = []
            for row in rows:
                task_id = int(row["id"])
                item = self._serialize_task_row(row, topics_map.get(task_id, []))
                item["sources"] = sources_map.get(task_id, [])
                item["current_version"] = int(item.get("current_version") or 1)
                items.append(item)

            return items

    async def get_tasks_metadata_by_ids(self, task_ids: List[int]) -> Dict[int, Dict[str, Any]]:
        unique_ids = sorted({int(tid) for tid in task_ids if isinstance(tid, int) and tid > 0})
        if not unique_ids:
            return {}
        async with self._connection() as db:
            db.row_factory = db_driver.Row
            topics_map = await self._fetch_topics_map(db, unique_ids)
            sources_map = await fetch_sources_map_safe(self, db, unique_ids)
            result: Dict[int, Dict[str, Any]] = {}
            chunk_size = 500
            for start in range(0, len(unique_ids), chunk_size):
                chunk = unique_ids[start:start + chunk_size]
                placeholders = ",".join(["?"] * len(chunk))
                async with db.execute(
                    f"SELECT id, difficulty FROM bank_tasks WHERE id IN ({placeholders})",
                    chunk,
                ) as cursor:
                    for row in await cursor.fetchall():
                        tid = int(row["id"])
                        result[tid] = {
                            "difficulty": row["difficulty"],
                            "topics": topics_map.get(tid, []),
                            "sources": sources_map.get(tid, []),
                        }
            return result

    async def get_active_tasks_by_ids(
        self,
        task_ids: List[int],
        *,
        exclude_twins: bool = True,
        allow_approved_twins: bool = False,
    ) -> List[Dict[str, Any]]:
        """Tasks that are not deleted (and not twins by default), in the order of `task_ids`."""
        ordered_ids = list(dict.fromkeys(
            int(tid) for tid in task_ids if isinstance(tid, int) and not isinstance(tid, bool) and tid > 0
        ))
        if not ordered_ids:
            return []
        if allow_approved_twins:
            twin_clause = f" AND {NOT_DRAFT_TWIN_SQL}"
        elif exclude_twins:
            twin_clause = f" AND {NOT_TWIN_SQL}"
        else:
            twin_clause = ""
        async with self._connection() as db:
            db.row_factory = db_driver.Row
            rows_by_id: Dict[int, Any] = {}
            chunk_size = 500
            for start in range(0, len(ordered_ids), chunk_size):
                chunk = ordered_ids[start:start + chunk_size]
                placeholders = ",".join(["?"] * len(chunk))
                async with db.execute(
                    f"SELECT bt.* FROM bank_tasks bt WHERE bt.id IN ({placeholders}) AND bt.deleted_at IS NULL{twin_clause}",
                    chunk,
                ) as cursor:
                    for row in await cursor.fetchall():
                        rows_by_id[int(row["id"])] = row
            present_ids = [tid for tid in ordered_ids if tid in rows_by_id]
            topics_map = await self._fetch_topics_map(db, present_ids)
            sources_map = await fetch_sources_map_safe(self, db, present_ids)
            items = []
            for tid in present_ids:
                item = self._serialize_task_row(rows_by_id[tid], topics_map.get(tid, []))
                item["sources"] = sources_map.get(tid, [])
                items.append(item)
            return items

    async def get_task_by_id(self, task_id: int, include_deleted: bool = False) -> Optional[Dict[str, Any]]:
        async with self._connection() as db:
            db.row_factory = db_driver.Row
            where = "id = ?" if include_deleted else "id = ? AND deleted_at IS NULL"
            async with db.execute(
                f"SELECT * FROM bank_tasks WHERE {where}",
                (task_id,),
            ) as cursor:
                row = await cursor.fetchone()
                if not row:
                    return None

            topics_map = await self._fetch_topics_map(db, [task_id])
            sources_map = await fetch_sources_map_safe(self, db, [task_id])
            usage_counts = await self._fetch_active_usage_counts(db, [task_id])
            item = self._serialize_task_row(row, topics_map.get(task_id, []))
            item["sources"] = sources_map.get(task_id, [])
            item["active_usage_count"] = usage_counts.get(task_id, 0)
            item["current_version"] = int(item.get("current_version") or 1)
            await self._attach_twin_info(db, [item])
            return item

    async def create_task(
        self,
        text: str,
        answer: str,
        question_type: str,
        difficulty: str,
        answer_mode: str = "choices",
        accepted_answers: Optional[List[str]] = None,
        text_scale: str = "md",
        topics: Optional[List[str]] = None,
        sources: Optional[List[str]] = None,
        options: Optional[List[Dict[str, Any]]] = None,
        subquestions: Optional[List[Dict[str, Any]]] = None,
        image_filename: Optional[str] = None,
        solution_filename: Optional[str] = None,
        created_by: Optional[int] = None,
        source: Optional[str] = "admin_bank_create",
        reason: Optional[str] = None,
    ) -> Dict[str, Any]:
        async with self._write_transaction(lock_key="bank_tasks") as db:
            db.row_factory = db_driver.Row
            task_id = await self._insert_bank_task(
                db,
                text=text,
                answer=answer,
                question_type=question_type,
                difficulty=difficulty,
                answer_mode=answer_mode,
                accepted_answers=accepted_answers,
                text_scale=text_scale,
                topics=topics,
                sources=sources,
                options=options,
                subquestions=subquestions,
                image_filename=image_filename,
                solution_filename=solution_filename,
                created_by=created_by,
                source=source,
                reason=reason,
            )

        task = await self.get_task_by_id(task_id, include_deleted=True)
        return task or {}

    async def _insert_bank_task(
        self,
        db: db_driver.Connection,
        *,
        text: str,
        answer: str,
        question_type: str,
        difficulty: str,
        answer_mode: str = "choices",
        accepted_answers: Optional[List[str]] = None,
        text_scale: str = "md",
        topics: Optional[List[str]] = None,
        sources: Optional[List[str]] = None,
        options: Optional[List[Dict[str, Any]]] = None,
        subquestions: Optional[List[Dict[str, Any]]] = None,
        image_filename: Optional[str] = None,
        solution_filename: Optional[str] = None,
        created_by: Optional[int] = None,
        source: Optional[str] = "admin_bank_create",
        reason: Optional[str] = None,
    ) -> int:
        """Insert content with topics and its first version; the caller commits."""
        answer_mode = normalize_answer_mode(answer_mode, question_type)
        cursor = await db.execute(
            """
            INSERT INTO bank_tasks
            (text, answer, question_type, answer_mode, accepted_answers, text_scale, options, subquestions, image_filename, solution_filename, difficulty, current_version, created_by)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
            """,
            (
                text,
                answer,
                question_type,
                answer_mode,
                json.dumps(normalize_accepted_answers(accepted_answers), ensure_ascii=False),
                text_scale or "md",
                json.dumps(options, ensure_ascii=False) if options is not None else None,
                json.dumps(subquestions, ensure_ascii=False) if subquestions is not None else None,
                image_filename,
                solution_filename,
                difficulty,
                created_by,
            ),
        )
        task_id = int(cursor.lastrowid)
        await self._set_task_topics(db, task_id, topics or [])
        await self._set_task_sources(db, task_id, sources or [])

        row = await self._fetch_task_row(db, task_id)
        if row:
            topic_list = await self._fetch_topics_for_task(db, task_id)
            source_list = await fetch_sources_for_task_safe(self, db, task_id)
            snapshot = with_snapshot_sources(self._build_snapshot(row, topic_list), source_list)
            await self._record_version_event(
                db,
                task_id=task_id,
                event_type="create",
                snapshot=snapshot,
                changed_fields=list(self.SNAPSHOT_FIELDS),
                source=source,
                actor_user_id=created_by,
                reason=reason,
                initial=True,
            )
        return task_id

    async def create_tasks_bulk_atomic(
        self,
        *,
        tasks: List[Dict[str, Any]],
        created_by: Optional[int] = None,
        actor_email: Optional[str] = None,
        source: Optional[str] = "admin_bank_import",
        reason: Optional[str] = None,
    ) -> List[Dict[str, Any]]:
        """
        Create many bank tasks atomically in a single transaction.

        Expected task payload keys:
        text, answer, question_type, answer_mode, accepted_answers, text_scale, difficulty, topics, options, subquestions,
        image_filename, solution_filename.
        """
        if not tasks:
            return []

        created_ids: List[int] = []
        async with self._write_transaction(lock_key="bank_tasks") as db:
            db.row_factory = db_driver.Row
            for payload in tasks:
                question_type = payload.get("question_type", "input")
                task_id = await self._insert_bank_task(
                    db,
                    text=payload.get("text", ""),
                    answer=payload.get("answer", ""),
                    question_type=question_type,
                    difficulty=payload.get("difficulty", "B"),
                    answer_mode=payload.get("answer_mode") or "choices",
                    accepted_answers=payload.get("accepted_answers"),
                    text_scale=payload.get("text_scale") or "md",
                    topics=payload.get("topics") or [],
                    sources=payload.get("sources") or [],
                    options=payload.get("options"),
                    subquestions=payload.get("subquestions"),
                    image_filename=payload.get("image_filename"),
                    solution_filename=payload.get("solution_filename"),
                    created_by=created_by,
                    source=source,
                    reason=reason,
                )
                created_ids.append(task_id)
            await self._record_admin_audit_event(
                db,
                action=self.AUDIT_ACTION_IMPORT_CONFIRM,
                entity_type="bank_import_batch",
                entity_id=None,
                actor_user_id=created_by,
                actor_email=actor_email,
                summary=f"Imported {len(created_ids)} task(s) into bank",
                changed_fields=[],
                metadata={
                    "created_count": len(created_ids),
                    "created_ids": created_ids,
                    "source": source or "admin_bank_import",
                },
            )

        items: List[Dict[str, Any]] = []
        for task_id in created_ids:
            item = await self.get_task_by_id(task_id, include_deleted=True)
            if item:
                items.append(item)
        return items

    async def _update_task_on_conn(
        self,
        db: db_driver.Connection,
        *,
        task_id: int,
        text: Optional[str] = None,
        answer: Optional[str] = None,
        question_type: Optional[str] = None,
        answer_mode: Optional[str] = None,
        accepted_answers: Optional[List[str]] = None,
        text_scale: Optional[str] = None,
        difficulty: Optional[str] = None,
        topics: Optional[List[str]] = None,
        sources: Optional[List[str]] = None,
        options: Optional[List[Dict[str, Any]]] = None,
        subquestions: Optional[List[Dict[str, Any]]] = None,
        image_filename: Optional[str] = None,
        solution_filename: Optional[str] = None,
        actor_user_id: Optional[int] = None,
        source: Optional[str] = "admin_bank_update",
        reason: Optional[str] = None,
        expected_current_version: Optional[int] = None,
    ) -> Optional[Dict[str, Any]]:
        """Update a bank task using the caller's open transaction connection."""
        db.row_factory = db_driver.Row
        existing = await self._fetch_task_row(db, task_id)
        if not existing or existing.get("deleted_at") is not None:
            return None

        current_version = int(existing.get("current_version") or 1)
        if expected_current_version is not None and int(expected_current_version) != current_version:
            raise BankTaskVersionConflictError(f"VERSION_CONFLICT:{current_version}")

        existing_topics = await self._fetch_topics_for_task(db, task_id)
        existing_sources = await fetch_sources_for_task_safe(self, db, task_id)
        before_snapshot = with_snapshot_sources(self._build_snapshot(existing, existing_topics), existing_sources)

        next_text = existing.get("text") if text is None else text
        next_answer = existing.get("answer") if answer is None else answer
        next_question_type = existing.get("question_type") if question_type is None else question_type
        next_answer_mode = normalize_answer_mode(
            existing.get("answer_mode") if answer_mode is None else answer_mode,
            next_question_type,
        )
        next_accepted_answers_raw = existing.get("accepted_answers") if accepted_answers is None else json.dumps(
            normalize_accepted_answers(accepted_answers), ensure_ascii=False
        )
        next_text_scale = existing.get("text_scale") if text_scale is None else (text_scale or "md")
        next_difficulty = existing.get("difficulty") if difficulty is None else difficulty
        next_options_raw = existing.get("options") if options is None else (
            json.dumps(options, ensure_ascii=False) if options else None
        )
        next_subquestions_raw = existing.get("subquestions") if subquestions is None else (
            json.dumps(subquestions, ensure_ascii=False) if subquestions else None
        )
        next_image_filename = (
            existing.get("image_filename")
            if image_filename is None
            else (image_filename or None)
        )
        next_solution_filename = (
            existing.get("solution_filename") if solution_filename is None else solution_filename
        )
        if topics is None:
            next_topics = existing_topics
        else:
            expanded_topics = await self._expand_topic_ancestors(db, topics)
            if {self._normalize_topic(t) for t in expanded_topics} == {
                self._normalize_topic(t) for t in existing_topics
            }:
                next_topics = existing_topics
            else:
                next_topics = expanded_topics
        next_sources = existing_sources if sources is None else self._normalize_topics(sources)

        after_snapshot_candidate = {
            "text": next_text or "",
            "answer": next_answer or "",
            "question_type": next_question_type or "input",
            "answer_mode": next_answer_mode or "choices",
            "accepted_answers": normalize_accepted_answers(next_accepted_answers_raw),
            "text_scale": next_text_scale or "md",
            "options": self._parse_json_field(next_options_raw),
            "subquestions": self._parse_json_field(next_subquestions_raw),
            "difficulty": next_difficulty or "B",
            "topics": next_topics,
            "sources": next_sources,
            "image_filename": next_image_filename,
            "solution_filename": next_solution_filename,
        }

        changed_fields = self._changed_fields(before_snapshot, after_snapshot_candidate)
        if not changed_fields:
            res = self._serialize_task_row(existing, existing_topics)
            res["sources"] = existing_sources
            return res

        updates: List[str] = []
        params: List[Any] = []
        if next_text != existing.get("text"):
            updates.append("text = ?")
            params.append(next_text)
        if next_answer != existing.get("answer"):
            updates.append("answer = ?")
            params.append(next_answer)
        if next_question_type != existing.get("question_type"):
            updates.append("question_type = ?")
            params.append(next_question_type)
        if next_answer_mode != existing.get("answer_mode"):
            updates.append("answer_mode = ?")
            params.append(next_answer_mode)
        if next_accepted_answers_raw != existing.get("accepted_answers"):
            updates.append("accepted_answers = ?")
            params.append(next_accepted_answers_raw)
        if (next_text_scale or "md") != (existing.get("text_scale") or "md"):
            updates.append("text_scale = ?")
            params.append(next_text_scale or "md")
        if next_difficulty != existing.get("difficulty"):
            updates.append("difficulty = ?")
            params.append(next_difficulty)
        if next_options_raw != existing.get("options"):
            updates.append("options = ?")
            params.append(next_options_raw)
        if next_subquestions_raw != existing.get("subquestions"):
            updates.append("subquestions = ?")
            params.append(next_subquestions_raw)
        if next_image_filename != existing.get("image_filename"):
            updates.append("image_filename = ?")
            params.append(next_image_filename)
        if next_solution_filename != existing.get("solution_filename"):
            updates.append("solution_filename = ?")
            params.append(next_solution_filename)

        if updates:
            updates.append("updated_at = mathbot_datetime('now')")
            params.append(task_id)
            await db.execute(
                f"UPDATE bank_tasks SET {', '.join(updates)} WHERE id = ?",
                params,
            )

        if topics is not None and "topics" in changed_fields:
            await self._set_task_labels(db, task_id, next_topics, "topic")
        if sources is not None:
            await self._set_task_sources(db, task_id, next_sources)

        updated_row = await self._fetch_task_row(db, task_id)
        if not updated_row:
            return None

        updated_topics = await self._fetch_topics_for_task(db, task_id)
        updated_sources = await fetch_sources_for_task_safe(self, db, task_id)
        after_snapshot = with_snapshot_sources(self._build_snapshot(updated_row, updated_topics), updated_sources)
        await self._record_version_event(
            db,
            task_id=task_id,
            event_type="update",
            snapshot=after_snapshot,
            changed_fields=changed_fields,
            source=source,
            actor_user_id=actor_user_id,
            reason=reason,
            initial=False,
        )
        res = self._serialize_task_row(updated_row, updated_topics)
        res["sources"] = updated_sources
        return res

    async def update_task(
        self,
        task_id: int,
        text: Optional[str] = None,
        answer: Optional[str] = None,
        question_type: Optional[str] = None,
        answer_mode: Optional[str] = None,
        accepted_answers: Optional[List[str]] = None,
        text_scale: Optional[str] = None,
        difficulty: Optional[str] = None,
        topics: Optional[List[str]] = None,
        sources: Optional[List[str]] = None,
        options: Optional[List[Dict[str, Any]]] = None,
        subquestions: Optional[List[Dict[str, Any]]] = None,
        image_filename: Optional[str] = None,
        solution_filename: Optional[str] = None,
        actor_user_id: Optional[int] = None,
        source: Optional[str] = "admin_bank_update",
        reason: Optional[str] = None,
        expected_current_version: Optional[int] = None,
    ) -> Optional[Dict[str, Any]]:
        async with self._write_transaction(lock_key="bank_tasks") as db:
            result = await self._update_task_on_conn(
                db,
                task_id=task_id,
                text=text,
                answer=answer,
                question_type=question_type,
                answer_mode=answer_mode,
                accepted_answers=accepted_answers,
                text_scale=text_scale,
                difficulty=difficulty,
                topics=topics,
                sources=sources,
                options=options,
                subquestions=subquestions,
                image_filename=image_filename,
                solution_filename=solution_filename,
                actor_user_id=actor_user_id,
                source=source,
                reason=reason,
                expected_current_version=expected_current_version,
            )
            if result is None:
                return None

        return await self.get_task_by_id(task_id, include_deleted=True)

    async def soft_delete_task(
        self,
        task_id: int,
        actor_user_id: Optional[int] = None,
        source: Optional[str] = "admin_bank_soft_delete",
        reason: Optional[str] = None,
    ) -> bool:
        async with self._write_transaction(lock_key="bank_tasks") as db:
            db.row_factory = db_driver.Row
            existing = await self._fetch_task_row(db, task_id)
            if not existing:
                return False
            if existing.get("deleted_at"):
                return True

            cursor = await db.execute(
                "UPDATE bank_tasks SET deleted_at = mathbot_datetime('now'), updated_at = mathbot_datetime('now') WHERE id = ? AND deleted_at IS NULL",
                (task_id,),
            )
            if (cursor.rowcount or 0) == 0:
                return True
            updated = await self._fetch_task_row(db, task_id)
            if updated:
                updated_topics = await self._fetch_topics_for_task(db, task_id)
                updated_sources = await fetch_sources_for_task_safe(self, db, task_id)
                updated_snapshot = with_snapshot_sources(self._build_snapshot(updated, updated_topics), updated_sources)
                await self._record_version_event(
                    db,
                    task_id=task_id,
                    event_type="soft_delete",
                    snapshot=updated_snapshot,
                    changed_fields=["deleted_at"],
                    source=source,
                    actor_user_id=actor_user_id,
                    reason=reason,
                    initial=False,
                )
        return True

    async def restore_task(
        self,
        task_id: int,
        actor_user_id: Optional[int] = None,
        source: Optional[str] = "admin_bank_restore",
        reason: Optional[str] = None,
    ) -> bool:
        async with self._write_transaction(lock_key="bank_tasks") as db:
            db.row_factory = db_driver.Row
            existing = await self._fetch_task_row(db, task_id)
            if not existing:
                return False
            if not existing.get("deleted_at"):
                return True

            cursor = await db.execute(
                "UPDATE bank_tasks SET deleted_at = NULL, updated_at = mathbot_datetime('now') WHERE id = ? AND deleted_at IS NOT NULL",
                (task_id,),
            )
            if (cursor.rowcount or 0) == 0:
                return True
            updated = await self._fetch_task_row(db, task_id)
            if updated:
                updated_topics = await self._fetch_topics_for_task(db, task_id)
                updated_sources = await fetch_sources_for_task_safe(self, db, task_id)
                updated_snapshot = with_snapshot_sources(self._build_snapshot(updated, updated_topics), updated_sources)
                await self._record_version_event(
                    db,
                    task_id=task_id,
                    event_type="restore",
                    snapshot=updated_snapshot,
                    changed_fields=["deleted_at"],
                    source=source,
                    actor_user_id=actor_user_id,
                    reason=reason,
                    initial=False,
                )
        return True

    async def hard_delete_task(
        self,
        task_id: int,
        *,
        actor_user_id: Optional[int] = None,
        actor_email: Optional[str] = None,
    ) -> bool:
        """Delete trashed content atomically without corrupting active placements."""
        class _HardDeleteAborted(Exception):
            pass

        try:
            async with self._write_transaction(lock_key="bank_tasks") as db:
                db.row_factory = db_driver.Row
                existing = await self._fetch_task_row(db, task_id)
                if not existing or not existing.get("deleted_at"):
                    return False

                existing_topics = await self._fetch_topics_for_task(db, task_id)
                twins_trashed = await self._trash_twins_of(
                    db,
                    [task_id],
                    actor_user_id=actor_user_id,
                    source="admin_bank_source_hard_delete",
                )
                module_update_cursor = await db.execute(
                    """
                    UPDATE tasks
                    SET deleted_at = mathbot_datetime('now'), updated_at = mathbot_datetime('now')
                    WHERE bank_task_id = ? AND deleted_at IS NULL
                    """,
                    (task_id,),
                )
                trial_update_cursor = await db.execute(
                    """
                    UPDATE trial_test_tasks
                    SET deleted_at = mathbot_datetime('now'), updated_at = mathbot_datetime('now')
                    WHERE bank_task_id = ? AND deleted_at IS NULL
                    """,
                    (task_id,),
                )
                # Detach historical placements before deleting the bank_tasks row so student
                # solutions, progress, review attempts, and reports are preserved.
                await db.execute(
                    "UPDATE tasks SET bank_task_id = NULL WHERE bank_task_id = ?",
                    (task_id,),
                )
                await db.execute(
                    "UPDATE trial_test_tasks SET bank_task_id = NULL WHERE bank_task_id = ?",
                    (task_id,),
                )
                delete_cursor = await db.execute(
                    "DELETE FROM bank_tasks WHERE id = ? AND deleted_at IS NOT NULL",
                    (task_id,),
                )
                deleted = (delete_cursor.rowcount or 0) > 0
                if not deleted:
                    raise _HardDeleteAborted()

                await self._record_admin_audit_event(
                    db,
                    action=self.AUDIT_ACTION_HARD_DELETE,
                    entity_type="bank_task",
                    entity_id=task_id,
                    actor_user_id=actor_user_id,
                    actor_email=actor_email,
                    summary=f"Permanently deleted bank task #{task_id}",
                    changed_fields=["deleted_permanently"],
                    metadata={
                        "text_preview": self._build_text_preview(existing.get("text")),
                        "question_type": existing.get("question_type") or "input",
                        "difficulty": existing.get("difficulty") or "B",
                        "topics_count": len(existing_topics),
                        "current_version_before_delete": int(existing.get("current_version") or 1),
                        "soft_deleted_at": existing.get("deleted_at"),
                        "image_filename_present": bool(existing.get("image_filename")),
                        "module_placements_soft_deleted": int(module_update_cursor.rowcount or 0),
                        "trial_test_placements_soft_deleted": int(trial_update_cursor.rowcount or 0),
                        "twins_moved_to_trash": twins_trashed,
                    },
                )
                await db.execute(
                    """
                    DELETE FROM bank_topics
                    WHERE id NOT IN (
                        SELECT DISTINCT topic_id
                        FROM bank_task_topic_map
                    )
                    """
                )
                await db.execute(
                    """
                    DELETE FROM bank_sources
                    WHERE id NOT IN (
                        SELECT DISTINCT source_id
                        FROM bank_task_source_map
                    )
                    """
                )
        except _HardDeleteAborted:
            return False
        return True

    async def cleanup_old_deleted_tasks(self, days: int = 30) -> int:
        """Delete expired trash atomically while retaining committed media for historical references."""
        async with self._write_transaction(lock_key="bank_tasks") as db:
            db.row_factory = db_driver.Row
            async with db.execute(
                """
                SELECT id
                FROM bank_tasks
                WHERE deleted_at IS NOT NULL
                  AND deleted_at < mathbot_datetime('now', '-' || ? || ' days')
                """,
                (days,),
            ) as cursor:
                rows = await cursor.fetchall()
            if not rows:
                return 0

            task_ids = [int(row["id"]) for row in rows]
            placeholders = ",".join(["?"] * len(task_ids))

            twins_trashed = await self._trash_twins_of(
                db,
                task_ids,
                actor_user_id=None,
                source="system_bank_trash_cleanup",
            )
            await db.execute(
                f"""
                UPDATE tasks
                SET deleted_at = COALESCE(deleted_at, mathbot_datetime('now')),
                    bank_task_id = NULL,
                    updated_at = mathbot_datetime('now')
                WHERE bank_task_id IN ({placeholders})
                """,
                task_ids,
            )
            await db.execute(
                f"""
                UPDATE trial_test_tasks
                SET deleted_at = COALESCE(deleted_at, mathbot_datetime('now')),
                    bank_task_id = NULL,
                    updated_at = mathbot_datetime('now')
                WHERE bank_task_id IN ({placeholders})
                """,
                task_ids,
            )
            delete_cursor = await db.execute(
                f"DELETE FROM bank_tasks WHERE id IN ({placeholders}) AND deleted_at IS NOT NULL",
                task_ids,
            )
            deleted_count = int(delete_cursor.rowcount or 0)
            if deleted_count > 0:
                await self._record_admin_audit_event(
                    db,
                    action=self.AUDIT_ACTION_HARD_DELETE,
                    entity_type="bank_task",
                    entity_id=None,
                    actor_user_id=None,
                    actor_email="system",
                    summary=f"Expired trash cleanup deleted {deleted_count} bank task(s)",
                    changed_fields=["deleted_permanently"],
                    metadata={
                        "retention_days": int(days),
                        "deleted_count": deleted_count,
                        "task_ids_sample": task_ids[:100],
                        "twins_moved_to_trash": twins_trashed,
                    },
                )
            await db.execute(
                """
                DELETE FROM bank_topics
                WHERE id NOT IN (
                    SELECT DISTINCT topic_id
                    FROM bank_task_topic_map
                )
                """
            )
            await db.execute(
                """
                DELETE FROM bank_sources
                WHERE id NOT IN (
                    SELECT DISTINCT source_id
                    FROM bank_task_source_map
                )
                """
            )

        return deleted_count

    async def _list_taxonomy(
        self,
        kind: str,
        *,
        query: Optional[str] = None,
        limit: Optional[int] = None,
        exclude_quantitative_comparison: bool = False,
    ) -> List[str]:
        item_table, map_table, fk_col = _TAXONOMY_TABLES[kind]
        async with self._connection() as db:
            normalized_query = self._normalize_topic(query or "")
            limit_clause = "\n                    LIMIT ?" if limit is not None else ""
            if exclude_quantitative_comparison:
                cte_prefix = _QUANT_CTES_SQL
                self_filter = (
                    "NOT EXISTS (SELECT 1 FROM quant_topic_ids qt WHERE qt.id = t.id)\n                      AND "
                    if kind == "topic"
                    else "NOT EXISTS (SELECT 1 FROM quant_source_ids qs WHERE qs.id = t.id)\n                      AND "
                )
                extra_task_clause = f"\n                          AND {_NOT_QUANT_WITH_CTES_SQL}"
            else:
                cte_prefix = ""
                self_filter = ""
                extra_task_clause = ""
            active_clause = f"""EXISTS (
                        SELECT 1
                        FROM {map_table} m
                        JOIN bank_tasks bt ON bt.id = m.bank_task_id
                        WHERE m.{fk_col} = t.id
                          AND bt.deleted_at IS NULL
                          AND {NOT_TWIN_SQL}{extra_task_clause}
                    )"""
            if normalized_query:
                like_value = self._contains_like_pattern(normalized_query)
                sql = f"""
                    {cte_prefix}SELECT t.name
                    FROM {item_table} t
                    WHERE {self_filter}t.name_norm LIKE ? ESCAPE '\\'
                      AND {active_clause}
                    ORDER BY LOWER(t.name COLLATE "pg_c_utf8") ASC{limit_clause}
                """
                params: List[Any] = [like_value]
            else:
                sql = f"""
                    {cte_prefix}SELECT t.name
                    FROM {item_table} t
                    WHERE {self_filter}{active_clause}
                    ORDER BY LOWER(t.name COLLATE "pg_c_utf8") ASC{limit_clause}
                """
                params = []
            if limit is not None:
                params.append(limit)
            async with db.execute(sql, params) as cursor:
                rows = await cursor.fetchall()
                return [row[0] for row in rows]

    async def list_topics(
        self,
        query: Optional[str] = None,
        limit: Optional[int] = None,
        *,
        exclude_quantitative_comparison: bool = False,
    ) -> List[str]:
        return await self._list_taxonomy(
            "topic",
            query=query,
            limit=limit,
            exclude_quantitative_comparison=exclude_quantitative_comparison,
        )

    async def list_topics_with_parents(
        self,
        query: Optional[str] = None,
        limit: Optional[int] = None,
        *,
        exclude_quantitative_comparison: bool = False,
    ) -> List[Dict[str, Optional[str]]]:
        """Active topics with their optional parent topic name. Falls back cleanly before migration 0025."""
        normalized_query = self._normalize_topic(query or "")
        limit_clause = "\n                    LIMIT ?" if limit is not None else ""
        if exclude_quantitative_comparison:
            cte_prefix = _QUANT_CTES_SQL
            self_filter = "NOT EXISTS (SELECT 1 FROM quant_topic_ids qt WHERE qt.id = t.id)\n                  AND "
            extra_task_clause = f"\n                          AND {_NOT_QUANT_WITH_CTES_SQL}"
        else:
            cte_prefix = ""
            self_filter = ""
            extra_task_clause = ""
        active_clause = f"""EXISTS (
                        SELECT 1
                        FROM bank_task_topic_map m
                        JOIN bank_tasks bt ON bt.id = m.bank_task_id
                        WHERE m.topic_id = t.id
                          AND bt.deleted_at IS NULL
                          AND {NOT_TWIN_SQL}{extra_task_clause}
                    )"""
        if normalized_query:
            sql = f"""
                {cte_prefix}SELECT t.name, p.name AS parent_name
                FROM bank_topics t
                LEFT JOIN bank_topics p ON p.id = t.parent_id
                WHERE {self_filter}t.name_norm LIKE ? ESCAPE '\\'
                  AND {active_clause}
                ORDER BY LOWER(t.name COLLATE "pg_c_utf8") ASC{limit_clause}
            """
            params: List[Any] = [self._contains_like_pattern(normalized_query)]
        else:
            sql = f"""
                {cte_prefix}SELECT t.name, p.name AS parent_name
                FROM bank_topics t
                LEFT JOIN bank_topics p ON p.id = t.parent_id
                WHERE {self_filter}{active_clause}
                ORDER BY LOWER(t.name COLLATE "pg_c_utf8") ASC{limit_clause}
            """
            params = []
        if limit is not None:
            params.append(limit)
        try:
            async with self._connection() as db:
                async with db.execute(sql, params) as cursor:
                    rows = await cursor.fetchall()
                    return [{"name": row[0], "parent": row[1]} for row in rows]
        except Exception as exc:
            if not _is_missing_parent_column_error(exc):
                raise
            names = await self.list_topics(
                query=query,
                limit=limit,
                exclude_quantitative_comparison=exclude_quantitative_comparison,
            )
            return [{"name": name, "parent": None} for name in names]

    async def set_topic_parent(
        self,
        topic_id: int,
        parent_id: Optional[int],
    ) -> Optional[Dict[str, Any]]:
        """Assign or clear a topic's parent while rejecting self-links and cycles."""
        try:
            async with self._write_transaction(lock_key="bank_tasks") as db:
                db.row_factory = db_driver.Row
                async with db.execute("SELECT id, name FROM bank_topics WHERE id = ?", (topic_id,)) as cursor:
                    topic_row = await cursor.fetchone()
                if not topic_row:
                    return None

                parent_name: Optional[str] = None
                resolved_parent_id: Optional[int] = None
                if parent_id is not None:
                    resolved_parent_id = int(parent_id)
                    if resolved_parent_id == int(topic_id):
                        raise BankTopicHierarchyError("Topic cannot be its own parent")

                    visited = {int(topic_id)}
                    cursor_id: Optional[int] = resolved_parent_id
                    hops = 0
                    while cursor_id is not None:
                        if cursor_id in visited:
                            raise BankTopicHierarchyError("Topic hierarchy cycle is not allowed")
                        visited.add(cursor_id)
                        hops += 1
                        if hops > 64:
                            raise BankTopicHierarchyError("Topic hierarchy depth limit exceeded")
                        async with db.execute(
                            "SELECT id, name, parent_id FROM bank_topics WHERE id = ?",
                            (cursor_id,),
                        ) as cursor:
                            ancestor_row = await cursor.fetchone()
                        if not ancestor_row:
                            if cursor_id == resolved_parent_id:
                                raise BankTopicHierarchyError("Parent topic not found")
                            break
                        if cursor_id == resolved_parent_id:
                            parent_name = ancestor_row["name"]
                        next_parent = ancestor_row["parent_id"]
                        cursor_id = int(next_parent) if next_parent is not None else None

                await db.execute(
                    "UPDATE bank_topics SET parent_id = ? WHERE id = ?",
                    (resolved_parent_id, topic_id),
                )
                return {
                    "id": int(topic_row["id"]),
                    "name": topic_row["name"],
                    "parent_id": resolved_parent_id,
                    "parent_name": parent_name,
                }
        except Exception as exc:
            if _is_missing_parent_column_error(exc):
                raise BankTopicHierarchyError("Topic hierarchy migration has not been applied yet") from exc
            raise

    async def list_sources(
        self,
        query: Optional[str] = None,
        limit: Optional[int] = None,
        *,
        exclude_quantitative_comparison: bool = False,
    ) -> List[str]:
        return await self._list_taxonomy(
            "source",
            query=query,
            limit=limit,
            exclude_quantitative_comparison=exclude_quantitative_comparison,
        )

    async def get_task_usage(self, task_id: int, include_deleted: bool = False) -> Dict[str, Any]:
        async with self._connection() as db:
            db.row_factory = db_driver.Row
            task_filter = "t.deleted_at IS NULL" if not include_deleted else "1=1"
            trial_filter = "ttt.deleted_at IS NULL" if not include_deleted else "1=1"

            module_items: List[Dict[str, Any]] = []
            async with db.execute(
                f"""
                SELECT
                    t.id AS placement_id,
                    t.sort_order,
                    t.deleted_at,
                    m.id AS module_id,
                    m.name AS module_name,
                    s.id AS section_id_resolved,
                    s.name AS section_name,
                    l.id AS lesson_id,
                    l.title AS lesson_title,
                    l.lesson_number,
                    ml.id AS mini_lesson_id_resolved,
                    ml.title AS mini_lesson_title,
                    ml.mini_index
                FROM tasks t
                LEFT JOIN mini_lessons ml ON ml.id = t.mini_lesson_id
                LEFT JOIN lessons l ON l.id = ml.lesson_id
                LEFT JOIN sections s ON s.id = COALESCE(t.section_id, l.section_id)
                LEFT JOIN modules m ON m.id = s.module_id
                WHERE t.bank_task_id = ? AND {task_filter}
                ORDER BY t.sort_order ASC, t.id ASC
                """,
                (task_id,),
            ) as module_cursor:
                rows = await module_cursor.fetchall()
                for row in rows:
                    module_items.append(
                        {
                            "kind": "module",
                            "placement_id": int(row["placement_id"]),
                            "sort_order": int(row["sort_order"] or 0),
                            "deleted_at": row["deleted_at"],
                            "module_id": row["module_id"],
                            "module_name": row["module_name"],
                            "section_id": row["section_id_resolved"],
                            "section_name": row["section_name"],
                            "lesson_id": row["lesson_id"],
                            "lesson_title": row["lesson_title"],
                            "lesson_number": row["lesson_number"],
                            "mini_lesson_id": row["mini_lesson_id_resolved"],
                            "mini_lesson_title": row["mini_lesson_title"],
                            "mini_index": row["mini_index"],
                        }
                    )

            trial_items: List[Dict[str, Any]] = []
            async with db.execute(
                f"""
                SELECT
                    ttt.id AS placement_id,
                    ttt.sort_order,
                    ttt.deleted_at,
                    ttt.trial_test_id,
                    tt.title AS trial_test_title
                FROM trial_test_tasks ttt
                JOIN trial_tests tt ON tt.id = ttt.trial_test_id
                WHERE ttt.bank_task_id = ? AND {trial_filter}
                ORDER BY ttt.trial_test_id ASC, ttt.sort_order ASC, ttt.id ASC
                """,
                (task_id,),
            ) as trial_cursor:
                rows = await trial_cursor.fetchall()
                for row in rows:
                    trial_items.append(
                        {
                            "kind": "trial_test",
                            "placement_id": int(row["placement_id"]),
                            "sort_order": int(row["sort_order"] or 0),
                            "deleted_at": row["deleted_at"],
                            "trial_test_id": int(row["trial_test_id"]),
                            "trial_test_title": row["trial_test_title"],
                        }
                    )

            items = [*module_items, *trial_items]
            return {
                "task_id": task_id,
                "active_only": not include_deleted,
                "total": len(items),
                "items": items,
            }

    async def _fetch_active_usage_counts(self, db: db_driver.Connection, task_ids: List[int]) -> Dict[int, int]:
        if not task_ids:
            return {}
        placeholders = ",".join(["?"] * len(task_ids))
        counts: Dict[int, int] = {task_id: 0 for task_id in task_ids}
        async with db.execute(
            f"""
            SELECT bank_task_id, COUNT(*) as cnt
            FROM tasks
            WHERE bank_task_id IN ({placeholders}) AND deleted_at IS NULL
            GROUP BY bank_task_id
            """,
            task_ids,
        ) as cursor:
            rows = await cursor.fetchall()
            for row in rows:
                counts[int(row["bank_task_id"])] += int(row["cnt"])
        async with db.execute(
            f"""
            SELECT bank_task_id, COUNT(*) as cnt
            FROM trial_test_tasks
            WHERE bank_task_id IN ({placeholders}) AND deleted_at IS NULL
            GROUP BY bank_task_id
            """,
            task_ids,
        ) as cursor:
            rows = await cursor.fetchall()
            for row in rows:
                counts[int(row["bank_task_id"])] += int(row["cnt"])
        return counts

    async def copy_tasks_to_trial_test(
        self,
        trial_test_id: int,
        bank_task_ids: List[int],
        created_by: Optional[int] = None,
    ) -> Dict[str, Any]:
        ordered_unique_ids: List[int] = []
        seen: set[int] = set()
        for raw_id in bank_task_ids:
            try:
                task_id = int(raw_id)
            except Exception:
                continue
            if task_id <= 0 or task_id in seen:
                continue
            seen.add(task_id)
            ordered_unique_ids.append(task_id)

        if not ordered_unique_ids:
            return {
                "added_count": 0,
                "skipped_existing_ids": [],
                "created_task_ids": [],
                "skipped_missing_ids": [],
            }

        async with self._write_transaction(lock_key="bank_tasks") as db:
            db.row_factory = db_driver.Row
            placeholders = ",".join(["?"] * len(ordered_unique_ids))
            async with db.execute(
                f"SELECT bt.* FROM bank_tasks bt WHERE bt.id IN ({placeholders}) AND bt.deleted_at IS NULL AND {NOT_TWIN_SQL}",
                ordered_unique_ids,
            ) as cursor:
                bank_rows = await cursor.fetchall()
            bank_tasks = {int(row["id"]): dict(row) for row in bank_rows}

            async with db.execute(
                f"""
                SELECT bank_task_id
                FROM trial_test_tasks
                WHERE trial_test_id = ?
                  AND deleted_at IS NULL
                  AND bank_task_id IS NOT NULL
                  AND bank_task_id IN ({placeholders})
                """,
                [trial_test_id, *ordered_unique_ids],
            ) as cursor:
                existing_rows = await cursor.fetchall()
            existing_ids = {int(row[0]) for row in existing_rows if row[0] is not None}

            skipped_existing_ids: List[int] = []
            skipped_missing_ids: List[int] = []
            to_add_ids: List[int] = []
            for task_id in ordered_unique_ids:
                if task_id in existing_ids:
                    skipped_existing_ids.append(task_id)
                elif task_id not in bank_tasks:
                    skipped_missing_ids.append(task_id)
                else:
                    to_add_ids.append(task_id)

            async with db.execute(
                "SELECT COALESCE(MAX(sort_order), -1) FROM trial_test_tasks WHERE trial_test_id = ? AND deleted_at IS NULL",
                (trial_test_id,),
            ) as cursor:
                max_row = await cursor.fetchone()
                next_sort_order = int(max_row[0]) + 1 if max_row and max_row[0] is not None else 0

            created_task_ids: List[int] = []
            for bank_task_id in to_add_ids:
                try:
                    insert_cursor = await db.execute(
                        """
                        INSERT INTO trial_test_tasks
                        (trial_test_id, bank_task_id, sort_order, created_by)
                        VALUES (?, ?, ?, ?)
                        """,
                        (trial_test_id, bank_task_id, next_sort_order, created_by),
                    )
                    created_task_ids.append(int(insert_cursor.lastrowid))
                    next_sort_order += 1
                except db_driver.IntegrityError:
                    skipped_existing_ids.append(bank_task_id)

        skipped_seen: set[int] = set()
        skipped_existing_ordered: List[int] = []
        for task_id in skipped_existing_ids:
            if task_id in skipped_seen:
                continue
            skipped_seen.add(task_id)
            skipped_existing_ordered.append(task_id)

        return {
            "added_count": len(created_task_ids),
            "skipped_existing_ids": skipped_existing_ordered,
            "created_task_ids": created_task_ids,
            "skipped_missing_ids": skipped_missing_ids,
        }

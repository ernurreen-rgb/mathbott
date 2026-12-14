"""UNT/ENT Exam Simulator service: catalog, draft autosave, idempotent 0/1/2 grading, mastery & FSRS sync."""

from __future__ import annotations

import asyncio
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import delete, func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from qazmath.core.limits import has_submitted_answer
from qazmath.core.storage import ObjectStorage
from qazmath.db.models.bank import Item
from qazmath.db.models.enums import AttemptContext, ItemStatus
from qazmath.db.models.exams import ExamAttempt, ExamDraft, ExamFolder, ExamSlot, ExamTemplate
from qazmath.db.models.identity import User
from qazmath.domains.exams.schemas import (
    ExamCatalogResponse,
    ExamDetailResponse,
    ExamDraftView,
    ExamFolderView,
    ExamHistoryItemView,
    ExamHistoryResponse,
    ExamResultResponse,
    ExamSlotView,
    ExamTemplateSummaryView,
    GradedExamSlotView,
)
from qazmath.domains.learning.service import (
    build_public_item_view,
    fetch_topic_names_for_items,
    item_to_gradable,
    record_attempt,
    record_completion_and_streak,
)
from qazmath.math_engine import GradingMode, get_item_max_score, grade_answer_async


def _format_expected_answer(item: Item) -> Any:
    key = item.answer_key or {}
    if "labels" in key:
        return key["labels"]
    if "pairs" in key:
        return key["pairs"]
    if "label" in key:
        return key["label"]
    return key.get("value")


async def list_exam_catalog(db: AsyncSession, *, user_id: int | None) -> ExamCatalogResponse:
    folders = list(
        (await db.execute(select(ExamFolder).order_by(ExamFolder.sort_order.asc(), ExamFolder.id.asc())))
        .scalars()
        .all()
    )
    templates = list(
        (
            await db.execute(
                select(ExamTemplate)
                .where(ExamTemplate.is_hidden.is_(False))
                .order_by(ExamTemplate.sort_order.asc(), ExamTemplate.id.asc())
            )
        )
        .scalars()
        .all()
    )
    t_ids = [t.id for t in templates]

    slot_counts: dict[int, int] = {}
    if t_ids:
        cnt_rows = (
            await db.execute(
                select(ExamSlot.exam_template_id, func.count(ExamSlot.id))
                .join(Item, Item.id == ExamSlot.item_id)
                .where(
                    ExamSlot.exam_template_id.in_(t_ids),
                    ExamSlot.deleted_at.is_(None),
                    Item.deleted_at.is_(None),
                    Item.status == ItemStatus.PUBLISHED,
                )
                .group_by(ExamSlot.exam_template_id)
            )
        ).all()
        slot_counts = {int(tid): int(cnt) for tid, cnt in cnt_rows}

    draft_ids: set[int] = set()
    best_by_exam: dict[int, tuple[int, float, float, float]] = {}
    if user_id is not None and t_ids:
        d_rows = (
            await db.execute(
                select(ExamDraft.exam_template_id).where(
                    ExamDraft.user_id == user_id,
                    ExamDraft.exam_template_id.in_(t_ids),
                )
            )
        ).scalars()
        draft_ids = {int(x) for x in d_rows}

        a_rows = (
            await db.execute(
                select(ExamAttempt)
                .where(ExamAttempt.user_id == user_id, ExamAttempt.exam_template_id.in_(t_ids))
                .order_by(ExamAttempt.completed_at.desc())
            )
        ).scalars()
        for att in a_rows:
            eid = int(att.exam_template_id)
            s_val = float(att.score)
            m_val = float(att.max_score)
            p_val = float(att.percentage)
            prev = best_by_exam.get(eid)
            if prev is None:
                best_by_exam[eid] = (1, s_val, m_val, p_val)
            else:
                cnt, bs, bm, bp = prev
                if p_val > bp or (p_val == bp and s_val > bs):
                    best_by_exam[eid] = (cnt + 1, s_val, m_val, p_val)
                else:
                    best_by_exam[eid] = (cnt + 1, bs, bm, bp)

    exam_views: list[ExamTemplateSummaryView] = []
    for t in templates:
        stats = best_by_exam.get(t.id)
        exam_views.append(
            ExamTemplateSummaryView(
                id=t.id,
                folder_id=t.folder_id,
                title=t.title,
                description=t.description,
                sort_order=t.sort_order,
                expected_items_count=t.expected_items_count,
                actual_items_count=slot_counts.get(t.id, 0),
                has_draft=(t.id in draft_ids),
                attempts_count=stats[0] if stats else 0,
                best_score=stats[1] if stats else None,
                best_max_score=stats[2] if stats else None,
                best_percentage=stats[3] if stats else None,
            )
        )

    return ExamCatalogResponse(
        folders=[
            ExamFolderView(id=f.id, parent_id=f.parent_id, name=f.name, sort_order=f.sort_order)
            for f in folders
        ],
        exams=exam_views,
    )


async def get_exam_detail(
    db: AsyncSession,
    *,
    exam_id: int,
    user_id: int | None,
    storage: ObjectStorage,
) -> ExamDetailResponse | None:
    tmpl = (
        await db.execute(
            select(ExamTemplate).where(ExamTemplate.id == exam_id, ExamTemplate.is_hidden.is_(False))
        )
    ).scalar_one_or_none()
    if tmpl is None:
        return None

    rows = (
        await db.execute(
            select(ExamSlot, Item)
            .join(Item, Item.id == ExamSlot.item_id)
            .where(
                ExamSlot.exam_template_id == exam_id,
                ExamSlot.deleted_at.is_(None),
                Item.deleted_at.is_(None),
                Item.status == ItemStatus.PUBLISHED,
            )
            .order_by(ExamSlot.sort_order.asc(), ExamSlot.id.asc())
        )
    ).all()

    item_ids = [int(it.id) for _, it in rows]
    topics_map = await fetch_topic_names_for_items(db, item_ids)

    slot_views: list[ExamSlotView] = []
    for idx, (slot, item) in enumerate(rows, start=1):
        max_pts = float(get_item_max_score(item_to_gradable(item), GradingMode.ENT_PARTIAL))
        slot_views.append(
            ExamSlotView(
                slot_id=slot.id,
                position=idx,
                max_score=max_pts,
                prompt=build_public_item_view(
                    item,
                    storage=storage,
                    topic_names=topics_map.get(item.id, []),
                    include_solution=False,
                ),
            )
        )

    draft_view: ExamDraftView | None = None
    if user_id is not None:
        draft = (
            await db.execute(
                select(ExamDraft).where(
                    ExamDraft.user_id == user_id,
                    ExamDraft.exam_template_id == exam_id,
                )
            )
        ).scalar_one_or_none()
        if draft is not None:
            draft_view = ExamDraftView(
                exam_id=exam_id,
                answers=dict(draft.answers or {}),
                current_index=draft.current_index,
                updated_at=draft.updated_at,
            )

    return ExamDetailResponse(
        id=tmpl.id,
        title=tmpl.title,
        description=tmpl.description,
        expected_items_count=tmpl.expected_items_count,
        slots=slot_views,
        draft=draft_view,
    )


async def save_exam_draft(
    db: AsyncSession,
    *,
    user_id: int,
    exam_id: int,
    answers: dict[str, Any],
    current_index: int,
) -> ExamDraftView | None:
    exists = (
        await db.execute(
            select(ExamTemplate.id).where(ExamTemplate.id == exam_id, ExamTemplate.is_hidden.is_(False))
        )
    ).scalar_one_or_none()
    if exists is None:
        return None

    now = datetime.now(UTC)
    has_any_answer = any(has_submitted_answer(val) for val in answers.values())
    if not has_any_answer:
        # Never persist an empty draft that would mark an unopened exam as "Resume"
        await db.execute(
            delete(ExamDraft).where(
                ExamDraft.user_id == user_id,
                ExamDraft.exam_template_id == exam_id,
            )
        )
        return ExamDraftView(exam_id=exam_id, answers={}, current_index=current_index, updated_at=now)

    stmt = (
        pg_insert(ExamDraft)
        .values(
            user_id=user_id,
            exam_template_id=exam_id,
            answers=answers,
            current_index=current_index,
            updated_at=now,
        )
        .on_conflict_do_update(
            index_elements=["user_id", "exam_template_id"],
            set_={"answers": answers, "current_index": current_index, "updated_at": now},
        )
    )
    await db.execute(stmt)
    return ExamDraftView(exam_id=exam_id, answers=answers, current_index=current_index, updated_at=now)


def _attempt_to_result_response(
    attempt: ExamAttempt,
    *,
    exam_title: str,
    user: User | None = None,
) -> ExamResultResponse:
    snap = attempt.review_snapshot if isinstance(attempt.review_snapshot, dict) else {}
    maybe_items = snap.get("items")
    raw_items: list[Any] = maybe_items if isinstance(maybe_items, list) else []
    graded_items: list[GradedExamSlotView] = []
    for entry in raw_items:
        if isinstance(entry, dict):
            graded_items.append(GradedExamSlotView.model_validate(entry))
    return ExamResultResponse(
        id=attempt.id,
        exam_id=attempt.exam_template_id,
        exam_title=exam_title,
        score=float(attempt.score),
        max_score=float(attempt.max_score),
        percentage=float(attempt.percentage),
        completed_at=attempt.completed_at,
        attempt_id=attempt.attempt_id,
        items=graded_items,
        streak=user.streak if user is not None else None,
        total_solved=user.total_solved if user is not None else None,
    )


async def submit_exam(
    db: AsyncSession,
    *,
    user: User,
    exam_id: int,
    answers: dict[str, Any],
    attempt_id: str | None,
    storage: ObjectStorage,
) -> ExamResultResponse | None:
    tmpl = (
        await db.execute(
            select(ExamTemplate).where(ExamTemplate.id == exam_id, ExamTemplate.is_hidden.is_(False))
        )
    ).scalar_one_or_none()
    if tmpl is None:
        return None

    # Idempotency check on (user_id, attempt_id)
    if attempt_id:
        existing = (
            await db.execute(
                select(ExamAttempt).where(
                    ExamAttempt.user_id == user.id,
                    ExamAttempt.attempt_id == attempt_id,
                )
            )
        ).scalar_one_or_none()
        if existing is not None:
            return _attempt_to_result_response(existing, exam_title=tmpl.title, user=user)

    rows = (
        await db.execute(
            select(ExamSlot, Item)
            .join(Item, Item.id == ExamSlot.item_id)
            .where(
                ExamSlot.exam_template_id == exam_id,
                ExamSlot.deleted_at.is_(None),
                Item.deleted_at.is_(None),
                Item.status == ItemStatus.PUBLISHED,
            )
            .order_by(ExamSlot.sort_order.asc(), ExamSlot.id.asc())
        )
    ).all()

    item_ids = [int(it.id) for _, it in rows]
    topics_map = await fetch_topic_names_for_items(db, item_ids)

    now = datetime.now(UTC)
    total_score = Decimal("0")
    total_max = Decimal("0")
    graded_views: list[GradedExamSlotView] = []
    # Only slots where the student actually entered an answer go to attempts/mastery/review_queue
    attempted_slot_records: list[tuple[Item, Any, bool, Decimal, Decimal]] = []

    async def _grade_slot(slot_obj: ExamSlot, item_obj: Item) -> Any:
        sub_val = answers.get(str(slot_obj.id))
        if not has_submitted_answer(sub_val):
            from qazmath.math_engine.types import GradeResult

            return GradeResult(
                is_correct=False,
                score=Decimal("0"),
                max_score=get_item_max_score(item_to_gradable(item_obj), GradingMode.ENT_PARTIAL),
                reason="unanswered",
                normalized_submitted=None,
            )
        return await grade_answer_async(
            item_to_gradable(item_obj),
            sub_val,
            mode=GradingMode.ENT_PARTIAL,
        )

    # Grade answered exam slots via the isolated timeout-guarded worker pool concurrently
    graded_results = await asyncio.gather(*(_grade_slot(slot, item) for slot, item in rows))

    for idx, ((slot, item), graded) in enumerate(zip(rows, graded_results, strict=True), start=1):
        sub_val = answers.get(str(slot.id))
        answered = has_submitted_answer(sub_val)
        total_score += graded.score
        total_max += graded.max_score
        if answered:
            attempted_slot_records.append((item, sub_val, graded.is_correct, graded.score, graded.max_score))
        graded_views.append(
            GradedExamSlotView(
                slot_id=slot.id,
                position=idx,
                item_id=item.id,
                submitted_answer=sub_val if answered else None,
                expected_answer=_format_expected_answer(item),
                is_correct=graded.is_correct,
                score=float(graded.score),
                max_score=float(graded.max_score),
                reason=graded.reason if answered else "unanswered",
                solution_image_url=storage.build_public_url(item.solution_image_key),
                text=item.text,
                topic_names=topics_map.get(item.id, []),
            )
        )

    pct = (
        (total_score / total_max * Decimal("100")).quantize(Decimal("0.01"))
        if total_max > 0
        else Decimal("0.00")
    )

    exam_attempt = ExamAttempt(
        user_id=user.id,
        exam_template_id=exam_id,
        score=total_score,
        max_score=total_max,
        percentage=pct,
        review_snapshot={"items": [g.model_dump() for g in graded_views]},
        attempt_id=attempt_id,
        completed_at=now,
    )
    try:
        # SAVEPOINT handles concurrent duplicate (user_id, attempt_id) cleanly without 500
        async with db.begin_nested():
            db.add(exam_attempt)
            await db.flush()
    except IntegrityError:
        if attempt_id:
            existing_concurrent = (
                await db.execute(
                    select(ExamAttempt).where(
                        ExamAttempt.user_id == user.id,
                        ExamAttempt.attempt_id == attempt_id,
                    )
                )
            ).scalar_one_or_none()
            if existing_concurrent is not None:
                return _attempt_to_result_response(existing_concurrent, exam_title=tmpl.title, user=user)
        raise

    await db.refresh(exam_attempt)

    # Record ONLY actually answered slots in attempts, Mastery Map & FSRS review queue;
    # use exam_id (template) as review_source_ref_id so retaking the same exam never duplicates queue rows.
    for item, sub_val, is_ok, sc, mx in attempted_slot_records:
        await record_attempt(
            db,
            user=user,
            item_id=item.id,
            variant_id=None,
            context_type=AttemptContext.EXAM,
            context_id=exam_attempt.id,
            review_source_ref_id=exam_id,
            submitted_answer=sub_val,
            is_correct=is_ok,
            score=sc,
            max_score=mx,
            now=now,
        )
        if is_ok:
            await record_completion_and_streak(
                db,
                user,
                completion_key=f"item:{item.id}",
                item_id=item.id,
                source="exam",
                source_ref_id=exam_attempt.id,
                now=now,
            )

    # Clean up saved draft on successful submission
    await db.execute(
        delete(ExamDraft).where(ExamDraft.user_id == user.id, ExamDraft.exam_template_id == exam_id)
    )
    await db.flush()
    return _attempt_to_result_response(exam_attempt, exam_title=tmpl.title, user=user)


async def list_exam_history(db: AsyncSession, *, user_id: int, limit: int = 30) -> ExamHistoryResponse:
    rows = (
        await db.execute(
            select(ExamAttempt, ExamTemplate.title)
            .join(ExamTemplate, ExamTemplate.id == ExamAttempt.exam_template_id)
            .where(ExamAttempt.user_id == user_id)
            .order_by(ExamAttempt.completed_at.desc(), ExamAttempt.id.desc())
            .limit(limit)
        )
    ).all()
    return ExamHistoryResponse(
        attempts=[
            ExamHistoryItemView(
                id=att.id,
                exam_id=att.exam_template_id,
                exam_title=str(title),
                score=float(att.score),
                max_score=float(att.max_score),
                percentage=float(att.percentage),
                completed_at=att.completed_at,
            )
            for att, title in rows
        ]
    )


async def fill_missing_solution_urls(
    db: AsyncSession, result: ExamResultResponse, storage: ObjectStorage
) -> ExamResultResponse:
    """Give review items without a stored solution URL the item's current solution image.

    Attempts migrated from V1 never stored one (the ETL does not know the public media URL).
    """
    missing_ids = {entry.item_id for entry in result.items if entry.solution_image_url is None}
    if not missing_ids:
        return result
    keys = dict(
        (
            await db.execute(
                select(Item.id, Item.solution_image_key).where(
                    Item.id.in_(missing_ids), Item.solution_image_key.is_not(None)
                )
            )
        ).all()
    )
    for entry in result.items:
        if entry.solution_image_url is None and keys.get(entry.item_id):
            entry.solution_image_url = storage.build_public_url(keys[entry.item_id])
    return result


async def get_exam_attempt_detail(
    db: AsyncSession,
    *,
    user_id: int,
    attempt_id: int,
    storage: ObjectStorage,
) -> ExamResultResponse | None:
    row = (
        await db.execute(
            select(ExamAttempt, ExamTemplate.title)
            .join(ExamTemplate, ExamTemplate.id == ExamAttempt.exam_template_id)
            .where(ExamAttempt.id == attempt_id, ExamAttempt.user_id == user_id)
        )
    ).first()
    if row is None:
        return None
    attempt, title = row
    return await fill_missing_solution_urls(
        db, _attempt_to_result_response(attempt, exam_title=str(title)), storage
    )

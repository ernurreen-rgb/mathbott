"""Curriculum domain service: hierarchy queries with progress aggregation and lesson item grading."""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from qazmath.core.storage import ObjectStorage
from qazmath.db.models.bank import Item
from qazmath.db.models.curriculum import (
    Lesson,
    LessonItem,
    MiniLesson,
    Module,
    Section,
    UserLessonProgress,
)
from qazmath.db.models.enums import AttemptContext, ItemStatus
from qazmath.db.models.identity import User
from qazmath.domains.curriculum.schemas import (
    LessonCheckResponse,
    LessonDetailResponse,
    LessonItemView,
    LessonSummaryView,
    MiniLessonDetailView,
    MiniLessonSummaryView,
    ModuleDetailResponse,
    ModuleListResponse,
    ModuleSummaryView,
    SectionDetailView,
)
from qazmath.domains.learning.service import (
    build_public_item_view,
    fetch_topic_names_for_items,
    item_to_gradable,
    record_attempt,
    record_completion_and_streak,
)
from qazmath.math_engine import GradingMode, grade_answer_async


def _pct(done: int, total: int) -> int:
    if total <= 0:
        return 0
    return max(0, min(100, round((done / total) * 100)))


async def _load_user_completed_lesson_items(db: AsyncSession, user_id: int | None) -> set[int]:
    if user_id is None:
        return set()
    res = await db.execute(
        select(UserLessonProgress.lesson_item_id).where(
            UserLessonProgress.user_id == user_id,
            UserLessonProgress.status == "completed",
        )
    )
    return {int(x) for x in res.scalars().all()}


async def list_modules(db: AsyncSession, *, user_id: int | None) -> ModuleListResponse:
    modules = list(
        (await db.execute(select(Module).order_by(Module.sort_order.asc(), Module.id.asc()))).scalars().all()
    )
    if not modules:
        return ModuleListResponse(modules=[])

    sections = list((await db.execute(select(Section))).scalars().all())
    lessons = list((await db.execute(select(Lesson))).scalars().all())
    minis = list((await db.execute(select(MiniLesson))).scalars().all())
    l_items = list(
        (
            await db.execute(
                select(LessonItem)
                .join(Item, Item.id == LessonItem.item_id)
                .where(
                    LessonItem.deleted_at.is_(None),
                    Item.deleted_at.is_(None),
                    Item.status == ItemStatus.PUBLISHED,
                )
            )
        )
        .scalars()
        .all()
    )
    completed_ids = await _load_user_completed_lesson_items(db, user_id)

    sec_to_mod = {s.id: s.module_id for s in sections}
    lesson_to_mod = {ls.id: sec_to_mod.get(ls.section_id) for ls in lessons}
    mini_to_mod = {ml.id: lesson_to_mod.get(ml.lesson_id) for ml in minis}

    sec_counts: dict[int, int] = {}
    for s in sections:
        sec_counts[s.module_id] = sec_counts.get(s.module_id, 0) + 1

    totals: dict[int, int] = {}
    dones: dict[int, int] = {}
    for li in l_items:
        mod_id = (
            mini_to_mod.get(li.mini_lesson_id)
            if li.mini_lesson_id is not None
            else (sec_to_mod.get(li.section_id) if li.section_id is not None else None)
        )
        if mod_id is None:
            continue
        totals[mod_id] = totals.get(mod_id, 0) + 1
        if li.id in completed_ids:
            dones[mod_id] = dones.get(mod_id, 0) + 1

    out: list[ModuleSummaryView] = []
    for m in modules:
        t = totals.get(m.id, 0)
        d = dones.get(m.id, 0)
        out.append(
            ModuleSummaryView(
                id=m.id,
                name=m.name,
                description=m.description,
                icon=m.icon,
                sort_order=m.sort_order,
                sections_count=sec_counts.get(m.id, 0),
                total_items=t,
                completed_items=d,
                progress_percent=_pct(d, t),
            )
        )
    return ModuleListResponse(modules=out)


async def get_module_detail(
    db: AsyncSession,
    *,
    module_id: int,
    user_id: int | None,
) -> ModuleDetailResponse | None:
    module = (await db.execute(select(Module).where(Module.id == module_id))).scalar_one_or_none()
    if module is None:
        return None

    sections = list(
        (
            await db.execute(
                select(Section)
                .where(Section.module_id == module_id)
                .order_by(Section.sort_order.asc(), Section.id.asc())
            )
        )
        .scalars()
        .all()
    )
    sec_ids = [s.id for s in sections]
    lessons = (
        list(
            (
                await db.execute(
                    select(Lesson)
                    .where(Lesson.section_id.in_(sec_ids))
                    .order_by(Lesson.sort_order.asc(), Lesson.id.asc())
                )
            )
            .scalars()
            .all()
        )
        if sec_ids
        else []
    )
    lesson_ids = [ls.id for ls in lessons]
    minis = (
        list(
            (
                await db.execute(
                    select(MiniLesson)
                    .where(MiniLesson.lesson_id.in_(lesson_ids))
                    .order_by(MiniLesson.sort_order.asc(), MiniLesson.mini_index.asc(), MiniLesson.id.asc())
                )
            )
            .scalars()
            .all()
        )
        if lesson_ids
        else []
    )
    mini_ids = [ml.id for ml in minis]
    l_items = (
        list(
            (
                await db.execute(
                    select(LessonItem)
                    .join(Item, Item.id == LessonItem.item_id)
                    .where(
                        LessonItem.deleted_at.is_(None),
                        LessonItem.mini_lesson_id.in_(mini_ids),
                        Item.deleted_at.is_(None),
                        Item.status == ItemStatus.PUBLISHED,
                    )
                )
            )
            .scalars()
            .all()
        )
        if mini_ids
        else []
    )
    completed_ids = await _load_user_completed_lesson_items(db, user_id)

    mini_totals: dict[int, int] = {}
    mini_dones: dict[int, int] = {}
    for li in l_items:
        if li.mini_lesson_id is None:
            continue
        mini_totals[li.mini_lesson_id] = mini_totals.get(li.mini_lesson_id, 0) + 1
        if li.id in completed_ids:
            mini_dones[li.mini_lesson_id] = mini_dones.get(li.mini_lesson_id, 0) + 1

    minis_by_lesson: dict[int, list[MiniLessonSummaryView]] = {}
    for ml in minis:
        minis_by_lesson.setdefault(ml.lesson_id, []).append(
            MiniLessonSummaryView(
                id=ml.id,
                mini_index=ml.mini_index,
                title=ml.title,
                sort_order=ml.sort_order,
                total_items=mini_totals.get(ml.id, 0),
                completed_items=mini_dones.get(ml.id, 0),
            )
        )

    lessons_by_sec: dict[int, list[LessonSummaryView]] = {}
    for ls in lessons:
        ml_views = minis_by_lesson.get(ls.id, [])
        ls_total = sum(v.total_items for v in ml_views)
        ls_done = sum(v.completed_items for v in ml_views)
        lessons_by_sec.setdefault(ls.section_id, []).append(
            LessonSummaryView(
                id=ls.id,
                lesson_number=ls.lesson_number,
                title=ls.title,
                sort_order=ls.sort_order,
                total_items=ls_total,
                completed_items=ls_done,
                mini_lessons=ml_views,
            )
        )

    sec_views: list[SectionDetailView] = []
    mod_total = 0
    mod_done = 0
    for sec in sections:
        ls_views = lessons_by_sec.get(sec.id, [])
        s_total = sum(v.total_items for v in ls_views)
        s_done = sum(v.completed_items for v in ls_views)
        mod_total += s_total
        mod_done += s_done
        sec_views.append(
            SectionDetailView(
                id=sec.id,
                name=sec.name,
                description=sec.description,
                guide=sec.guide,
                sort_order=sec.sort_order,
                total_items=s_total,
                completed_items=s_done,
                lessons=ls_views,
            )
        )

    return ModuleDetailResponse(
        id=module.id,
        name=module.name,
        description=module.description,
        icon=module.icon,
        total_items=mod_total,
        completed_items=mod_done,
        progress_percent=_pct(mod_done, mod_total),
        sections=sec_views,
    )


async def get_lesson_detail(
    db: AsyncSession,
    *,
    lesson_id: int,
    user_id: int | None,
    storage: ObjectStorage,
) -> LessonDetailResponse | None:
    row = (
        await db.execute(
            select(Lesson, Section, Module)
            .join(Section, Section.id == Lesson.section_id)
            .join(Module, Module.id == Section.module_id)
            .where(Lesson.id == lesson_id)
        )
    ).first()
    if row is None:
        return None
    lesson, section, module = row

    minis = list(
        (
            await db.execute(
                select(MiniLesson)
                .where(MiniLesson.lesson_id == lesson.id)
                .order_by(MiniLesson.sort_order.asc(), MiniLesson.mini_index.asc(), MiniLesson.id.asc())
            )
        )
        .scalars()
        .all()
    )
    mini_ids = [ml.id for ml in minis]
    rows = (
        (
            await db.execute(
                select(LessonItem, Item)
                .join(Item, Item.id == LessonItem.item_id)
                .where(
                    LessonItem.mini_lesson_id.in_(mini_ids),
                    LessonItem.deleted_at.is_(None),
                    Item.deleted_at.is_(None),
                    Item.status == ItemStatus.PUBLISHED,
                )
                .order_by(LessonItem.sort_order.asc(), LessonItem.id.asc())
            )
        ).all()
        if mini_ids
        else []
    )

    li_ids = [int(li.id) for li, _ in rows]
    item_ids = [int(it.id) for _, it in rows]
    topics_map = await fetch_topic_names_for_items(db, item_ids)

    progress_map: dict[int, UserLessonProgress] = {}
    if user_id is not None and li_ids:
        prog_rows = (
            await db.execute(
                select(UserLessonProgress).where(
                    UserLessonProgress.user_id == user_id,
                    UserLessonProgress.lesson_item_id.in_(li_ids),
                )
            )
        ).scalars()
        progress_map = {int(p.lesson_item_id): p for p in prog_rows}

    items_by_mini: dict[int, list[LessonItemView]] = {}
    for li, item in rows:
        if li.mini_lesson_id is None:
            continue
        prog = progress_map.get(li.id)
        st = prog.status if prog is not None else "not_started"
        items_by_mini.setdefault(li.mini_lesson_id, []).append(
            LessonItemView(
                lesson_item_id=li.id,
                sort_order=li.sort_order,
                status=st,
                completed_at=prog.completed_at if prog is not None else None,
                prompt=build_public_item_view(
                    item,
                    storage=storage,
                    topic_names=topics_map.get(item.id, []),
                    include_solution=(st == "completed"),
                ),
            )
        )

    return LessonDetailResponse(
        id=lesson.id,
        module_id=module.id,
        module_name=module.name,
        section_id=section.id,
        section_name=section.name,
        lesson_number=lesson.lesson_number,
        title=lesson.title,
        mini_lessons=[
            MiniLessonDetailView(
                id=ml.id,
                mini_index=ml.mini_index,
                title=ml.title,
                sort_order=ml.sort_order,
                items=items_by_mini.get(ml.id, []),
            )
            for ml in minis
        ],
    )


async def check_lesson_item_answer(
    db: AsyncSession,
    *,
    lesson_item_id: int,
    submitted_answer: Any,
    duration_ms: int | None,
    user: User | None,
    storage: ObjectStorage,
) -> LessonCheckResponse | None:
    row = (
        await db.execute(
            select(LessonItem, Item)
            .join(Item, Item.id == LessonItem.item_id)
            .where(
                LessonItem.id == lesson_item_id,
                LessonItem.deleted_at.is_(None),
                Item.deleted_at.is_(None),
                Item.status == ItemStatus.PUBLISHED,
            )
        )
    ).first()
    if row is None:
        return None
    lesson_item, item = row

    graded = await grade_answer_async(item_to_gradable(item), submitted_answer, mode=GradingMode.BINARY)
    now = datetime.now(UTC)

    first_time_solved = False
    new_status = "completed" if graded.is_correct else "in_progress"

    # Never persist anonymous guest checks into `attempts` (prevents DB flooding)
    if user is not None:
        await record_attempt(
            db,
            user=user,
            item_id=item.id,
            variant_id=None,
            context_type=AttemptContext.LESSON,
            context_id=lesson_item.id,
            submitted_answer=submitted_answer,
            is_correct=graded.is_correct,
            score=graded.score,
            max_score=graded.max_score,
            duration_ms=duration_ms,
            now=now,
        )

        if graded.is_correct:
            # Atomic UPSERT eliminates IntegrityError 500 under concurrent double-submits
            upsert_completed = (
                pg_insert(UserLessonProgress)
                .values(
                    user_id=user.id,
                    lesson_item_id=lesson_item.id,
                    status="completed",
                    completed_at=now,
                    created_at=now,
                    updated_at=now,
                )
                .on_conflict_do_update(
                    index_elements=["user_id", "lesson_item_id"],
                    set_={
                        "status": "completed",
                        "completed_at": func.coalesce(UserLessonProgress.completed_at, now),
                        "updated_at": now,
                    },
                )
            )
            await db.execute(upsert_completed)

            first_time_solved = await record_completion_and_streak(
                db,
                user,
                completion_key=f"item:{item.id}",
                item_id=item.id,
                source="lesson",
                source_ref_id=lesson_item.id,
                now=now,
            )
        else:
            upsert_in_progress = (
                pg_insert(UserLessonProgress)
                .values(
                    user_id=user.id,
                    lesson_item_id=lesson_item.id,
                    status="in_progress",
                    created_at=now,
                    updated_at=now,
                )
                .on_conflict_do_nothing(index_elements=["user_id", "lesson_item_id"])
            )
            await db.execute(upsert_in_progress)
            existing_status = (
                await db.execute(
                    select(UserLessonProgress.status).where(
                        UserLessonProgress.user_id == user.id,
                        UserLessonProgress.lesson_item_id == lesson_item.id,
                    )
                )
            ).scalar_one_or_none()
            if existing_status is not None:
                new_status = str(existing_status)
        await db.flush()

    return LessonCheckResponse(
        lesson_item_id=lesson_item.id,
        is_correct=graded.is_correct,
        reason=graded.reason,
        status=new_status,
        solution_image_url=storage.build_public_url(item.solution_image_key) if graded.is_correct else None,
        streak=user.streak if user is not None else None,
        total_solved=user.total_solved if user is not None else None,
        first_time_solved=first_time_solved,
    )

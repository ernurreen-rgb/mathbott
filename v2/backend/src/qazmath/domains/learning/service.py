"""Shared Student Learning Engine: safe projections, streak/completions, Mastery Map, FSRS scheduling."""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Any
from zoneinfo import ZoneInfo

from sqlalchemy import and_, func, or_, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from qazmath.core.storage import ObjectStorage
from qazmath.db.models.announcements import Announcement, AnnouncementDismissal
from qazmath.db.models.bank import Item, ItemTopic, ItemVariant, Topic
from qazmath.db.models.curriculum import UserItemCompletion
from qazmath.db.models.enums import AnswerMode, AttemptContext, ItemStatus, ReviewStatus
from qazmath.db.models.exams import ExamAttempt
from qazmath.db.models.identity import User
from qazmath.db.models.learning import Attempt, ItemReport, ReviewQueue, UserTopicMastery
from qazmath.domains.learning.fsrs import INITIAL_DIFFICULTY, INITIAL_STABILITY_DAYS, schedule_review
from qazmath.domains.learning.schemas import (
    ActiveAnnouncementView,
    MasteryMapResponse,
    OptionView,
    PublicItemView,
    ReviewQueueEntryView,
    ReviewQueueResponse,
    ReviewSubmitResponse,
    StudentDashboardResponse,
    SubquestionView,
    TopicMasteryNode,
)
from qazmath.math_engine import GradableItem, GradingMode, grade_answer_async

ALMATY_TZ = ZoneInfo("Asia/Almaty")
WEAK_MASTERY_THRESHOLD = 70


def almaty_today(now: datetime | None = None) -> date:
    """Return current calendar date in Asia/Almaty (UTC+5) for Kazakhstan streak accuracy."""
    ref = now or datetime.now(UTC)
    return ref.astimezone(ALMATY_TZ).date()


def build_public_item_view(
    item: Item,
    *,
    storage: ObjectStorage,
    topic_names: list[str] | None = None,
    variant: ItemVariant | None = None,
    include_solution: bool = False,
) -> PublicItemView:
    """Project an Item (or its twin ItemVariant) into a student-safe view with ZERO answer_key leakage."""
    src_payload = variant.payload if variant is not None else item.payload
    raw_options = src_payload.get("options") if isinstance(src_payload, dict) else []
    options: list[OptionView] = []
    # Never leak choice option texts (including the correct answer) over the wire in WRITTEN mode
    if item.answer_mode == AnswerMode.CHOICES and isinstance(raw_options, list):
        for opt in raw_options:
            if isinstance(opt, dict) and opt.get("label"):
                options.append(OptionView(label=str(opt["label"]), text=str(opt.get("text") or "")))

    raw_subs = src_payload.get("subquestions") if isinstance(src_payload, dict) else []
    subquestions: list[SubquestionView] = []
    if isinstance(raw_subs, list):
        for sq in raw_subs:
            if isinstance(sq, dict):
                # Deliberately drop `correct` or any answer-key metadata!
                subquestions.append(SubquestionView(text=str(sq.get("text") or "")))

    img_key = variant.image_key if variant is not None else item.image_key
    sol_key = variant.solution_image_key if variant is not None else item.solution_image_key

    return PublicItemView(
        item_id=item.id,
        variant_id=variant.id if variant is not None else None,
        kind=item.kind,
        answer_mode=item.answer_mode,
        difficulty=item.difficulty,
        text=variant.text if variant is not None else item.text,
        text_scale=variant.text_scale if variant is not None else item.text_scale,
        options=options,
        subquestions=subquestions,
        context_text=str(src_payload["context_text"])
        if isinstance(src_payload, dict) and src_payload.get("context_text")
        else None,
        context_title=str(src_payload["context_title"])
        if isinstance(src_payload, dict) and src_payload.get("context_title")
        else None,
        image_url=storage.build_public_url(img_key),
        solution_image_url=storage.build_public_url(sol_key) if include_solution else None,
        is_quant_comp=item.is_quant_comp,
        topic_names=list(topic_names or []),
    )


def item_to_gradable(item: Item, *, variant: ItemVariant | None = None) -> GradableItem:
    return GradableItem(
        kind=item.kind,
        answer_mode=item.answer_mode,
        payload=dict((variant.payload if variant is not None else item.payload) or {}),
        answer_key=dict((variant.answer_key if variant is not None else item.answer_key) or {}),
    )


async def fetch_topic_names_for_items(db: AsyncSession, item_ids: list[int]) -> dict[int, list[str]]:
    if not item_ids:
        return {}
    stmt = (
        select(ItemTopic.item_id, Topic.name)
        .join(Topic, Topic.id == ItemTopic.topic_id)
        .where(ItemTopic.item_id.in_(item_ids))
        .order_by(Topic.path, Topic.id)
    )
    rows = (await db.execute(stmt)).all()
    mapping: dict[int, list[str]] = {}
    for iid, tname in rows:
        mapping.setdefault(int(iid), []).append(str(tname))
    return mapping


async def record_completion_and_streak(
    db: AsyncSession,
    user: User,
    *,
    completion_key: str,
    item_id: int | None,
    source: str,
    source_ref_id: int | None,
    now: datetime | None = None,
) -> bool:
    """Idempotently credit `total_solved` once per `completion_key` and advance Asia/Almaty daily streak."""
    ts = now or datetime.now(UTC)
    today = almaty_today(ts)

    # Update daily streak whenever the student solves any problem today
    if user.last_streak_on is None:
        user.streak = 1
        user.last_streak_on = today
    elif user.last_streak_on == today:
        if user.streak == 0:
            user.streak = 1
    elif user.last_streak_on == today - timedelta(days=1):
        user.streak += 1
        user.last_streak_on = today
    elif user.last_streak_on < today - timedelta(days=1):
        user.streak = 1
        user.last_streak_on = today

    user.last_active_at = ts

    stmt = (
        pg_insert(UserItemCompletion)
        .values(
            user_id=user.id,
            completion_key=completion_key,
            item_id=item_id,
            source=source,
            source_ref_id=source_ref_id,
            completed_at=ts,
        )
        .on_conflict_do_nothing(index_elements=["user_id", "completion_key"])
        .returning(UserItemCompletion.id)
    )
    inserted_id = (await db.execute(stmt)).scalar_one_or_none()
    if inserted_id is not None:
        user.total_solved += 1
        await db.flush()
        return True
    await db.flush()
    return False


async def recompute_user_mastery_for_item(
    db: AsyncSession,
    *,
    user_id: int,
    item_id: int,
) -> None:
    """Incrementally refresh `user_topic_mastery` for every topic linked to `item_id`."""
    topic_ids_res = await db.execute(select(ItemTopic.topic_id).where(ItemTopic.item_id == item_id))
    topic_ids = [int(tid) for tid in topic_ids_res.scalars().all()]
    if not topic_ids:
        return

    for topic_id in topic_ids:
        stmt = (
            select(Attempt.item_id, Attempt.is_correct, Attempt.created_at)
            .join(ItemTopic, ItemTopic.item_id == Attempt.item_id)
            .where(
                Attempt.user_id == user_id,
                ItemTopic.topic_id == topic_id,
                Attempt.item_id.is_not(None),
            )
            .order_by(Attempt.created_at.asc(), Attempt.id.asc())
        )
        rows = (await db.execute(stmt)).all()
        if not rows:
            continue

        first_by_item: dict[int, bool] = {}
        latest_by_item: dict[int, bool] = {}
        history: list[bool] = []
        last_ts: datetime | None = None

        for att_item_id, is_ok, created_at in rows:
            if att_item_id is None:
                continue
            iid = int(att_item_id)
            ok = bool(is_ok)
            if iid not in first_by_item:
                first_by_item[iid] = ok
            latest_by_item[iid] = ok
            history.append(ok)
            if last_ts is None or created_at > last_ts:
                last_ts = created_at

        ft_total = len(first_by_item)
        ft_correct = sum(1 for v in first_by_item.values() if v)
        weak_count = sum(1 for v in latest_by_item.values() if not v)
        ft_rate = (ft_correct / ft_total) if ft_total > 0 else 0.0
        recent = history[-10:]
        recent_rate = sum(1 for v in recent if v) / len(recent)
        mastery_score = max(0, min(100, round((0.7 * ft_rate + 0.3 * recent_rate) * 100)))

        upsert = (
            pg_insert(UserTopicMastery)
            .values(
                user_id=user_id,
                topic_id=topic_id,
                attempts_total=len(history),
                first_try_total=ft_total,
                first_try_correct=ft_correct,
                mastery_score=mastery_score,
                weak_items_count=weak_count,
                last_practiced_at=last_ts,
            )
            .on_conflict_do_update(
                index_elements=["user_id", "topic_id"],
                set_={
                    "attempts_total": len(history),
                    "first_try_total": ft_total,
                    "first_try_correct": ft_correct,
                    "mastery_score": mastery_score,
                    "weak_items_count": weak_count,
                    "last_practiced_at": last_ts,
                },
            )
        )
        await db.execute(upsert)


async def enqueue_mistake_for_review(
    db: AsyncSession,
    *,
    user_id: int,
    item_id: int,
    source_context: AttemptContext,
    source_ref_id: int,
    now: datetime | None = None,
) -> None:
    """Add a mistake from a Lesson, Exam or Quiz to the review queue, or apply it as a lapse.

    A new card starts in the FSRS state of a first rating Again and is due at once. A card that
    already exists keeps its memory history: the new mistake is scored as an Again review, and
    the card becomes due at once again.
    """
    ts = now or datetime.now(UTC)
    key = (
        ReviewQueue.user_id == user_id,
        ReviewQueue.item_id == item_id,
        ReviewQueue.source_context == source_context,
        ReviewQueue.source_ref_id == source_ref_id,
    )
    inserted = (
        await db.execute(
            pg_insert(ReviewQueue)
            .values(
                user_id=user_id,
                item_id=item_id,
                source_context=source_context,
                source_ref_id=source_ref_id,
                status=ReviewStatus.PENDING,
                tried_variant_ids=[],
                stability_days=INITIAL_STABILITY_DAYS,
                difficulty=INITIAL_DIFFICULTY,
                repetitions=0,
                next_review_at=ts,
                created_at=ts,
                updated_at=ts,
            )
            .on_conflict_do_nothing(index_elements=["user_id", "item_id", "source_context", "source_ref_id"])
            .returning(ReviewQueue.id)
        )
    ).scalar_one_or_none()
    if inserted is not None:
        return

    card = (
        await db.execute(
            select(ReviewQueue).where(*key).with_for_update().execution_options(populate_existing=True)
        )
    ).scalar_one()
    lapse = schedule_review(
        stability_days=card.stability_days,
        difficulty=card.difficulty,
        repetitions=card.repetitions,
        last_reviewed_at=card.updated_at,
        now=ts,
        is_correct=False,
    )
    card.status = ReviewStatus.PENDING
    card.stability_days = lapse.stability_days
    card.difficulty = lapse.difficulty
    card.repetitions = 0
    card.next_review_at = ts
    card.updated_at = ts


async def record_attempt(
    db: AsyncSession,
    *,
    user: User | None,
    item_id: int | None,
    variant_id: int | None,
    context_type: AttemptContext,
    context_id: int,
    submitted_answer: Any,
    is_correct: bool,
    score: Decimal,
    max_score: Decimal,
    duration_ms: int | None = None,
    participant_id: int | None = None,
    review_source_ref_id: int | None = None,
    now: datetime | None = None,
) -> Attempt:
    """Append an attempt, update Student Mastery Map, and enqueue mistakes into FSRS review queue."""
    ts = now or datetime.now(UTC)
    attempt = Attempt(
        user_id=user.id if user is not None else None,
        item_id=item_id,
        variant_id=variant_id,
        context_type=context_type,
        context_id=context_id,
        participant_id=participant_id,
        submitted_answer={"value": submitted_answer},
        is_correct=is_correct,
        score=score,
        max_score=max_score,
        duration_ms=duration_ms,
        created_at=ts,
    )
    db.add(attempt)
    await db.flush()

    if user is not None and item_id is not None:
        await recompute_user_mastery_for_item(db, user_id=user.id, item_id=item_id)
        if not is_correct and context_type in (
            AttemptContext.LESSON,
            AttemptContext.EXAM,
            AttemptContext.QUIZ_LIVE,
            AttemptContext.QUIZ_SOLO,
        ):
            await enqueue_mistake_for_review(
                db,
                user_id=user.id,
                item_id=item_id,
                source_context=context_type,
                source_ref_id=review_source_ref_id if review_source_ref_id is not None else context_id,
                now=ts,
            )

    return attempt


def _select_variant_from_pool(
    variants: list[ItemVariant],
    tried_variant_ids: list[int],
) -> ItemVariant | None:
    if not variants:
        return None
    tried_set = set(tried_variant_ids)
    for var in variants:
        if var.id not in tried_set:
            return var
    return variants[0]


async def fetch_approved_variants_for_items(
    db: AsyncSession,
    item_ids: list[int],
) -> dict[int, list[ItemVariant]]:
    """Batch-load approved twins for multiple parent items in one query (eliminates N+1)."""
    if not item_ids:
        return {}
    stmt = (
        select(ItemVariant)
        .where(
            ItemVariant.parent_item_id.in_(item_ids),
            ItemVariant.status == "approved",
            ItemVariant.deleted_at.is_(None),
        )
        .order_by(ItemVariant.parent_item_id.asc(), ItemVariant.sort_order.asc(), ItemVariant.id.asc())
    )
    mapping: dict[int, list[ItemVariant]] = {}
    for var in (await db.execute(stmt)).scalars().all():
        mapping.setdefault(int(var.parent_item_id), []).append(var)
    return mapping


async def pick_variant_for_review(
    db: AsyncSession,
    *,
    item_id: int,
    tried_variant_ids: list[int],
) -> ItemVariant | None:
    """Choose an untried approved number-only twin for mistake review (or None to use primary item)."""
    variants_map = await fetch_approved_variants_for_items(db, [item_id])
    return _select_variant_from_pool(variants_map.get(item_id, []), tried_variant_ids)


async def get_due_reviews_count(db: AsyncSession, user_id: int, *, now: datetime | None = None) -> int:
    ts = now or datetime.now(UTC)
    stmt = (
        select(func.count(ReviewQueue.id))
        .join(Item, Item.id == ReviewQueue.item_id)
        .where(
            ReviewQueue.user_id == user_id,
            ReviewQueue.status.in_([ReviewStatus.PENDING, ReviewStatus.WEAK, ReviewStatus.SCHEDULED]),
            or_(ReviewQueue.next_review_at.is_(None), ReviewQueue.next_review_at <= ts),
            Item.deleted_at.is_(None),
            Item.status == ItemStatus.PUBLISHED,
        )
    )
    return int((await db.execute(stmt)).scalar_one() or 0)


async def get_mastery_map(
    db: AsyncSession,
    user_id: int,
    *,
    weak_only: bool = False,
) -> MasteryMapResponse:
    stmt = (
        select(Topic, UserTopicMastery)
        .join(
            UserTopicMastery,
            and_(UserTopicMastery.topic_id == Topic.id, UserTopicMastery.user_id == user_id),
            isouter=True,
        )
        .order_by(Topic.path.asc(), Topic.id.asc())
    )
    rows = (await db.execute(stmt)).all()

    nodes: list[TopicMasteryNode] = []
    practiced_scores: list[int] = []
    weak_topics = 0

    for topic, mastery in rows:
        attempts_total = int(mastery.attempts_total) if mastery is not None else 0
        score = int(mastery.mastery_score) if mastery is not None else 0
        if attempts_total > 0:
            practiced_scores.append(score)
            if score < WEAK_MASTERY_THRESHOLD:
                weak_topics += 1
        if weak_only and (attempts_total == 0 or score >= WEAK_MASTERY_THRESHOLD):
            continue
        nodes.append(
            TopicMasteryNode(
                topic_id=topic.id,
                parent_id=topic.parent_id,
                name=topic.name,
                path=str(topic.path),
                attempts_total=attempts_total,
                first_try_total=int(mastery.first_try_total) if mastery is not None else 0,
                first_try_correct=int(mastery.first_try_correct) if mastery is not None else 0,
                mastery_score=score,
                weak_items_count=int(mastery.weak_items_count) if mastery is not None else 0,
                last_practiced_at=mastery.last_practiced_at if mastery is not None else None,
            )
        )

    overall = round(sum(practiced_scores) / len(practiced_scores)) if practiced_scores else 0
    due_count = await get_due_reviews_count(db, user_id)
    return MasteryMapResponse(
        overall_score=overall,
        topics_practiced=len(practiced_scores),
        weak_topics_count=weak_topics,
        due_reviews_count=due_count,
        topics=nodes,
    )


async def get_review_queue(
    db: AsyncSession,
    *,
    user_id: int,
    storage: ObjectStorage,
    source_context: AttemptContext | None = None,
    include_upcoming: bool = False,
    limit: int = 20,
) -> ReviewQueueResponse:
    now = datetime.now(UTC)
    active_statuses = [ReviewStatus.PENDING, ReviewStatus.WEAK, ReviewStatus.SCHEDULED]

    counts_stmt = (
        select(
            func.count(ReviewQueue.id),
            func.count(ReviewQueue.id).filter(
                or_(ReviewQueue.next_review_at.is_(None), ReviewQueue.next_review_at <= now)
            ),
        )
        .join(Item, Item.id == ReviewQueue.item_id)
        .where(
            ReviewQueue.user_id == user_id,
            ReviewQueue.status.in_(active_statuses),
            Item.deleted_at.is_(None),
            Item.status == ItemStatus.PUBLISHED,
        )
    )
    total_active_raw, due_count_raw = (await db.execute(counts_stmt)).one()
    total_active = int(total_active_raw or 0)
    due_count = int(due_count_raw or 0)

    stmt = (
        select(ReviewQueue, Item)
        .join(Item, Item.id == ReviewQueue.item_id)
        .where(
            ReviewQueue.user_id == user_id,
            ReviewQueue.status.in_(active_statuses),
            Item.deleted_at.is_(None),
            Item.status == ItemStatus.PUBLISHED,
        )
    )
    if source_context is not None:
        stmt = stmt.where(ReviewQueue.source_context == source_context)
    if not include_upcoming:
        stmt = stmt.where(or_(ReviewQueue.next_review_at.is_(None), ReviewQueue.next_review_at <= now))
    stmt = stmt.order_by(ReviewQueue.next_review_at.asc().nullsfirst(), ReviewQueue.id.asc()).limit(limit)

    rows = (await db.execute(stmt)).all()
    item_ids = list({int(item.id) for _, item in rows})
    topics_map = await fetch_topic_names_for_items(db, item_ids)
    variants_map = await fetch_approved_variants_for_items(db, item_ids)

    entries: list[ReviewQueueEntryView] = []
    for rq, item in rows:
        variant = _select_variant_from_pool(
            variants_map.get(int(item.id), []), list(rq.tried_variant_ids or [])
        )
        prompt = build_public_item_view(
            item,
            storage=storage,
            topic_names=topics_map.get(item.id, []),
            variant=variant,
            include_solution=False,
        )
        entries.append(
            ReviewQueueEntryView(
                queue_id=rq.id,
                item_id=item.id,
                variant_id=variant.id if variant is not None else None,
                source_context=rq.source_context,
                source_ref_id=rq.source_ref_id,
                status=rq.status,
                stability_days=rq.stability_days,
                repetitions=rq.repetitions,
                next_review_at=rq.next_review_at,
                prompt=prompt,
            )
        )

    return ReviewQueueResponse(due_count=due_count, total_active=total_active, items=entries)


async def submit_review_answer(
    db: AsyncSession,
    *,
    user: User,
    queue_id: int,
    submitted_answer: Any,
    variant_id: int | None,
    duration_ms: int | None,
    storage: ObjectStorage,
) -> ReviewSubmitResponse | None:
    stmt = (
        select(ReviewQueue, Item)
        .join(Item, Item.id == ReviewQueue.item_id)
        .where(
            ReviewQueue.id == queue_id,
            ReviewQueue.user_id == user.id,
            Item.deleted_at.is_(None),
            Item.status == ItemStatus.PUBLISHED,
        )
    )
    row = (await db.execute(stmt)).first()
    if row is None:
        return None
    rq, item = row

    variant: ItemVariant | None = None
    if variant_id is not None:
        v_res = await db.execute(
            select(ItemVariant).where(
                ItemVariant.id == variant_id,
                ItemVariant.parent_item_id == item.id,
                ItemVariant.deleted_at.is_(None),
            )
        )
        variant = v_res.scalar_one_or_none()

    graded = await grade_answer_async(
        item_to_gradable(item, variant=variant),
        submitted_answer,
        mode=GradingMode.BINARY,
    )
    now = datetime.now(UTC)

    await record_attempt(
        db,
        user=user,
        item_id=item.id,
        variant_id=variant.id if variant is not None else None,
        context_type=AttemptContext.REVIEW,
        context_id=rq.id,
        submitted_answer=submitted_answer,
        is_correct=graded.is_correct,
        score=graded.score,
        max_score=graded.max_score,
        duration_ms=duration_ms,
        now=now,
    )

    schedule = schedule_review(
        stability_days=rq.stability_days,
        difficulty=rq.difficulty,
        repetitions=rq.repetitions,
        last_reviewed_at=rq.updated_at,
        now=now,
        is_correct=graded.is_correct,
    )
    rq.status = schedule.status
    rq.stability_days = schedule.stability_days
    rq.difficulty = schedule.difficulty
    rq.repetitions = schedule.repetitions
    rq.next_review_at = schedule.next_review_at
    rq.updated_at = now
    if variant is not None and variant.id not in (rq.tried_variant_ids or []):
        rq.tried_variant_ids = [*list(rq.tried_variant_ids or []), variant.id]

    if graded.is_correct:
        await record_completion_and_streak(
            db,
            user,
            completion_key=f"item:{item.id}",
            item_id=item.id,
            source="review",
            source_ref_id=rq.id,
            now=now,
        )

    await db.flush()
    sol_key = variant.solution_image_key if variant is not None else item.solution_image_key
    return ReviewSubmitResponse(
        queue_id=rq.id,
        is_correct=graded.is_correct,
        reason=graded.reason,
        new_status=schedule.status,
        stability_days=schedule.stability_days,
        repetitions=schedule.repetitions,
        next_review_at=schedule.next_review_at,
        solution_image_url=storage.build_public_url(sol_key),
        streak=user.streak,
        total_solved=user.total_solved,
    )


async def get_active_announcement(db: AsyncSession, user_id: int) -> ActiveAnnouncementView | None:
    dismissed_subq = select(AnnouncementDismissal.announcement_id).where(
        AnnouncementDismissal.user_id == user_id
    )
    stmt = (
        select(Announcement)
        .where(Announcement.ended_at.is_(None), Announcement.id.not_in(dismissed_subq))
        .order_by(Announcement.id.desc())
        .limit(1)
    )
    ann = (await db.execute(stmt)).scalar_one_or_none()
    if ann is None:
        return None
    return ActiveAnnouncementView(
        id=ann.id,
        title=ann.title,
        body=ann.body,
        link_path=ann.link_path,
        created_at=ann.created_at,
    )


async def dismiss_announcement(db: AsyncSession, *, user_id: int, announcement_id: int) -> bool:
    exists = (
        await db.execute(select(Announcement.id).where(Announcement.id == announcement_id))
    ).scalar_one_or_none()
    if exists is None:
        return False
    stmt = (
        pg_insert(AnnouncementDismissal)
        .values(announcement_id=announcement_id, user_id=user_id)
        .on_conflict_do_nothing(index_elements=["announcement_id", "user_id"])
    )
    await db.execute(stmt)
    return True


async def create_item_report(
    db: AsyncSession,
    *,
    user_id: int,
    surface: str,
    item_id: int | None,
    context_ref_id: int | None,
    message: str,
) -> ItemReport:
    report = ItemReport(
        surface=surface,
        user_id=user_id,
        item_id=item_id,
        context_ref_id=context_ref_id,
        message=message.strip(),
        status="pending",
    )
    db.add(report)
    await db.flush()
    await db.refresh(report)
    return report


async def get_student_dashboard(db: AsyncSession, user: User) -> StudentDashboardResponse:
    mastery = await get_mastery_map(db, user.id, weak_only=False)
    weak_nodes = sorted(
        [t for t in mastery.topics if t.attempts_total > 0 and t.mastery_score < WEAK_MASTERY_THRESHOLD],
        key=lambda t: (t.mastery_score, -t.weak_items_count),
    )[:5]
    exams_count = int(
        (
            await db.execute(select(func.count(ExamAttempt.id)).where(ExamAttempt.user_id == user.id))
        ).scalar_one()
        or 0
    )
    announcement = await get_active_announcement(db, user.id)
    return StudentDashboardResponse(
        streak=user.streak,
        total_solved=user.total_solved,
        due_reviews_count=mastery.due_reviews_count,
        overall_mastery_score=mastery.overall_score,
        topics_practiced=mastery.topics_practiced,
        weak_topics=weak_nodes,
        exams_completed=exams_count,
        active_announcement=announcement,
    )

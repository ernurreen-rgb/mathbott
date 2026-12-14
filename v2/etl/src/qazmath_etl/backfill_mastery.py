"""Student Mastery Map & unified FSRS Review Queue backfill from migrated attempts."""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any


@dataclass(frozen=True, slots=True)
class AttemptRecord:
    user_id: int
    item_id: int
    context_type: str
    context_id: int
    is_correct: bool
    created_at: datetime


def compute_mastery_rows(
    attempts: list[AttemptRecord],
    item_to_topics: dict[int, list[int]],
) -> list[dict[str, Any]]:
    """Compute per-(user, topic) mastery projections (`0..100`) from chronological attempts.

    Uses 70% first-try accuracy + 30% recent-attempt accuracy (last 10 attempts per topic)
    so the Student Mastery Map reflects both cold-start skill and improvement after review.
    """
    ordered = sorted(attempts, key=lambda a: a.created_at)

    # Track per-(user, topic) aggregates
    # first_seen[(user_id, topic_id, item_id)] -> bool (first attempt result)
    first_seen: dict[tuple[int, int, int], bool] = {}
    latest_item_state: dict[tuple[int, int, int], bool] = {}
    topic_attempts: dict[tuple[int, int], list[bool]] = defaultdict(list)
    last_practiced: dict[tuple[int, int], datetime] = {}

    for att in ordered:
        topics = item_to_topics.get(att.item_id)
        if not topics:
            continue
        for topic_id in topics:
            ut = (att.user_id, topic_id)
            uti = (att.user_id, topic_id, att.item_id)
            if uti not in first_seen:
                first_seen[uti] = att.is_correct
            latest_item_state[uti] = att.is_correct
            topic_attempts[ut].append(att.is_correct)
            prev_ts = last_practiced.get(ut)
            if prev_ts is None or att.created_at > prev_ts:
                last_practiced[ut] = att.created_at

    # Aggregate first-try & weak item counts per (user_id, topic_id)
    first_try_totals: dict[tuple[int, int], int] = defaultdict(int)
    first_try_corrects: dict[tuple[int, int], int] = defaultdict(int)
    weak_counts: dict[tuple[int, int], int] = defaultdict(int)

    for (uid, tid, _iid), was_first_correct in first_seen.items():
        first_try_totals[(uid, tid)] += 1
        if was_first_correct:
            first_try_corrects[(uid, tid)] += 1

    for (uid, tid, _iid), latest_ok in latest_item_state.items():
        if not latest_ok:
            weak_counts[(uid, tid)] += 1

    rows: list[dict[str, Any]] = []
    for (uid, tid), history in sorted(topic_attempts.items()):
        ft_total = first_try_totals[(uid, tid)]
        ft_correct = first_try_corrects[(uid, tid)]
        ft_rate = (ft_correct / ft_total) if ft_total > 0 else 0.0
        recent_slice = history[-10:]
        recent_rate = sum(1 for ok in recent_slice if ok) / len(recent_slice)
        mastery_score = max(0, min(100, round((0.7 * ft_rate + 0.3 * recent_rate) * 100)))
        rows.append(
            {
                "user_id": uid,
                "topic_id": tid,
                "attempts_total": len(history),
                "first_try_total": ft_total,
                "first_try_correct": ft_correct,
                "mastery_score": mastery_score,
                "weak_items_count": weak_counts[(uid, tid)],
                "last_practiced_at": last_practiced[(uid, tid)],
            }
        )
    return rows


def compute_review_queue_from_attempts(
    attempts: list[AttemptRecord],
    *,
    now: datetime | None = None,
) -> list[dict[str, Any]]:
    """Backfill unified `review_queue` entries for mistakes across lessons, exams, and quizzes.

    If a student failed an item in any context and has not yet solved it later, schedules it as
    `pending` (due immediately); if solved later, marks it `scheduled` with FSRS stability 3 days.
    """
    ref_now = now or datetime.now(UTC)
    ordered = sorted(attempts, key=lambda a: a.created_at)

    # Track the latest solve timestamp per (user_id, item_id) across all surfaces
    latest_correct_at: dict[tuple[int, int], datetime] = {}
    for att in ordered:
        if att.is_correct:
            key = (att.user_id, att.item_id)
            prev = latest_correct_at.get(key)
            if prev is None or att.created_at > prev:
                latest_correct_at[key] = att.created_at

    # Deduplicate by (user_id, item_id, source_context, source_ref_id)
    mistakes: dict[tuple[int, int, str, int], AttemptRecord] = {}
    for att in ordered:
        if not att.is_correct and att.context_type in ("lesson", "exam", "quiz_live", "quiz_solo"):
            m_key = (att.user_id, att.item_id, att.context_type, att.context_id)
            mistakes[m_key] = att

    rows: list[dict[str, Any]] = []
    for (uid, iid, ctx, ref_id), att in sorted(mistakes.items()):
        solved_after = latest_correct_at.get((uid, iid))
        if solved_after is not None and solved_after > att.created_at:
            status = "scheduled"
            stability_days = 3.0
            repetitions = 1
            next_review_at = solved_after + timedelta(days=3)
        else:
            status = "pending"
            stability_days = 1.0
            repetitions = 0
            next_review_at = ref_now

        rows.append(
            {
                "user_id": uid,
                "item_id": iid,
                "source_context": ctx,
                "source_ref_id": ref_id,
                "status": status,
                "tried_variant_ids": [],
                "stability_days": stability_days,
                "repetitions": repetitions,
                "next_review_at": next_review_at,
                "created_at": att.created_at,
                "updated_at": solved_after or att.created_at,
            }
        )
    return rows

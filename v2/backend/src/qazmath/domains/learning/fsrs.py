"""FSRS-4.5 scheduler for the unified mistake-review queue.

Free Spaced Repetition Scheduler v4.5 (open-spaced-repetition) with its published default
parameters. Student answers are graded right or wrong only, so a correct review is rated
Good (3) and a wrong one Again (1). Every queue card is born from a mistake, so a new card
starts in the state FSRS gives a card whose first rating was Again.

A card is resolved once its stability reaches 21 days, so it is the spacing of correct
answers that resolves it, not their count: answering again before the card is due gives
almost no stability gain.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from datetime import datetime, timedelta

from qazmath.db.models.enums import ReviewStatus

# FSRS-4.5 default parameters w0..w16.
FSRS_WEIGHTS: tuple[float, ...] = (
    0.4872,
    1.4003,
    3.7145,
    13.8206,
    5.1618,
    1.2298,
    0.8975,
    0.031,
    1.6474,
    0.1367,
    1.0461,
    2.1072,
    0.0793,
    0.3246,
    1.587,
    0.2272,
    2.8755,
)
DECAY = -0.5
FACTOR = 19 / 81  # chosen so that retrievability is exactly 0.9 when elapsed time equals stability
TARGET_RETENTION = 0.9
RESOLVED_STABILITY_DAYS = 21.0
MIN_STABILITY_DAYS = 0.1
MAX_STABILITY_DAYS = 36500.0
MIN_DIFFICULTY = 1.0
MAX_DIFFICULTY = 10.0

RATING_AGAIN = 1
RATING_GOOD = 3

_W = FSRS_WEIGHTS


def _clamp_stability(value: float) -> float:
    return min(MAX_STABILITY_DAYS, max(MIN_STABILITY_DAYS, value))


def _clamp_difficulty(value: float) -> float:
    return min(MAX_DIFFICULTY, max(MIN_DIFFICULTY, value))


def initial_difficulty(rating: int) -> float:
    return _clamp_difficulty(_W[4] - (rating - 3) * _W[5])


# State of a brand-new queue card: a first review rated Again.
INITIAL_STABILITY_DAYS = _W[0]
INITIAL_DIFFICULTY = round(initial_difficulty(RATING_AGAIN), 4)


def retrievability(elapsed_days: float, stability_days: float) -> float:
    """Probability of recall after `elapsed_days`: R(t, S) = (1 + FACTOR * t / S) ^ DECAY."""
    return float((1.0 + FACTOR * max(0.0, elapsed_days) / stability_days) ** DECAY)


def next_interval_days(stability_days: float) -> float:
    """Days until retrievability falls to TARGET_RETENTION (equals S when the target is 0.9)."""
    return float(stability_days / FACTOR * (TARGET_RETENTION ** (1.0 / DECAY) - 1.0))


def next_difficulty(difficulty: float, rating: int) -> float:
    shifted = difficulty - _W[6] * (rating - 3)
    return _clamp_difficulty(_W[7] * _W[4] + (1.0 - _W[7]) * shifted)


def stability_after_recall(difficulty: float, stability_days: float, recall: float) -> float:
    growth = (
        math.exp(_W[8])
        * (11.0 - difficulty)
        * stability_days ** (-_W[9])
        * (math.exp(_W[10] * (1.0 - recall)) - 1.0)
    )
    return float(stability_days * (1.0 + growth))


def stability_after_lapse(difficulty: float, stability_days: float, recall: float) -> float:
    forget = (
        _W[11]
        * difficulty ** (-_W[12])
        * ((stability_days + 1.0) ** _W[13] - 1.0)
        * math.exp(_W[14] * (1.0 - recall))
    )
    return float(min(stability_days, forget))


@dataclass(frozen=True, slots=True)
class ReviewSchedule:
    status: ReviewStatus
    stability_days: float
    difficulty: float
    repetitions: int
    next_review_at: datetime | None


def schedule_review(
    *,
    stability_days: float | None,
    difficulty: float | None,
    repetitions: int,
    last_reviewed_at: datetime | None,
    now: datetime,
    is_correct: bool,
) -> ReviewSchedule:
    """Advance one card after a graded review (correct = Good, wrong = Again)."""
    stability = _clamp_stability(float(stability_days or INITIAL_STABILITY_DAYS))
    diff = _clamp_difficulty(float(difficulty or INITIAL_DIFFICULTY))
    elapsed = 0.0 if last_reviewed_at is None else (now - last_reviewed_at).total_seconds() / 86400.0
    recall = retrievability(elapsed, stability)

    if is_correct:
        new_stability = _clamp_stability(stability_after_recall(diff, stability, recall))
        new_difficulty = next_difficulty(diff, RATING_GOOD)
        new_repetitions = max(0, repetitions) + 1
        if new_stability >= RESOLVED_STABILITY_DAYS:
            return ReviewSchedule(
                status=ReviewStatus.RESOLVED,
                stability_days=round(new_stability, 4),
                difficulty=round(new_difficulty, 4),
                repetitions=new_repetitions,
                next_review_at=None,
            )
        status = ReviewStatus.SCHEDULED
    else:
        new_stability = _clamp_stability(stability_after_lapse(diff, stability, recall))
        new_difficulty = next_difficulty(diff, RATING_AGAIN)
        new_repetitions = 0
        status = ReviewStatus.WEAK

    stored_stability = round(new_stability, 4)
    return ReviewSchedule(
        status=status,
        stability_days=stored_stability,
        difficulty=round(new_difficulty, 4),
        repetitions=new_repetitions,
        next_review_at=now + timedelta(days=next_interval_days(stored_stability)),
    )

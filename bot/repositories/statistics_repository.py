"""
Admin statistics: period-scoped learning analytics for the /admin/statistics workspace.

PostgreSQL only. Timestamps are stored as UTC text ("YYYY-MM-DD HH24:MI:SS"), so range
filters compare text and local days come from casting to timestamp and adding the viewer's
UTC offset. SQL filters, groups and counts; ratios, zero-filled series and distinct users
across days are computed in Python.
"""
from __future__ import annotations

import json
from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta, timezone
from statistics import median
from typing import Any, Dict, Iterable, List, Optional, Set, Tuple

import storage as db_driver
from services.quiz_analysis import analyze_quiz_session
from settings import get_settings
from utils.quiz import is_solo_settings
from utils.timezone import APP_TZ

from .bank.twins import NOT_DRAFT_TWIN_SQL
from .base import BaseRepository

PERIOD_DAYS: Dict[str, Optional[int]] = {"7d": 7, "30d": 30, "90d": 90, "all": None}
DEFAULT_TZ_OFFSET_MINUTES = 300  # Kazakhstan (UTC+5), used when the browser sends no offset.
MIN_TZ_OFFSET_MINUTES = -720
MAX_TZ_OFFSET_MINUTES = 840

# A task is "hard" once enough answers show that most of them are wrong.
HARD_TASK_MIN_ATTEMPTS = 5
HARD_TASK_MAX_ACCURACY = 0.4
# Presence heartbeats refresh users.last_active about once a minute.
ONLINE_WINDOW_SECONDS = 120

STUDENT_LIMIT = 2000
TASK_LIMIT = 1000
TOPIC_LIMIT = 30
RECENT_LIMIT = 20
DAILY_SERIES_MAX_DAYS = 92
WEEKLY_SERIES_MAX_DAYS = 735
ACTIVE_DAY_BUCKETS: Tuple[Tuple[str, int, Optional[int]], ...] = (("1", 1, 1), ("2-3", 2, 3), ("4-7", 4, 7), ("8+", 8, None))
ACHIEVEMENT_NAMES: Dict[str, str] = {
    "first_solve": "Бірінші есеп",
    "ten_solves": "Ондық",
    "fifty_solves": "Елудік",
    "hundred_solves": "Жүздік",
    "streak_7": "Қатарынан апта",
    "streak_30": "Қатарынан ай",
}

_TS = "%Y-%m-%d %H:%M:%S"
# Lower bound for "all time": keeps one query shape and guards the timestamp casts.
_EPOCH = "1970-01-01 00:00:00"


@dataclass(frozen=True)
class StatsWindow:
    """A reporting period measured in the viewer's local days, with its UTC bounds."""

    key: str
    days: Optional[int]
    tz_offset_minutes: int
    now: datetime  # naive UTC
    today: date
    start: Optional[date]  # first local day of the period; None means all time
    previous_start: Optional[date]

    def utc(self, local_day: date) -> str:
        """UTC text of the local midnight that starts `local_day`."""
        return (datetime.combine(local_day, time.min) - timedelta(minutes=self.tz_offset_minutes)).strftime(_TS)

    @property
    def start_utc(self) -> str:
        return self.utc(self.start) if self.start else _EPOCH

    @property
    def previous_start_utc(self) -> str:
        """Start of the comparison period; all time has none, so it starts at the epoch too."""
        return self.utc(self.previous_start) if self.previous_start else _EPOCH

    @property
    def end_utc(self) -> str:
        """Exclusive upper bound: the local midnight that ends today."""
        return self.utc(self.today + timedelta(days=1))

    @property
    def previous_end(self) -> Optional[date]:
        return self.start - timedelta(days=1) if self.start else None

    def local(self, column: str) -> str:
        """SQL for a stored UTC text timestamp as a timestamp in the viewer's zone.

        Text that does not start like a date (an empty string, a legacy epoch number) becomes
        NULL instead of failing the cast, so one bad row cannot take the whole page down.
        """
        return (f"(CASE WHEN {column} ~ '^[0-9]{{4}}-[0-9]{{2}}-[0-9]{{2}}' THEN {column}::timestamp END"
                f" + interval '{self.tz_offset_minutes} minutes')")

    def local_day(self, column: str) -> str:
        return f"{self.local(column)}::date"

    def describe(self) -> Dict[str, Any]:
        return {
            "key": self.key,
            "days": self.days,
            "start": self.start.isoformat() if self.start else None,
            "end": self.today.isoformat(),
            "previous_start": self.previous_start.isoformat() if self.previous_start else None,
            "previous_end": self.previous_end.isoformat() if self.previous_end else None,
            "tz_offset_minutes": self.tz_offset_minutes,
        }


def build_window(period: str, tz_offset_minutes: int = DEFAULT_TZ_OFFSET_MINUTES,
                 now: Optional[datetime] = None) -> StatsWindow:
    """The last N local days including today, plus the N days before them for comparison."""
    if period not in PERIOD_DAYS:
        raise ValueError(f"Unsupported period '{period}'")
    offset = max(MIN_TZ_OFFSET_MINUTES, min(MAX_TZ_OFFSET_MINUTES, int(tz_offset_minutes)))
    current = now or datetime.now(timezone.utc)
    if current.tzinfo is not None:
        current = current.astimezone(timezone.utc).replace(tzinfo=None)
    today = (current + timedelta(minutes=offset)).date()
    days = PERIOD_DAYS[period]
    start = today - timedelta(days=days - 1) if days else None
    previous_start = start - timedelta(days=days) if days and start else None
    return StatsWindow(key=period, days=days, tz_offset_minutes=offset, now=current, today=today,
                       start=start, previous_start=previous_start)


def _iso(value: Any) -> Optional[str]:
    """Stored UTC text as an ISO instant the browser parses without guessing the zone."""
    text = str(value or "").strip()
    if not text:
        return None
    try:
        moment = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        return None
    if moment.tzinfo is not None:
        moment = moment.astimezone(timezone.utc)
    return moment.strftime("%Y-%m-%dT%H:%M:%SZ")


def _int(value: Any) -> int:
    return int(value or 0)


def _ratio(part: float, whole: float) -> Optional[float]:
    return round(part / whole, 4) if whole else None


def _preview(value: Optional[str], limit: int = 160) -> str:
    text = " ".join((value or "").replace("**", "").split())
    return text if len(text) <= limit else f"{text[:limit]}..."


def _draft_answer_has_value(value: Any) -> bool:
    if value is None:
        return False
    if isinstance(value, list):
        return any(_draft_answer_has_value(item) for item in value)
    if isinstance(value, dict):
        return any(_draft_answer_has_value(item) for item in value.values())
    if isinstance(value, str):
        trimmed = value.strip()
        if not trimmed:
            return False
        if trimmed[0] in "[{":
            try:
                parsed = json.loads(trimmed)
            except ValueError:
                return True
            if isinstance(parsed, (list, dict)):
                return _draft_answer_has_value(parsed)
        return True
    return bool(str(value).strip())


def count_draft_answers(raw_answers: Any) -> int:
    """Count non-empty task answers inside a serialized trial_test_drafts payload."""
    if not raw_answers:
        return 0
    try:
        parsed = json.loads(raw_answers) if isinstance(raw_answers, str) else raw_answers
    except (TypeError, ValueError):
        return 0
    if not isinstance(parsed, dict):
        return 0
    return sum(1 for value in parsed.values() if _draft_answer_has_value(value))


_STATIC_VISIT_LABELS: Dict[str, str] = {
    "/": "Кіру беті",
    "/modules": "Модуль картасы",
    "/trial-test": "Сынақ тесттері",
    "/trial-test/history": "Тест өту тарихы",
    "/quizzes": "Квиздер каталогы",
    "/quizzes/create": "Квиз құру",
    "/join": "Квизге қосылу",
    "/quiz/history": "Квиз тарихы",
    "/task-builder": "Есеп құрастырғыш",
    "/task-builder/new": "Жаңа жинақ",
    "/profile": "Профиль",
    "/profile/export": "Деректер экспорты",
    "/settings": "Баптаулар",
    "/achievements": "Жетістіктер",
}


def parse_visit_route(path: Optional[str]) -> Tuple[str, Optional[Tuple[str, int]]]:
    """Return a default Kazakh label and optional (entity_kind, entity_id) for title lookup."""
    if not path:
        return "—", None
    parts = [part for part in path.strip().split("/") if part]
    if not parts:
        return _STATIC_VISIT_LABELS["/"], None
    if path in _STATIC_VISIT_LABELS:
        return _STATIC_VISIT_LABELS[path], None

    def _pos_int(raw: str) -> Optional[int]:
        if not raw or not raw.isascii() or not raw.isdigit():
            return None
        try:
            val = int(raw)
        except ValueError:
            return None
        return val if 1 <= val <= 2_147_483_647 else None

    if parts[0] == "modules" and len(parts) == 2 and (entity_id := _pos_int(parts[1])):
        return f"Модуль #{entity_id}", ("module", entity_id)
    if parts[0] == "lessons" and len(parts) >= 2 and (entity_id := _pos_int(parts[1])):
        if len(parts) >= 4 and parts[2] == "review":
            return f"Қателер талдауы · Сабақ #{entity_id}", ("lesson", entity_id)
        return f"Сабақ #{entity_id}", ("lesson", entity_id)
    if parts[0] == "trial-test" and len(parts) >= 2 and (entity_id := _pos_int(parts[1])):
        if len(parts) >= 3 and parts[2] == "results":
            return f"Тест нәтижесі #{entity_id}", ("trial_test", entity_id)
        return f"Сынақ тесті #{entity_id}", ("trial_test", entity_id)
    if parts[0] == "quizzes" and len(parts) >= 2 and (entity_id := _pos_int(parts[1])):
        return f"Квиз #{entity_id}", ("quiz", entity_id)
    if parts[0] == "quiz" and len(parts) >= 3 and (entity_id := _pos_int(parts[2])):
        if parts[1] == "play":
            return f"Квиз ойыны #{entity_id}", None
        if parts[1] == "review":
            return f"Квиз талдауы #{entity_id}", None
        if parts[1] == "host":
            return f"Квиз жүргізу #{entity_id}", None
    if parts[0] == "task-builder" and len(parts) == 2 and (entity_id := _pos_int(parts[1])):
        return f"Жинақ #{entity_id}", ("collection", entity_id)
    if parts[0] == "profile" and len(parts) == 2 and (entity_id := _pos_int(parts[1])):
        return f"Оқушы профилі #{entity_id}", None
    if parts[0] == "admin":
        return "Әкімші панелі", None
    return path, None


def _without_admins(column: str, exclude_admins: bool) -> str:
    return f" AND {column} NOT IN (SELECT id FROM users WHERE is_admin = 1)" if exclude_admins else ""


def bucket_plan(first: date, last: date) -> Tuple[str, List[Tuple[date, date]]]:
    """Daily buckets for short spans, calendar weeks then months for longer ones."""
    if last < first:
        first = last
    span = (last - first).days + 1
    buckets: List[Tuple[date, date]] = []
    cursor = first
    if span <= DAILY_SERIES_MAX_DAYS:
        while cursor <= last:
            buckets.append((cursor, cursor))
            cursor += timedelta(days=1)
        return "day", buckets
    if span <= WEEKLY_SERIES_MAX_DAYS:
        while cursor <= last:
            end = min(cursor + timedelta(days=6 - cursor.weekday()), last)
            buckets.append((cursor, end))
            cursor = end + timedelta(days=1)
        return "week", buckets
    while cursor <= last:
        next_month = date(cursor.year + cursor.month // 12, cursor.month % 12 + 1, 1)
        end = min(next_month - timedelta(days=1), last)
        buckets.append((cursor, end))
        cursor = end + timedelta(days=1)
    return "month", buckets


def effective_streak(streak: Any, last_streak_date: Any, today: date) -> int:
    """A stored streak only counts while its last day is today or yesterday."""
    try:
        last = date.fromisoformat(str(last_streak_date)[:10])
    except (TypeError, ValueError):
        return 0
    return _int(streak) if (today - last).days <= 1 else 0


@dataclass
class _Totals:
    attempts: int = 0
    correct: int = 0
    trials: int = 0
    trial_score: float = 0.0
    reviews: int = 0
    users: Set[int] = field(default_factory=set)
    per_user: Dict[int, Dict[str, float]] = field(default_factory=dict)

    @property
    def accuracy(self) -> Optional[float]:
        return _ratio(self.correct, self.attempts)

    @property
    def trial_average(self) -> Optional[float]:
        return _ratio(self.trial_score, self.trials * 100)


class _Activity:
    """Learning events per local day and user: answers, trial tests and review answers."""

    METRICS = ("attempts", "correct", "trials", "trial_score", "reviews")

    def __init__(self) -> None:
        self.days: Dict[date, Dict[int, Dict[str, float]]] = {}

    def add(self, day: Optional[date], user_id: int, **amounts: float) -> None:
        if day is None:
            return
        cell = self.days.setdefault(day, {}).setdefault(int(user_id), dict.fromkeys(self.METRICS, 0))
        for metric, amount in amounts.items():
            cell[metric] += amount or 0

    def first_day(self) -> Optional[date]:
        return min(self.days) if self.days else None

    def totals(self, first: Optional[date], last: date) -> _Totals:
        result = _Totals()
        for day, users in self.days.items():
            if day > last or (first is not None and day < first):
                continue
            for user_id, cell in users.items():
                result.attempts += int(cell["attempts"])
                result.correct += int(cell["correct"])
                result.trials += int(cell["trials"])
                result.trial_score += cell["trial_score"]
                result.reviews += int(cell["reviews"])
                result.users.add(user_id)
                user = result.per_user.setdefault(user_id, {**dict.fromkeys(self.METRICS, 0), "active_days": 0})
                for metric in self.METRICS:
                    user[metric] += cell[metric]
                user["active_days"] += 1
        return result


class StatisticsRepository(BaseRepository):
    """Read-only analytics queries for the admin statistics workspace."""

    @staticmethod
    async def _rows(db: db_driver.Connection, sql: str, params: Iterable[Any] = ()) -> List[Tuple[Any, ...]]:
        # A pooled connection may still carry another repository's row factory; plain tuples keep
        # positional access, unpacking and sorting the same either way.
        async with db.execute(sql, tuple(params)) as cursor:
            return [tuple(row) for row in await cursor.fetchall()]

    async def _load_activity(self, db: db_driver.Connection, window: StatsWindow, exclude_admins: bool) -> _Activity:
        """Events from the start of the comparison period (or all time) grouped by local day and user."""
        admins = _without_admins("user_id", exclude_admins)
        bounds = [window.previous_start_utc, window.end_utc]
        activity = _Activity()
        for row in await self._rows(db, f"""
            SELECT e.day, e.user_id,
                   COUNT(*) FILTER (WHERE e.kind = 'answer'),
                   COUNT(*) FILTER (WHERE e.kind = 'answer' AND e.correct = 1),
                   COUNT(*) FILTER (WHERE e.kind = 'trial'),
                   COALESCE(SUM(e.percentage) FILTER (WHERE e.kind = 'trial'), 0),
                   COUNT(*) FILTER (WHERE e.kind = 'review')
            FROM (
                SELECT 'answer' AS kind, user_id, {window.local_day("created_at")} AS day,
                       is_correct::int AS correct, 0::double precision AS percentage
                FROM solutions
                WHERE created_at >= ? AND created_at < ?{admins}
                UNION ALL
                SELECT 'trial', user_id, {window.local_day("completed_at")}, 0, percentage
                FROM trial_test_results
                WHERE completed_at >= ? AND completed_at < ?{admins}
                UNION ALL
                SELECT 'review', user_id, {window.local_day("created_at")}, 0, 0
                FROM module_review_attempts
                WHERE created_at >= ? AND created_at < ?{admins}
            ) e
            GROUP BY e.day, e.user_id
        """, bounds * 3):
            activity.add(row[0], row[1], attempts=_int(row[2]), correct=_int(row[3]), trials=_int(row[4]),
                         trial_score=float(row[5] or 0), reviews=_int(row[6]))
        return activity

    async def _load_registrations(self, db: db_driver.Connection, window: StatsWindow,
                                  exclude_admins: bool) -> Dict[date, int]:
        rows = await self._rows(db, f"""
            SELECT {window.local_day("created_at")} AS day, COUNT(*)
            FROM users
            WHERE created_at >= ? AND created_at < ?{" AND is_admin = 0" if exclude_admins else ""}
            GROUP BY 1
        """, (window.previous_start_utc, window.end_utc))
        return {row[0]: _int(row[1]) for row in rows if row[0] is not None}

    async def _load_mini_progress(
        self,
        db: db_driver.Connection,
        exclude_admins: bool,
        *,
        user_ids: Optional[Set[int]] = None,
    ) -> Tuple[Dict[int, int], Dict[int, Dict[int, int]]]:
        """Active task counts per mini-lesson and each student's completed tasks in them."""
        totals = {
            int(row[0]): _int(row[1])
            for row in await self._rows(db, """
                SELECT mini_lesson_id, COUNT(*) FROM tasks
                WHERE deleted_at IS NULL AND mini_lesson_id IS NOT NULL
                GROUP BY mini_lesson_id
            """)
        }
        completed: Dict[int, Dict[int, int]] = {}
        if user_ids is not None:
            if not user_ids:
                return totals, completed
            sorted_ids = sorted(user_ids)
            chunk_size = 500
            for start in range(0, len(sorted_ids), chunk_size):
                chunk = sorted_ids[start : start + chunk_size]
                placeholders = ",".join("?" for _ in chunk)
                for row in await self._rows(db, f"""
                    SELECT up.user_id, t.mini_lesson_id, COUNT(*)
                    FROM user_progress up
                    JOIN tasks t ON t.id = up.task_id
                    WHERE up.status = 'completed' AND t.deleted_at IS NULL AND t.mini_lesson_id IS NOT NULL
                          AND up.user_id IN ({placeholders})
                          {_without_admins("up.user_id", exclude_admins)}
                    GROUP BY up.user_id, t.mini_lesson_id
                """, chunk):
                    completed.setdefault(int(row[0]), {})[int(row[1])] = _int(row[2])
            return totals, completed

        for row in await self._rows(db, f"""
            SELECT up.user_id, t.mini_lesson_id, COUNT(*)
            FROM user_progress up
            JOIN tasks t ON t.id = up.task_id
            WHERE up.status = 'completed' AND t.deleted_at IS NULL AND t.mini_lesson_id IS NOT NULL
                  {_without_admins("up.user_id", exclude_admins)}
            GROUP BY up.user_id, t.mini_lesson_id
        """):
            completed.setdefault(int(row[0]), {})[int(row[1])] = _int(row[2])
        return totals, completed

    def _series(self, window: StatsWindow, activity: _Activity, registrations: Dict[date, int]) -> Dict[str, Any]:
        first = window.start
        if first is None:
            known = [day for day in (activity.first_day(), min(registrations) if registrations else None) if day]
            first = min(known) if known else window.today - timedelta(days=29)
        granularity, buckets = bucket_plan(first, window.today)
        points = []
        for start, end in buckets:
            totals = activity.totals(start, end)
            points.append({
                "start": start.isoformat(),
                "end": end.isoformat(),
                "attempts": totals.attempts,
                "correct": totals.correct,
                "active_users": len(totals.users),
                "new_users": sum(count for day, count in registrations.items() if start <= day <= end),
                "trial_attempts": totals.trials,
                "trial_average": totals.trial_average,
            })
        return {"granularity": granularity, "points": points}

    @staticmethod
    def _kpi(window: StatsWindow, value: Any, previous: Any) -> Dict[str, Any]:
        return {"value": value, "previous": previous if window.days else None}

    async def get_overview(self, window: StatsWindow, *, exclude_admins: bool = False) -> Dict[str, Any]:
        online_since = (window.now - timedelta(seconds=ONLINE_WINDOW_SECONDS)).strftime(_TS)
        answers_admins = _without_admins("user_id", exclude_admins)
        users_admins = " AND is_admin = 0" if exclude_admins else ""
        current_bounds = (window.start_utc, window.end_utc)
        async with self._connection() as db:
            activity = await self._load_activity(db, window, exclude_admins)
            registrations = await self._load_registrations(db, window, exclude_admins)
            cohort = {
                int(row[0]) for row in await self._rows(db, f"""
                    SELECT id FROM users WHERE created_at >= ? AND created_at < ?{users_admins}
                """, current_bounds)
            }
            mini_totals, completed = await self._load_mini_progress(db, exclude_admins, user_ids=cohort)
            heatmap_rows = await self._rows(db, f"""
                SELECT extract(isodow FROM e.local_ts)::int, extract(hour FROM e.local_ts)::int, COUNT(*)
                FROM (
                    SELECT {window.local("created_at")} AS local_ts
                    FROM solutions
                    WHERE created_at >= ? AND created_at < ?{answers_admins}
                ) e
                GROUP BY 1, 2
            """, current_bounds)
            hard_tasks = _int((await self._rows(db, f"""
                SELECT COUNT(*) FROM (
                    SELECT task_id FROM solutions
                    WHERE created_at >= ? AND created_at < ?{answers_admins}
                    GROUP BY task_id
                    HAVING COUNT(*) >= ? AND COUNT(*) FILTER (WHERE is_correct = 1) < ? * COUNT(*)
                ) hard
            """, (*current_bounds, HARD_TASK_MIN_ATTEMPTS, HARD_TASK_MAX_ACCURACY)))[0][0])
            totals_row = (await self._rows(db, f"""
                SELECT
                    (SELECT COUNT(*) FROM users WHERE TRUE{users_admins}),
                    (SELECT COUNT(*) FROM modules),
                    (SELECT COUNT(*) FROM lessons),
                    (SELECT COUNT(*) FROM tasks WHERE deleted_at IS NULL),
                    (SELECT COUNT(*) FROM bank_tasks WHERE deleted_at IS NULL
                        AND id NOT IN (SELECT twin_bank_task_id FROM bank_task_twins)),
                    (SELECT COUNT(*) FROM trial_tests),
                    (SELECT COUNT(*) FROM quizzes),
                    (SELECT COUNT(*) FROM reports WHERE status = 'pending'),
                    (SELECT COUNT(*) FROM trial_test_reports WHERE status = 'pending'),
                    (SELECT COUNT(*) FROM users WHERE last_active >= ?{users_admins}),
                    (SELECT COUNT(*) FROM task_collections WHERE deleted_at IS NULL{answers_admins})
            """, (online_since,)))[0]

        current = activity.totals(window.start, window.today)
        previous = activity.totals(window.previous_start, window.previous_end) if window.days else _Totals()
        new_users = sum(count for day, count in registrations.items() if window.start is None or day >= window.start)
        previous_new_users = sum(
            count for day, count in registrations.items()
            if window.previous_start and window.previous_start <= day <= window.previous_end
        )
        finished_mini = {
            user_id for user_id, minis in completed.items()
            if any(mini_totals.get(mini_id) and done >= mini_totals[mini_id] for mini_id, done in minis.items())
        }
        # Everything a student registered in the period ever did falls inside the period.
        cohort_activity = {user_id: current.per_user.get(user_id) for user_id in cohort}
        journey = [
            {"key": "registered", "count": len(cohort)},
            {"key": "answered", "count": sum(1 for cell in cohort_activity.values() if cell and cell["attempts"] > 0)},
            {"key": "completed_mini_lesson", "count": len(cohort & finished_mini)},
            {"key": "returned", "count": sum(1 for cell in cohort_activity.values() if cell and cell["active_days"] >= 2)},
            {"key": "trial_test", "count": sum(1 for cell in cohort_activity.values() if cell and cell["trials"] > 0)},
        ]
        today_totals = activity.totals(window.today, window.today)
        return {
            "period": window.describe(),
            "kpis": {
                "active_users": self._kpi(window, len(current.users), len(previous.users)),
                "new_users": self._kpi(window, new_users, previous_new_users),
                "attempts": self._kpi(window, current.attempts, previous.attempts),
                "accuracy": self._kpi(window, current.accuracy, previous.accuracy),
                "trial_attempts": self._kpi(window, current.trials, previous.trials),
                "trial_average": self._kpi(window, current.trial_average, previous.trial_average),
            },
            "series": self._series(window, activity, registrations),
            # ISO weekday 1 (Monday) .. 7 becomes 0 .. 6.
            "heatmap": [
                {"weekday": _int(row[0]) - 1, "hour": _int(row[1]), "count": _int(row[2])}
                for row in sorted(r for r in heatmap_rows if r[0] is not None and r[1] is not None)
            ],
            "journey": journey,
            "attention": {
                "pending_reports": _int(totals_row[7]) + _int(totals_row[8]),
                "hard_tasks": hard_tasks,
                "churned_students": len(previous.users - current.users) if window.days else 0,
                "silent_new_students": sum(1 for cell in cohort_activity.values() if not cell),
            },
            "today": {
                "online_now": _int(totals_row[9]),
                "active_users": len(today_totals.users),
                "attempts": today_totals.attempts,
                "new_users": registrations.get(window.today, 0),
            },
            "totals": {
                "users": _int(totals_row[0]),
                "modules": _int(totals_row[1]),
                "lessons": _int(totals_row[2]),
                "module_tasks": _int(totals_row[3]),
                "bank_tasks": _int(totals_row[4]),
                "trial_tests": _int(totals_row[5]),
                "quizzes": _int(totals_row[6]),
                "task_collections": _int(totals_row[10]),
            },
            "thresholds": {"hard_task_min_attempts": HARD_TASK_MIN_ATTEMPTS, "hard_task_max_accuracy": HARD_TASK_MAX_ACCURACY},
        }

    async def get_students(self, window: StatsWindow, *, exclude_admins: bool = False,
                           include_email: bool = False) -> Dict[str, Any]:
        async with self._connection() as db:
            track_pages = await self._has_page_visit_tracking(db)
            track_downloads = await self._has_collection_download_tracking(db)
            activity = await self._load_activity(db, window, exclude_admins)
            registrations = await self._load_registrations(db, window, exclude_admins)
            last_seen_path_col = "last_seen_path" if track_pages else "NULL"
            user_rows = await self._rows(db, f"""
                SELECT id, nickname, email, created_at, last_active, total_solved, streak, last_streak_date,
                       is_admin, {window.local_day("created_at")}, {last_seen_path_col}
                FROM users
                WHERE TRUE{" AND is_admin = 0" if exclude_admins else ""}
            """)
            ever_active = {
                int(row[0]) for row in await self._rows(db, """
                    SELECT user_id FROM solutions
                    UNION SELECT user_id FROM trial_test_results
                    UNION SELECT user_id FROM module_review_attempts
                """)
            }
            achievement_rows = await self._rows(db, f"""
                SELECT achievement_id, COUNT(*) FROM user_achievements
                WHERE TRUE{_without_admins("user_id", exclude_admins)}
                GROUP BY achievement_id
            """)
            quiz_rows = await self._rows(db, f"""
                WITH period_sessions AS (
                    SELECT id FROM quiz_sessions
                    WHERE created_at >= ? AND created_at < ?
                )
                SELECT qp.user_id,
                       COUNT(DISTINCT qp.session_id),
                       COALESCE(SUM(qa.answers), 0),
                       COALESCE(SUM(qa.correct), 0)
                FROM quiz_participants qp
                JOIN period_sessions s ON s.id = qp.session_id
                LEFT JOIN (
                    SELECT session_id, participant_id,
                           COUNT(*) AS answers,
                           COUNT(*) FILTER (WHERE is_correct = 1) AS correct
                    FROM quiz_answers
                    WHERE session_id IN (SELECT id FROM period_sessions)
                    GROUP BY session_id, participant_id
                ) qa ON qa.session_id = qp.session_id AND qa.participant_id = qp.id
                WHERE qp.user_id IS NOT NULL{_without_admins("qp.user_id", exclude_admins)}
                GROUP BY qp.user_id
            """, (window.start_utc, window.end_utc))
            previous_quiz_users = {
                int(row[0]) for row in await self._rows(db, f"""
                    SELECT DISTINCT qp.user_id
                    FROM quiz_participants qp
                    JOIN quiz_sessions s ON s.id = qp.session_id
                    WHERE qp.user_id IS NOT NULL
                      AND s.created_at >= ? AND s.created_at < ?{_without_admins("qp.user_id", exclude_admins)}
                """, (window.previous_start_utc, window.start_utc))
            } if window.days else set()
            ever_quiz = {
                int(row[0]) for row in await self._rows(db, f"""
                    SELECT DISTINCT user_id FROM quiz_participants
                    WHERE user_id IS NOT NULL{_without_admins("user_id", exclude_admins)}
                """)
            }
            draft_rows = await self._rows(db, f"""
                SELECT user_id, answers, current_task_index
                FROM trial_test_drafts
                WHERE TRUE{_without_admins("user_id", exclude_admins)}
            """)
            visit_rows = await self._rows(db, f"""
                SELECT user_id, COUNT(*)
                FROM user_page_visits
                WHERE visited_at >= ? AND visited_at < ?{_without_admins("user_id", exclude_admins)}
                GROUP BY user_id
            """, (window.start_utc, window.end_utc)) if track_pages else []
            collection_rows = await self._rows(db, f"""
                SELECT user_id, COUNT(*), COALESCE(SUM(jsonb_array_length(task_ids)), 0)
                FROM task_collections
                WHERE deleted_at IS NULL{_without_admins("user_id", exclude_admins)}
                GROUP BY user_id
            """)
            download_rows = await self._rows(db, f"""
                SELECT user_id, COUNT(*)
                FROM task_collection_downloads
                WHERE created_at >= ? AND created_at < ?{_without_admins("user_id", exclude_admins)}
                GROUP BY user_id
            """, (window.start_utc, window.end_utc)) if track_downloads else []

        visits_by_user: Dict[int, int] = {int(row[0]): _int(row[1]) for row in visit_rows}
        collections_by_user: Dict[int, Dict[str, int]] = {
            int(row[0]): {"count": _int(row[1]), "tasks": _int(row[2])}
            for row in collection_rows
        }
        downloads_by_user: Dict[int, int] = {int(row[0]): _int(row[1]) for row in download_rows}
        quiz_by_user: Dict[int, Dict[str, int]] = {
            int(row[0]): {"sessions": _int(row[1]), "answers": _int(row[2]), "correct": _int(row[3])}
            for row in quiz_rows
        }
        drafts_by_user: Dict[int, Dict[str, int]] = {}
        for row in draft_rows:
            uid = int(row[0])
            answer_count = count_draft_answers(row[1])
            if answer_count > 0 or _int(row[2]) > 0:
                entry = drafts_by_user.setdefault(uid, {"count": 0, "answers": 0})
                entry["count"] += 1
                entry["answers"] += answer_count

        current = activity.totals(window.start, window.today)
        previous = activity.totals(window.previous_start, window.previous_end) if window.days else _Totals()
        almaty_today = window.now.replace(tzinfo=timezone.utc).astimezone(APP_TZ).date()

        students = []
        for row in user_rows:
            user_id = int(row[0])
            cell = current.per_user.get(user_id)
            attempts = int(cell["attempts"]) if cell else 0
            trials = int(cell["trials"]) if cell else 0
            quiz_cell = quiz_by_user.get(user_id)
            quiz_sessions = quiz_cell["sessions"] if quiz_cell else 0
            quiz_answers = quiz_cell["answers"] if quiz_cell else 0
            quiz_correct = quiz_cell["correct"] if quiz_cell else 0
            draft_cell = drafts_by_user.get(user_id)
            coll_cell = collections_by_user.get(user_id)
            student = {
                "user_id": user_id,
                "nickname": row[1],
                "registered_at": _iso(row[3]),
                "last_seen_at": _iso(row[4]),
                "last_seen_path": row[10],
                "page_visits": visits_by_user.get(user_id, 0),
                "attempts": attempts,
                "correct": int(cell["correct"]) if cell else 0,
                "accuracy": _ratio(cell["correct"], attempts) if cell else None,
                "active_days": int(cell["active_days"]) if cell else 0,
                "trial_attempts": trials,
                "trial_average": _ratio(cell["trial_score"], trials * 100) if cell else None,
                "trial_drafts": draft_cell["count"] if draft_cell else 0,
                "trial_draft_answers": draft_cell["answers"] if draft_cell else 0,
                "quiz_sessions": quiz_sessions,
                "quiz_answers": quiz_answers,
                "quiz_correct": quiz_correct,
                "quiz_accuracy": _ratio(quiz_correct, quiz_answers),
                "has_quiz_history": user_id in ever_quiz,
                "collections": coll_cell["count"] if coll_cell else 0,
                "collection_tasks": coll_cell["tasks"] if coll_cell else 0,
                "collection_downloads": downloads_by_user.get(user_id, 0),
                "total_solved": _int(row[5]),
                "streak": effective_streak(row[6], row[7], almaty_today),
                "is_admin": bool(row[8]),
                "is_active": (cell is not None) or (quiz_sessions > 0),
                "is_new": row[9] is not None and (window.start is None or row[9] >= window.start),
                "is_churned": (
                    bool(window.days)
                    and cell is None
                    and quiz_sessions == 0
                    and (user_id in previous.users or user_id in previous_quiz_users)
                ),
                "never_active": (user_id not in ever_active) and (user_id not in ever_quiz),
            }
            if include_email:
                student["email"] = row[2]
            students.append(student)

        # Most active first; the rest by who was seen most recently.
        students.sort(key=lambda item: item["last_seen_at"] or "", reverse=True)
        students.sort(key=lambda item: (not item["is_active"], -item["attempts"], -item["trial_attempts"]))

        active = [item for item in students if item["is_active"]]
        active_days = [item["active_days"] for item in active]
        achievement_counts = {str(row[0]): _int(row[1]) for row in achievement_rows}
        achievements = [
            {"id": key, "name": name, "count": achievement_counts.get(key, 0)}
            for key, name in ACHIEVEMENT_NAMES.items()
        ] + [
            {"id": key, "name": key, "count": count}
            for key, count in sorted(achievement_counts.items()) if key not in ACHIEVEMENT_NAMES
        ]
        return {
            "period": window.describe(),
            "summary": {
                "total": len(students),
                "active": len(active),
                "new": sum(1 for item in students if item["is_new"]),
                "returning": len(current.users & previous.users) if window.days else None,
                "churned": sum(1 for item in students if item["is_churned"]) if window.days else None,
                "never_active": sum(1 for item in students if item["never_active"]),
                "average_active_days": round(sum(active_days) / len(active_days), 1) if active_days else None,
                "median_attempts": median([item["attempts"] for item in active]) if active else None,
            },
            "series": self._series(window, activity, registrations),
            "activity_distribution": [
                {"key": key, "count": sum(1 for days in active_days if days >= low and (high is None or days <= high))}
                for key, low, high in ACTIVE_DAY_BUCKETS
            ],
            "achievements": achievements,
            "students": students[:STUDENT_LIMIT],
            "truncated": len(students) > STUDENT_LIMIT,
            "emails_visible": include_email,
        }

    async def _resolve_visit_labels(self, db: db_driver.Connection, paths: Iterable[str]) -> Dict[str, str]:
        parsed = {path: parse_visit_route(path) for path in paths}
        ids_by_kind: Dict[str, Set[int]] = {}
        for _, entity in parsed.values():
            if entity is not None:
                ids_by_kind.setdefault(entity[0], set()).add(entity[1])

        table_queries = {
            "module": ("modules", "name", "Модуль"),
            "lesson": ("lessons", "title", "Сабақ"),
            "trial_test": ("trial_tests", "title", "Тест"),
            "quiz": ("quizzes", "title", "Квиз"),
            "collection": ("task_collections", "title", "Жинақ"),
        }
        names: Dict[Tuple[str, int], str] = {}
        for kind, ids in ids_by_kind.items():
            table, col, _ = table_queries[kind]
            placeholders = ",".join("?" for _ in ids)
            for row in await self._rows(db, f"SELECT id, {col} FROM {table} WHERE id IN ({placeholders})", tuple(sorted(ids))):
                if row[1]:
                    names[(kind, int(row[0]))] = str(row[1])

        labels: Dict[str, str] = {}
        for path, (default_label, entity) in parsed.items():
            if entity is not None and entity in names:
                kind, _ = entity
                prefix = table_queries[kind][2]
                if kind == "lesson" and "/review/" in path:
                    labels[path] = f"Қателер талдауы · {names[entity]}"
                elif kind == "trial_test" and path.endswith("/results"):
                    labels[path] = f"Тест нәтижесі: {names[entity]}"
                else:
                    labels[path] = f"{prefix}: {names[entity]}"
            else:
                labels[path] = default_label
        return labels

    async def get_student_activity(
        self, user_id: int, *, include_email: bool = False, limit: int = 40,
    ) -> Optional[Dict[str, Any]]:
        """Recent page visits, unfinished trial-test drafts, and quiz sessions for one student."""
        async with self._connection() as db:
            track_pages = await self._has_page_visit_tracking(db)
            last_seen_path_col = "last_seen_path" if track_pages else "NULL"
            user_rows = await self._rows(
                db,
                f"SELECT id, nickname, email, last_active, {last_seen_path_col} FROM users WHERE id = ?",
                (user_id,),
            )
            if not user_rows:
                return None
            user_row = user_rows[0]

            visit_rows = await self._rows(
                db,
                "SELECT id, path, visited_at FROM user_page_visits WHERE user_id = ? ORDER BY id DESC LIMIT ?",
                (user_id, limit),
            ) if track_pages else []

            draft_rows = await self._rows(
                db,
                """SELECT d.trial_test_id, tt.title, d.answers, d.current_task_index, d.updated_at
                   FROM trial_test_drafts d
                   LEFT JOIN trial_tests tt ON tt.id = d.trial_test_id
                   WHERE d.user_id = ?
                   ORDER BY d.updated_at DESC""",
                (user_id,),
            )
            quiz_rows = await self._rows(
                db,
                """SELECT qp.session_id, q.title, qp.joined_at, qp.is_finished,
                          COUNT(qa.id), COALESCE(SUM(qa.is_correct), 0)
                   FROM quiz_participants qp
                   JOIN quiz_sessions s ON s.id = qp.session_id
                   JOIN quizzes q ON q.id = s.quiz_id
                   LEFT JOIN quiz_answers qa ON qa.session_id = qp.session_id AND qa.participant_id = qp.id
                   WHERE qp.user_id = ?
                   GROUP BY qp.id, qp.session_id, q.title, qp.joined_at, qp.is_finished
                   ORDER BY qp.id DESC
                   LIMIT 20""",
                (user_id,),
            )
            collection_rows = await self._rows(
                db,
                """SELECT id, title, jsonb_array_length(task_ids), pptx_font, updated_at
                   FROM task_collections
                   WHERE user_id = ? AND deleted_at IS NULL
                   ORDER BY updated_at DESC, id DESC
                   LIMIT 10""",
                (user_id,),
            )

            all_paths = {str(row[1]) for row in visit_rows if row[1]}
            if user_row[4]:
                all_paths.add(str(user_row[4]))
            labels = await self._resolve_visit_labels(db, all_paths) if all_paths else {}

        drafts = []
        for row in draft_rows:
            answer_count = count_draft_answers(row[2])
            task_idx = _int(row[3])
            if answer_count > 0 or task_idx > 0:
                drafts.append({
                    "trial_test_id": int(row[0]),
                    "title": row[1] or f"Тест #{int(row[0])}",
                    "answers_count": answer_count,
                    "current_task_index": task_idx,
                    "updated_at": _iso(row[4]),
                })

        last_seen_path = str(user_row[4]) if user_row[4] else None
        payload: Dict[str, Any] = {
            "user_id": int(user_row[0]),
            "nickname": user_row[1],
            "last_seen_at": _iso(user_row[3]),
            "last_seen_path": last_seen_path,
            "last_seen_label": labels.get(last_seen_path) if last_seen_path else None,
            "visit_tracking_enabled": track_pages,
            "visit_retention_days": get_settings().page_visit_retention_days,
            "visits": [
                {
                    "id": int(row[0]),
                    "path": str(row[1]),
                    "label": labels.get(str(row[1]), str(row[1])),
                    "visited_at": _iso(row[2]),
                }
                for row in visit_rows
            ],
            "drafts": drafts,
            "quizzes": [
                {
                    "session_id": int(row[0]),
                    "title": row[1],
                    "joined_at": _iso(row[2]),
                    "is_finished": bool(row[3]),
                    "answers": _int(row[4]),
                    "correct": _int(row[5]),
                }
                for row in quiz_rows
            ],
            "collections": [
                {
                    "collection_id": int(row[0]),
                    "title": row[1],
                    "task_count": _int(row[2]),
                    "pptx_font": row[3] or "JUZ40 FONTS",
                    "updated_at": _iso(row[4]),
                }
                for row in collection_rows
            ],
        }
        if include_email:
            payload["email"] = user_row[2]
        return payload

    async def get_tasks(self, window: StatsWindow, *, exclude_admins: bool = False) -> Dict[str, Any]:
        """Answers to module tasks in the period; a first attempt is a student's earliest answer to a task."""
        async with self._connection() as db:
            rows = await self._rows(db, f"""
                WITH answers AS (
                    SELECT s.id, s.task_id, s.user_id, s.is_correct
                    FROM solutions s
                    WHERE s.created_at >= ? AND s.created_at < ?{_without_admins("s.user_id", exclude_admins)}
                ), firsts AS (
                    SELECT (
                        SELECT s2.id
                        FROM solutions s2
                        WHERE s2.user_id = pair.user_id AND s2.task_id = pair.task_id
                        ORDER BY s2.id ASC
                        LIMIT 1
                    ) AS id
                    FROM (SELECT DISTINCT user_id, task_id FROM answers) pair
                ), stats AS (
                    SELECT a.task_id,
                           COUNT(*) AS attempts,
                           COUNT(*) FILTER (WHERE a.is_correct = 1) AS correct,
                           COUNT(DISTINCT a.user_id) AS students,
                           COUNT(DISTINCT a.user_id) FILTER (WHERE a.is_correct = 1) AS solved_students,
                           COUNT(f.id) AS first_attempts,
                           COUNT(f.id) FILTER (WHERE a.is_correct = 1) AS first_correct
                    FROM answers a
                    LEFT JOIN firsts f ON f.id = a.id
                    GROUP BY a.task_id
                )
                SELECT st.task_id, st.attempts, st.correct, st.students, st.solved_students,
                       st.first_attempts, st.first_correct,
                       t.bank_task_id, t.deleted_at IS NOT NULL, bt.text, bt.question_type, bt.difficulty,
                       ml.mini_index, l.id, l.title, l.lesson_number, sec.name, m.id, m.name,
                       ARRAY(
                           SELECT topic.name
                           FROM bank_task_topic_map map
                           JOIN bank_topics topic ON topic.id = map.topic_id
                           WHERE map.bank_task_id = t.bank_task_id
                           ORDER BY topic.name_norm
                       ),
                       (SELECT COUNT(*) FROM reports r WHERE r.task_id = st.task_id),
                       (SELECT COUNT(*) FROM reports r WHERE r.task_id = st.task_id AND r.status = 'pending')
                FROM stats st
                JOIN tasks t ON t.id = st.task_id
                LEFT JOIN bank_tasks bt ON bt.id = t.bank_task_id
                LEFT JOIN mini_lessons ml ON ml.id = t.mini_lesson_id
                LEFT JOIN lessons l ON l.id = ml.lesson_id
                LEFT JOIN sections sec ON sec.id = COALESCE(l.section_id, t.section_id)
                LEFT JOIN modules m ON m.id = sec.module_id
                ORDER BY st.attempts DESC, st.task_id ASC
            """, (window.start_utc, window.end_utc))
            counts = (await self._rows(db, f"""
                SELECT
                    (SELECT COUNT(DISTINCT s.user_id) FROM solutions s
                     WHERE s.created_at >= ? AND s.created_at < ?{_without_admins("s.user_id", exclude_admins)}),
                    (SELECT COUNT(*) FROM tasks WHERE deleted_at IS NULL),
                    (SELECT COUNT(*) FROM reports WHERE status = 'pending')
            """, (window.start_utc, window.end_utc)))[0]

        tasks = []
        for row in rows:
            attempts, correct = _int(row[1]), _int(row[2])
            accuracy = _ratio(correct, attempts)
            tasks.append({
                "task_id": int(row[0]),
                "bank_task_id": int(row[7]) if row[7] is not None else None,
                "deleted": bool(row[8]),
                "text_preview": _preview(row[9], 300),
                "question_type": row[10] or "input",
                "difficulty": row[11],
                "topics": list(row[19] or []),
                "location": {
                    "mini_index": row[12], "lesson_id": row[13], "lesson_title": row[14],
                    "lesson_number": row[15], "section_name": row[16],
                    "module_id": row[17], "module_name": row[18],
                },
                "attempts": attempts,
                "correct": correct,
                "accuracy": accuracy,
                "students": _int(row[3]),
                "solved_students": _int(row[4]),
                "first_attempts": _int(row[5]),
                "first_correct": _int(row[6]),
                "first_accuracy": _ratio(_int(row[6]), _int(row[5])),
                "reports": _int(row[20]),
                "pending_reports": _int(row[21]),
                "is_hard": attempts >= HARD_TASK_MIN_ATTEMPTS and accuracy is not None and accuracy < HARD_TASK_MAX_ACCURACY,
            })

        def breakdown(keys_of) -> List[Dict[str, Any]]:
            groups: Dict[str, Dict[str, Any]] = {}
            for item in tasks:
                for key in keys_of(item):
                    group = groups.setdefault(key, {"key": key, "attempts": 0, "correct": 0, "tasks": 0})
                    group["attempts"] += item["attempts"]
                    group["correct"] += item["correct"]
                    group["tasks"] += 1
            for group in groups.values():
                group["accuracy"] = _ratio(group["correct"], group["attempts"])
            return sorted(groups.values(), key=lambda group: (-group["attempts"], group["key"]))

        total_attempts = sum(item["attempts"] for item in tasks)
        total_first = sum(item["first_attempts"] for item in tasks)
        return {
            "period": window.describe(),
            "summary": {
                "attempts": total_attempts,
                "accuracy": _ratio(sum(item["correct"] for item in tasks), total_attempts),
                "first_attempts": total_first,
                "first_accuracy": _ratio(sum(item["first_correct"] for item in tasks), total_first),
                "students": _int(counts[0]),
                "tasks_attempted": len(tasks),
                "tasks_total": _int(counts[1]),
                "hard_tasks": sum(1 for item in tasks if item["is_hard"]),
                "pending_reports": _int(counts[2]),
            },
            "by_type": breakdown(lambda item: [item["question_type"]]),
            "by_difficulty": sorted(breakdown(lambda item: [item["difficulty"] or ""]), key=lambda group: group["key"]),
            # An empty key collects tasks without a topic.
            "by_topic": breakdown(lambda item: item["topics"] or [""])[:TOPIC_LIMIT],
            "tasks": tasks[:TASK_LIMIT],
            "truncated": len(tasks) > TASK_LIMIT,
            "thresholds": {"hard_task_min_attempts": HARD_TASK_MIN_ATTEMPTS, "hard_task_max_accuracy": HARD_TASK_MAX_ACCURACY},
        }

    async def get_modules(self, window: StatsWindow, *, exclude_admins: bool = False) -> Dict[str, Any]:
        """Progress is the state right now; answers and accuracy belong to the selected period.

        A lesson counts as completed when every mini-lesson that has tasks is fully solved.
        """
        bounds = (window.start_utc, window.end_utc)
        async with self._connection() as db:
            structure = await self._rows(db, """
                SELECT m.id, m.name, sec.name, l.id, l.title, l.lesson_number, ml.id, ml.mini_index
                FROM modules m
                LEFT JOIN sections sec ON sec.module_id = m.id
                LEFT JOIN lessons l ON l.section_id = sec.id
                LEFT JOIN mini_lessons ml ON ml.lesson_id = l.id
                ORDER BY m.sort_order, m.id, sec.sort_order, sec.id,
                         l.sort_order, COALESCE(l.lesson_number, 0), l.id, ml.mini_index, ml.id
            """)
            mini_totals, completed = await self._load_mini_progress(db, exclude_admins)
            period_rows = await self._rows(db, f"""
                SELECT s.user_id, t.mini_lesson_id,
                       COUNT(*),
                       COUNT(*) FILTER (WHERE s.is_correct = 1)
                FROM solutions s
                JOIN tasks t ON t.id = s.task_id
                WHERE s.created_at >= ? AND s.created_at < ?
                  AND t.mini_lesson_id IS NOT NULL{_without_admins("s.user_id", exclude_admins)}
                GROUP BY s.user_id, t.mini_lesson_id
            """, bounds)
            started_rows = await self._rows(db, f"""
                SELECT DISTINCT s.user_id, t.mini_lesson_id
                FROM solutions s
                JOIN tasks t ON t.id = s.task_id
                WHERE t.mini_lesson_id IS NOT NULL{_without_admins("s.user_id", exclude_admins)}
            """)

        started: Dict[int, Set[int]] = {}
        period: Dict[int, Dict[int, Tuple[int, int]]] = {}
        for user_id, mini_id in started_rows:
            started.setdefault(int(mini_id), set()).add(int(user_id))
        for user_id, mini_id, attempts, correct in period_rows:
            started.setdefault(int(mini_id), set()).add(int(user_id))
            if attempts:
                period.setdefault(int(mini_id), {})[int(user_id)] = (_int(attempts), _int(correct))
        for user_id, minis in completed.items():
            for mini_id in minis:
                started.setdefault(mini_id, set()).add(user_id)

        def finished(user_id: int, mini_ids: List[int]) -> bool:
            done = completed.get(user_id, {})
            return bool(mini_ids) and all(done.get(mini_id, 0) >= mini_totals[mini_id] for mini_id in mini_ids)

        def activity_of(mini_ids: List[int]) -> Dict[str, Any]:
            attempts = correct = 0
            users: Set[int] = set()
            for mini_id in mini_ids:
                for user_id, (count, right) in period.get(mini_id, {}).items():
                    attempts += count
                    correct += right
                    users.add(user_id)
            return {"attempts": attempts, "correct": correct, "accuracy": _ratio(correct, attempts),
                    "active_students": len(users)}

        modules: Dict[int, Dict[str, Any]] = {}
        lessons: Dict[int, Dict[str, Any]] = {}
        for module_id, module_name, section_name, lesson_id, title, number, mini_id, mini_index in structure:
            module = modules.setdefault(int(module_id), {"id": int(module_id), "name": module_name, "lessons": []})
            if lesson_id is None:
                continue
            lesson = lessons.get(int(lesson_id))
            if lesson is None:
                lesson = lessons[int(lesson_id)] = {
                    "id": int(lesson_id), "title": title, "lesson_number": number,
                    "section_name": section_name, "minis": [],
                }
                module["lessons"].append(lesson)
            if mini_id is not None:
                lesson["minis"].append({"id": int(mini_id), "mini_index": mini_index})

        all_started: Set[int] = set()
        all_finished_lesson: Set[int] = set()
        for module in modules.values():
            module_minis: List[int] = []
            module_started: Set[int] = set()
            for lesson in module["lessons"]:
                with_tasks = [mini["id"] for mini in lesson["minis"] if mini_totals.get(mini["id"])]
                lesson_started: Set[int] = set()
                for mini_id in with_tasks:
                    lesson_started |= started.get(mini_id, set())
                lesson_finished = {user_id for user_id in lesson_started if finished(user_id, with_tasks)}
                for mini in lesson["minis"]:
                    mini_users = started.get(mini["id"], set()) if mini_totals.get(mini["id"]) else set()
                    mini.update({
                        "tasks": mini_totals.get(mini["id"], 0),
                        "started": len(mini_users),
                        "completed": sum(1 for user_id in mini_users if finished(user_id, [mini["id"]])),
                    })
                lesson.update({
                    "tasks": sum(mini_totals[mini_id] for mini_id in with_tasks),
                    "started": len(lesson_started),
                    "completed": len(lesson_finished),
                    **activity_of(with_tasks),
                })
                module_minis.extend(with_tasks)
                module_started |= lesson_started
                all_finished_lesson |= lesson_finished
            module_tasks = sum(mini_totals[mini_id] for mini_id in module_minis)
            progress = [
                min(1.0, sum(completed.get(user_id, {}).get(mini_id, 0) for mini_id in module_minis) / module_tasks)
                for user_id in module_started
            ] if module_tasks else []
            module.update({
                "lessons_count": len(module["lessons"]),
                "tasks": module_tasks,
                "started": len(module_started),
                "completed": sum(1 for user_id in module_started if finished(user_id, module_minis)),
                "average_progress": round(sum(progress) / len(progress), 4) if progress else None,
                **activity_of(module_minis),
            })
            all_started |= module_started

        module_list = list(modules.values())
        attempts = sum(module["attempts"] for module in module_list)
        return {
            "period": window.describe(),
            "summary": {
                "modules": len(module_list),
                "lessons": len(lessons),
                "tasks": sum(module["tasks"] for module in module_list),
                "students_started": len(all_started),
                "students_completed_lesson": len(all_finished_lesson),
                "attempts": attempts,
                "accuracy": _ratio(sum(module["correct"] for module in module_list), attempts),
            },
            "modules": module_list,
        }

    async def get_trial_tests(self, window: StatsWindow, *, exclude_admins: bool = False,
                              include_email: bool = False) -> Dict[str, Any]:
        admins = _without_admins("r.user_id", exclude_admins)
        async with self._connection() as db:
            result_rows = await self._rows(db, f"""
                SELECT r.id, r.user_id, u.nickname, r.trial_test_id, r.score, r.total, r.percentage,
                       r.completed_at, {window.local_day("r.completed_at")}, u.email
                FROM trial_test_results r
                LEFT JOIN users u ON u.id = r.user_id
                WHERE r.completed_at >= ? AND r.completed_at < ?{admins}
                ORDER BY r.id
            """, (window.previous_start_utc, window.end_utc))
            test_rows = await self._rows(db, """
                SELECT tt.id, tt.title, folder.name
                FROM trial_tests tt
                LEFT JOIN trial_test_folders folder ON folder.id = tt.folder_id
                ORDER BY tt.sort_order, tt.id
            """)
            # Stored answers are a JSON object keyed by the question id.
            question_rows = await self._rows(db, f"""
                SELECT ttt.id, ttt.trial_test_id, ttt.sort_order, ttt.deleted_at IS NOT NULL, bt.text,
                       COALESCE(stats.shown, 0), COALESCE(stats.correct, 0), COALESCE(stats.skipped, 0)
                FROM trial_test_tasks ttt
                LEFT JOIN bank_tasks bt ON bt.id = ttt.bank_task_id
                LEFT JOIN (
                    SELECT entry.key AS task_key,
                           COUNT(*) AS shown,
                           COUNT(*) FILTER (WHERE entry.value ->> 'correct' IN ('true', '1')) AS correct,
                           COUNT(*) FILTER (WHERE btrim(COALESCE(entry.value ->> 'answer', '')) = '') AS skipped
                    FROM (
                        SELECT r.answers
                        FROM trial_test_results r
                        WHERE r.completed_at >= ? AND r.completed_at < ?{admins}
                          AND r.answers IS NOT NULL
                          AND left(btrim(r.answers), 1) = '{{'
                    ) filtered
                    CROSS JOIN LATERAL jsonb_each(
                        mathbot_try_jsonb_object(filtered.answers)
                    ) AS entry(key, value)
                    GROUP BY entry.key
                ) stats ON stats.task_key = ttt.id::text
                WHERE ttt.deleted_at IS NULL OR stats.shown > 0
                ORDER BY ttt.trial_test_id, ttt.sort_order, ttt.id
            """, (window.start_utc, window.end_utc))

        results = [
            {
                "id": int(row[0]), "user_id": int(row[1]), "nickname": row[2], "trial_test_id": int(row[3]),
                "score": _int(row[4]), "total": _int(row[5]), "percentage": float(row[6] or 0),
                "completed_at": _iso(row[7]), "day": row[8], "email": row[9],
            }
            for row in result_rows
        ]
        current = [
            item for item in results
            if window.start is None or (item["day"] is not None and item["day"] >= window.start)
        ]
        previous = [
            item for item in results
            if window.start is not None and item["day"] is not None and item["day"] < window.start
        ]

        def averages(items: List[Dict[str, Any]]) -> Dict[str, Any]:
            scores = [item["percentage"] for item in items]
            return {
                "attempts": len(items),
                "students": len({item["user_id"] for item in items}),
                "average": _ratio(sum(scores), len(scores) * 100),
                "median": round(median(scores) / 100, 4) if scores else None,
                "best": round(max(scores) / 100, 4) if scores else None,
            }

        questions_by_test: Dict[int, List[Dict[str, Any]]] = {}
        for row in question_rows:
            shown, correct = _int(row[5]), _int(row[6])
            questions_by_test.setdefault(int(row[1]), []).append({
                "task_id": int(row[0]), "number": _int(row[2]) + 1, "deleted": bool(row[3]),
                "text_preview": _preview(row[4], 200),
                "answers": shown, "correct": correct, "skipped": _int(row[7]), "accuracy": _ratio(correct, shown),
            })

        tests = []
        for row in test_rows:
            test_id = int(row[0])
            attempts = [item for item in current if item["trial_test_id"] == test_id]
            questions = questions_by_test.get(test_id, [])
            tests.append({
                "id": test_id, "title": row[1], "folder": row[2],
                "questions_count": sum(1 for item in questions if not item["deleted"]),
                **averages(attempts),
                "last_completed_at": max((item["completed_at"] for item in attempts if item["completed_at"]), default=None),
                "questions": questions if attempts else [],
            })
        tests.sort(key=lambda item: (-item["attempts"], item["id"]))

        distribution = [{"from": low, "to": low + 10, "count": 0} for low in range(0, 100, 10)]
        for item in current:
            distribution[min(9, max(0, int(item["percentage"] // 10)))]["count"] += 1

        first = window.start or min(
            (item["day"] for item in current if item["day"] is not None),
            default=window.today - timedelta(days=29),
        )
        granularity, buckets = bucket_plan(first, window.today)
        points = []
        for start, end in buckets:
            scores = [
                item["percentage"] for item in current
                if item["day"] is not None and start <= item["day"] <= end
            ]
            points.append({"start": start.isoformat(), "end": end.isoformat(), "attempts": len(scores),
                           "average": _ratio(sum(scores), len(scores) * 100)})

        now, before = averages(current), averages(previous)
        titles = {int(row[0]): row[1] for row in test_rows}
        return {
            "period": window.describe(),
            "summary": {
                "attempts": self._kpi(window, now["attempts"], before["attempts"]),
                "students": self._kpi(window, now["students"], before["students"]),
                "average": self._kpi(window, now["average"], before["average"]),
                "median": now["median"],
                "best": now["best"],
                "tests_total": len(test_rows),
                "tests_taken": sum(1 for item in tests if item["attempts"]),
            },
            "series": {"granularity": granularity, "points": points},
            "distribution": distribution,
            "tests": tests,
            "emails_visible": include_email,
            "recent": [
                {
                    "result_id": item["id"], "user_id": item["user_id"], "nickname": item["nickname"],
                    **({"email": item["email"]} if include_email else {}),
                    "trial_test_id": item["trial_test_id"], "title": titles.get(item["trial_test_id"]),
                    "score": item["score"], "total": item["total"], "percentage": round(item["percentage"] / 100, 4),
                    "completed_at": item["completed_at"],
                }
                for item in sorted(current, key=lambda item: -item["id"])[:RECENT_LIMIT]
            ],
        }

    async def get_quizzes(self, window: StatsWindow, *, include_email: bool = False) -> Dict[str, Any]:
        """Live quiz usage. Hosts are teachers, so admin accounts are never filtered out here.

        include_email adds each game's host email (super admins only, like the other tabs): an
        account without a nickname is otherwise just "—"."""
        async with self._connection() as db:
            session_rows = await self._rows(db, f"""
                WITH period_sessions AS (
                    SELECT s.id, s.quiz_id, s.host_id, s.status, s.created_at, s.settings
                    FROM quiz_sessions s
                    WHERE s.created_at >= ? AND s.created_at < ?
                )
                SELECT s.id, s.quiz_id, q.title, s.host_id, host.nickname, s.status, s.created_at,
                       {window.local_day("s.created_at")},
                       COALESCE(p.participants, 0), COALESCE(p.guests, 0),
                       COALESCE(a.answers, 0), COALESCE(a.correct, 0), host.email, s.settings
                FROM period_sessions s
                JOIN quizzes q ON q.id = s.quiz_id
                LEFT JOIN users host ON host.id = s.host_id
                LEFT JOIN (
                    SELECT session_id, COUNT(*) AS participants, COUNT(*) FILTER (WHERE user_id IS NULL) AS guests
                    FROM quiz_participants
                    WHERE session_id IN (SELECT id FROM period_sessions)
                    GROUP BY session_id
                ) p ON p.session_id = s.id
                LEFT JOIN (
                    SELECT session_id, COUNT(*) AS answers, COUNT(*) FILTER (WHERE is_correct = 1) AS correct
                    FROM quiz_answers
                    WHERE session_id IN (SELECT id FROM period_sessions)
                    GROUP BY session_id
                ) a ON a.session_id = s.id
                ORDER BY s.id
            """, (window.previous_start_utc, window.end_utc))
            quizzes_total = _int((await self._rows(db, "SELECT COUNT(*) FROM quizzes"))[0][0])

        sessions = [
            {
                "session_id": int(row[0]), "quiz_id": int(row[1]), "title": row[2], "host_id": row[3],
                "host_nickname": row[4], "status": row[5], "created_at": _iso(row[6]), "day": row[7],
                "participants": _int(row[8]), "guests": _int(row[9]), "answers": _int(row[10]),
                "correct": _int(row[11]), "accuracy": _ratio(_int(row[11]), _int(row[10])),
                "host_email": row[12],
                # «Жеке ойнау» games: one player who is also the host.
                "mode": "solo" if is_solo_settings(row[13]) else "live",
            }
            for row in session_rows
        ]
        current = [
            item for item in sessions
            if window.start is None or (item["day"] is not None and item["day"] >= window.start)
        ]
        previous = [
            item for item in sessions
            if window.start is not None and item["day"] is not None and item["day"] < window.start
        ]

        def totals(items: List[Dict[str, Any]]) -> Dict[str, Any]:
            answered = sum(item["answers"] for item in items)
            return {
                "sessions": len(items),
                "participants": sum(item["participants"] for item in items),
                "answers": answered,
                "accuracy": _ratio(sum(item["correct"] for item in items), answered),
            }

        by_quiz: Dict[int, Dict[str, Any]] = {}
        for item in current:
            quiz = by_quiz.setdefault(item["quiz_id"], {
                "quiz_id": item["quiz_id"], "title": item["title"], "sessions": 0, "participants": 0,
                "answers": 0, "correct": 0, "last_session_at": None,
            })
            quiz["sessions"] += 1
            quiz["participants"] += item["participants"]
            quiz["answers"] += item["answers"]
            quiz["correct"] += item["correct"]
            quiz["last_session_at"] = max(filter(None, (quiz["last_session_at"], item["created_at"])), default=None)
        quizzes = sorted(by_quiz.values(), key=lambda quiz: (-quiz["sessions"], -quiz["participants"], quiz["quiz_id"]))
        for quiz in quizzes:
            quiz["accuracy"] = _ratio(quiz.pop("correct"), quiz["answers"])

        first = window.start or min(
            (item["day"] for item in current if item["day"] is not None),
            default=window.today - timedelta(days=29),
        )
        granularity, buckets = bucket_plan(first, window.today)
        points = [
            {
                "start": start.isoformat(), "end": end.isoformat(),
                "sessions": sum(1 for item in current if item["day"] is not None and start <= item["day"] <= end),
                "participants": sum(
                    item["participants"] for item in current
                    if item["day"] is not None and start <= item["day"] <= end
                ),
            }
            for start, end in buckets
        ]
        now, before = totals(current), totals(previous)
        return {
            "period": window.describe(),
            "summary": {
                "sessions": self._kpi(window, now["sessions"], before["sessions"]),
                "participants": self._kpi(window, now["participants"], before["participants"]),
                "answers": self._kpi(window, now["answers"], before["answers"]),
                "accuracy": self._kpi(window, now["accuracy"], before["accuracy"]),
                "finished_sessions": sum(1 for item in current if item["status"] == "finished"),
                "guests": sum(item["guests"] for item in current),
                # People who ran a game for others; a student playing alone is not a host.
                "hosts": len({item["host_id"] for item in current if item["mode"] != "solo"}),
                "solo_sessions": sum(1 for item in current if item["mode"] == "solo"),
                "quizzes_total": quizzes_total,
                "quizzes_played": len(quizzes),
            },
            "series": {"granularity": granularity, "points": points},
            "quizzes": quizzes,
            "emails_visible": include_email,
            "recent": [
                {
                    **{key: item[key] for key in (
                        "session_id", "quiz_id", "title", "host_nickname", "status", "created_at", "mode",
                        "participants", "guests", "answers", "accuracy",
                    )},
                    **({"host_email": item["host_email"]} if include_email else {}),
                }
                for item in sorted(current, key=lambda item: -item["session_id"])[:RECENT_LIMIT]
            ],
        }

    async def get_quiz_session_analysis(
        self, session_id: int, *, include_email: bool = False, now: Optional[datetime] = None,
    ) -> Optional[Dict[str, Any]]:
        """One live quiz game question by question and player by player; None when it does not exist."""
        async with self._connection() as db:
            session_rows = await self._rows(db, """
                SELECT s.id, s.quiz_id, q.title, host.nickname, s.status, s.settings,
                       s.created_at, s.started_at, s.finished_at, host.email
                FROM quiz_sessions s
                JOIN quizzes q ON q.id = s.quiz_id
                LEFT JOIN users host ON host.id = s.host_id
                WHERE s.id = ?
            """, (session_id,))
            if not session_rows:
                return None
            question_rows = await self._rows(db, """
                SELECT question_id, position, snapshot_json FROM quiz_session_questions
                WHERE session_id = ? ORDER BY position
            """, (session_id,))
            participant_rows = await self._rows(db, """
                SELECT p.id, p.nickname, p.user_id, u.nickname, u.email, p.score, p.correct_count,
                       p.is_finished, p.joined_at, p.last_active_at
                FROM quiz_participants p
                LEFT JOIN users u ON u.id = p.user_id
                WHERE p.session_id = ?
            """, (session_id,))
            answer_rows = await self._rows(db, """
                SELECT participant_id, question_id, user_answer, is_correct, time_taken_seconds,
                       points_awarded, answered_at
                FROM quiz_answers WHERE session_id = ?
            """, (session_id,))

        session = dict(zip(
            ("id", "quiz_id", "title", "host_nickname", "status", "settings", "created_at", "started_at", "finished_at",
             "host_email"),
            session_rows[0],
        ))
        questions = []
        for question_id, position, snapshot in question_rows:
            try:
                parsed = json.loads(snapshot) if isinstance(snapshot, str) else dict(snapshot or {})
            except ValueError:
                parsed = {}
            questions.append({"question_id": question_id, "position": position, "snapshot": parsed})
        participants = [
            dict(zip(("id", "nickname", "user_id", "account_nickname", "email", "score", "correct_count",
                      "is_finished", "joined_at", "last_active_at"), row))
            for row in participant_rows
        ]
        answers = [
            dict(zip(("participant_id", "question_id", "user_answer", "is_correct", "time_taken_seconds",
                      "points_awarded", "answered_at"), row))
            for row in answer_rows
        ]
        return analyze_quiz_session(session, questions, participants, answers,
                                    now=now, include_email=include_email)

    async def get_constructor(
        self,
        window: StatsWindow,
        *,
        exclude_admins: bool = False,
        include_email: bool = False,
    ) -> Dict[str, Any]:
        """Task constructor (/task-builder) analytics: saved collections, bank coverage, branding and downloads."""
        tc_admins = _without_admins("tc.user_id", exclude_admins)
        dl_admins = _without_admins("d.user_id", exclude_admins)
        async with self._connection() as db:
            track_downloads = await self._has_collection_download_tracking(db)
            collection_rows = await self._rows(db, f"""
                SELECT tc.id, tc.user_id, u.nickname, u.email, u.is_admin,
                       tc.title, tc.header_text, tc.pptx_font, tc.task_ids,
                       tc.title_image, tc.background_image,
                       tc.created_at, tc.updated_at,
                       {window.local_day("tc.created_at")},
                       {window.local_day("tc.updated_at")},
                       tc.deleted_at, {window.local_day("tc.deleted_at")}
                FROM task_collections tc
                LEFT JOIN users u ON u.id = tc.user_id
                WHERE TRUE{tc_admins}
                ORDER BY tc.updated_at DESC, tc.id DESC
            """)
            bank_tasks_total = _int((await self._rows(db, f"""
                SELECT COUNT(*)
                FROM bank_tasks bt
                WHERE bt.deleted_at IS NULL AND {NOT_DRAFT_TWIN_SQL}
            """))[0][0])
            topic_tree = {
                str(row[1]): (int(row[0]), int(row[2]) if row[2] is not None else None)
                for row in await self._rows(db, "SELECT id, name, parent_id FROM bank_topics")
            }
            # The first day anyone used the constructor, admins included: before it there is nothing to
            # compare with, so a previous period that starts earlier gets no growth arrows.
            first_days = [
                row[0] for row in await self._rows(db, f"""
                    SELECT MIN({window.local_day("created_at")}) FROM task_collections
                    {"UNION ALL SELECT MIN(" + window.local_day("created_at") + ") FROM task_collection_downloads"
                     if track_downloads else ""}
                """) if row[0] is not None
            ]
            launched_on: Optional[date] = min(first_days) if first_days else None

            download_rows = await self._rows(db, f"""
                SELECT d.id, d.collection_id, d.collection_title, d.user_id,
                       u.nickname, u.email, u.is_admin,
                       d.format, d.include_answers, d.task_count,
                       d.created_at, {window.local_day("d.created_at")}
                FROM task_collection_downloads d
                LEFT JOIN users u ON u.id = d.user_id
                WHERE d.created_at >= ? AND d.created_at < ?{dl_admins}
                ORDER BY d.id DESC
            """, (window.previous_start_utc, window.end_utc)) if track_downloads else []

            all_download_counts = await self._rows(db, f"""
                SELECT d.collection_id, COUNT(*)
                FROM task_collection_downloads d
                WHERE d.collection_id IS NOT NULL{dl_admins}
                GROUP BY d.collection_id
            """) if track_downloads else []

            ever_download_users = {
                int(row[0]) for row in await self._rows(db, f"""
                    SELECT DISTINCT d.user_id
                    FROM task_collection_downloads d
                    WHERE TRUE{dl_admins}
                """)
            } if track_downloads else set()

            def _parse_ids(raw: Any) -> List[int]:
                if isinstance(raw, str):
                    try:
                        raw = json.loads(raw)
                    except ValueError:
                        return []
                if not isinstance(raw, list):
                    return []
                return list(dict.fromkeys(
                    item for item in raw if isinstance(item, int) and not isinstance(item, bool) and item > 0
                ))

            parsed_ids_by_collection: Dict[int, List[int]] = {}
            all_referenced_ids: Set[int] = set()
            for row in collection_rows:
                c_ids = _parse_ids(row[8])
                parsed_ids_by_collection[int(row[0])] = c_ids
                all_referenced_ids.update(c_ids)

            active_tasks_by_id: Dict[int, Dict[str, Any]] = {}
            if all_referenced_ids:
                sorted_ids = sorted(all_referenced_ids)
                for start_idx in range(0, len(sorted_ids), 500):
                    chunk = sorted_ids[start_idx : start_idx + 500]
                    placeholders = ",".join("?" for _ in chunk)
                    for trow in await self._rows(db, f"""
                        SELECT bt.id, bt.text, bt.question_type, bt.difficulty,
                               ARRAY(
                                   SELECT topic.name
                                   FROM bank_task_topic_map map
                                   JOIN bank_topics topic ON topic.id = map.topic_id
                                   WHERE map.bank_task_id = bt.id
                                   ORDER BY topic.name_norm
                               ),
                               ARRAY(
                                   SELECT src.name
                                   FROM bank_task_source_map smap
                                   JOIN bank_sources src ON src.id = smap.source_id
                                   WHERE smap.bank_task_id = bt.id
                                   ORDER BY src.name_norm
                               )
                        FROM bank_tasks bt
                        WHERE bt.id IN ({placeholders})
                          AND bt.deleted_at IS NULL
                          AND {NOT_DRAFT_TWIN_SQL}
                    """, chunk):
                        active_tasks_by_id[int(trow[0])] = {
                            "bank_task_id": int(trow[0]),
                            "text_preview": _preview(trow[1], 300),
                            "question_type": trow[2] or "input",
                            "difficulty": trow[3],
                            "topics": list(trow[4] or []),
                            "sources": list(trow[5] or []),
                        }

        total_downloads_by_collection: Dict[int, int] = {
            int(row[0]): _int(row[1]) for row in all_download_counts if row[0] is not None
        }

        def _in_current(day: Optional[date]) -> bool:
            return day is not None and day <= window.today and (window.start is None or day >= window.start)

        def _in_previous(day: Optional[date]) -> bool:
            return (
                window.previous_start is not None
                and window.previous_end is not None
                and day is not None
                and window.previous_start <= day <= window.previous_end
            )

        collections: List[Dict[str, Any]] = []
        for row in collection_rows:
            cid = int(row[0])
            active_ids = [tid for tid in parsed_ids_by_collection[cid] if tid in active_tasks_by_id]
            collections.append({
                "collection_id": cid,
                "user_id": int(row[1]),
                "nickname": row[2],
                "email": row[3],
                "is_admin": bool(row[4]),
                "title": row[5] or f"Жинақ #{cid}",
                "header_text": (row[6] or "").strip(),
                "pptx_font": row[7] or "JUZ40 FONTS",
                "active_ids": active_ids,
                "task_count": len(active_ids),
                "has_title_image": bool(row[9]),
                "has_background_image": bool(row[10]),
                "created_at": _iso(row[11]),
                "updated_at": _iso(row[12]),
                "created_day": row[13],
                "updated_day": row[14],
                "deleted_at": _iso(row[15]) if row[15] else None,
                "deleted_day": row[16],
            })
        # Deleted collections still count as made (and their authors as active); everything about
        # what collections hold — tasks, topics, design — counts only the ones still saved.
        saved = [item for item in collections if not item["deleted_at"]]

        downloads = [
            {
                "id": int(row[0]),
                "collection_id": int(row[1]) if row[1] is not None else None,
                "collection_title": row[2] or "",
                "user_id": int(row[3]),
                "nickname": row[4],
                "email": row[5],
                "is_admin": bool(row[6]),
                "format": row[7],
                "include_answers": bool(row[8]),
                "task_count": _int(row[9]),
                "created_at": _iso(row[10]),
                "day": row[11],
            }
            for row in download_rows
        ]
        current_downloads = [item for item in downloads if _in_current(item["day"])]
        previous_downloads = [item for item in downloads if _in_previous(item["day"])]

        created_current = sum(1 for item in collections if _in_current(item["created_day"]))
        created_previous = sum(1 for item in collections if _in_previous(item["created_day"]))
        deleted_current = sum(1 for item in collections if _in_current(item["deleted_day"]))
        comparable = bool(
            window.days and window.previous_start is not None and launched_on is not None
            and launched_on <= window.previous_start
        )

        def _compared(value: Any, previous: Any) -> Dict[str, Any]:
            return {"value": value, "previous": previous if comparable else None}

        current_authors: Set[int] = set()
        previous_authors: Set[int] = set()
        authors_by_day: Dict[date, Set[int]] = {}
        for item in collections:
            uid = item["user_id"]
            for day in (item["created_day"], item["updated_day"], item["deleted_day"]):
                if day is None:
                    continue
                if _in_current(day):
                    current_authors.add(uid)
                    authors_by_day.setdefault(day, set()).add(uid)
                elif _in_previous(day):
                    previous_authors.add(uid)
        for item in downloads:
            day = item["day"]
            uid = item["user_id"]
            if _in_current(day):
                current_authors.add(uid)
                if day is not None:
                    authors_by_day.setdefault(day, set()).add(uid)
            elif _in_previous(day):
                previous_authors.add(uid)

        pdf_current = sum(1 for item in current_downloads if item["format"] == "pdf")
        pptx_current = sum(1 for item in current_downloads if item["format"] == "pptx")
        with_answers_current = sum(1 for item in current_downloads if item["include_answers"])

        collections_total = len(saved)
        non_empty = [item for item in saved if item["task_count"] > 0]
        tasks_in_collections = sum(item["task_count"] for item in saved)
        task_counts = sorted(item["task_count"] for item in non_empty)
        unique_used_ids = {tid for item in saved for tid in item["active_ids"]}
        authors_total = len({item["user_id"] for item in collections} | ever_download_users)
        orphan_downloads = sum(1 for item in current_downloads if item["collection_id"] is None)
        admin_collections_created = sum(
            1 for item in collections if item["is_admin"] and _in_current(item["created_day"])
        )
        admin_downloads = sum(1 for item in current_downloads if item["is_admin"])

        custom_header_count = sum(1 for item in saved if item["header_text"])
        custom_title_image_count = sum(1 for item in saved if item["has_title_image"])
        custom_background_image_count = sum(1 for item in saved if item["has_background_image"])
        custom_images_count = sum(
            1 for item in saved if item["has_title_image"] or item["has_background_image"]
        )
        branded_count = sum(
            1
            for item in saved
            if item["header_text"]
            or item["has_title_image"]
            or item["has_background_image"]
            or item["pptx_font"] != "JUZ40 FONTS"
        )

        # Font distribution across saved collections.
        font_counts: Dict[str, int] = {}
        for item in saved:
            font_counts[item["pptx_font"]] = font_counts.get(item["pptx_font"], 0) + 1
        by_font = [
            {"font": font, "collections": count, "share": _ratio(count, collections_total)}
            for font, count in sorted(font_counts.items(), key=lambda pair: (-pair[1], pair[0]))
        ]

        # Popular bank tasks & topics across saved collections.
        names_by_id = {topic_id: name for name, (topic_id, _parent) in topic_tree.items()}

        def _lineage(topic: str) -> List[str]:
            """The topic and its parents up to the root of the bank's topic tree."""
            path = [topic]
            parent = topic_tree.get(topic, (0, None))[1]
            while parent is not None and len(path) < 10:
                name = names_by_id.get(parent)
                if name is None or name in path:
                    break
                path.append(name)
                parent = topic_tree.get(name, (0, None))[1]
            return path

        def _sections(topics: List[str]) -> List[Tuple[str, Optional[str], str]]:
            """(section, its root, most specific topic) for each topic of a task that no other topic of it narrows."""
            lineages = {topic: _lineage(topic) for topic in topics}
            narrower = {ancestor for path in lineages.values() for ancestor in path[1:]}
            placed = []
            for topic, path in lineages.items():
                if topic in narrower:
                    continue
                section = path[-2] if len(path) >= 2 else path[-1]
                root = path[-1] if len(path) >= 2 else None
                placed.append((section, root, topic))
            return placed

        task_usage: Dict[int, Dict[str, Set[int]]] = {}
        topic_collections: Dict[str, Set[int]] = {}
        topic_tasks: Dict[str, Set[int]] = {}
        topic_roots: Dict[str, Optional[str]] = {}
        subtopic_tasks: Dict[str, Dict[str, Set[int]]] = {}
        for item in saved:
            cid = item["collection_id"]
            uid = item["user_id"]
            for tid in item["active_ids"]:
                usage = task_usage.setdefault(tid, {"collections": set(), "authors": set()})
                usage["collections"].add(cid)
                usage["authors"].add(uid)
                meta = active_tasks_by_id[tid]
                for section, root, topic in (_sections(meta["topics"]) or [("", None, "")]):
                    topic_collections.setdefault(section, set()).add(cid)
                    topic_tasks.setdefault(section, set()).add(tid)
                    topic_roots.setdefault(section, root)
                    if topic != section:
                        subtopic_tasks.setdefault(section, {}).setdefault(topic, set()).add(tid)

        # Only tasks taken more than once say something; those chosen by different authors first.
        popular_tasks = [
            {
                **active_tasks_by_id[tid],
                "collections_count": len(usage["collections"]),
                "authors_count": len(usage["authors"]),
            }
            for tid, usage in sorted(
                task_usage.items(),
                key=lambda pair: (-len(pair[1]["authors"]), -len(pair[1]["collections"]), pair[0]),
            )
            if len(usage["collections"]) >= 2
        ][:100]
        by_topic = [
            {
                "topic": topic,
                "parent": topic_roots.get(topic),
                "collections": len(cids),
                "tasks": len(topic_tasks.get(topic, set())),
                "share": _ratio(len(cids), len(non_empty)),
                "subtopics": [
                    {"topic": name, "tasks": len(tids)}
                    for name, tids in sorted(
                        subtopic_tasks.get(topic, {}).items(), key=lambda pair: (-len(pair[1]), pair[0])
                    )[:4]
                ],
            }
            for topic, cids in sorted(
                topic_collections.items(),
                key=lambda pair: (-len(pair[1]), -len(topic_tasks.get(pair[0], set())), pair[0]),
            )[:TOPIC_LIMIT]
        ]

        # Per-author constructor summary (saved collections + period activity/downloads).
        author_map: Dict[int, Dict[str, Any]] = {}
        for item in collections:
            uid = item["user_id"]
            touched = item["deleted_at"] or item["updated_at"]
            entry = author_map.setdefault(uid, {
                "user_id": uid,
                "nickname": item["nickname"],
                "email": item["email"],
                "is_admin": item["is_admin"],
                "collections": 0,
                "collections_in_period": 0,
                "total_tasks": 0,
                "downloads": 0,
                "pdf_downloads": 0,
                "pptx_downloads": 0,
                "last_activity_at": None,
            })
            if not item["deleted_at"]:
                entry["collections"] += 1
                entry["total_tasks"] += item["task_count"]
            if _in_current(item["created_day"]) or _in_current(item["updated_day"]) or _in_current(item["deleted_day"]):
                entry["collections_in_period"] += 1
            if touched and (not entry["last_activity_at"] or touched > entry["last_activity_at"]):
                entry["last_activity_at"] = touched

        period_downloads_by_collection: Dict[int, int] = {}
        for dl in current_downloads:
            if dl["collection_id"] is not None:
                period_downloads_by_collection[dl["collection_id"]] = (
                    period_downloads_by_collection.get(dl["collection_id"], 0) + 1
                )
            uid = dl["user_id"]
            entry = author_map.setdefault(uid, {
                "user_id": uid,
                "nickname": dl["nickname"],
                "email": dl["email"],
                "is_admin": dl["is_admin"],
                "collections": 0,
                "collections_in_period": 0,
                "total_tasks": 0,
                "downloads": 0,
                "pdf_downloads": 0,
                "pptx_downloads": 0,
                "last_activity_at": None,
            })
            entry["downloads"] += 1
            if dl["format"] == "pdf":
                entry["pdf_downloads"] += 1
            elif dl["format"] == "pptx":
                entry["pptx_downloads"] += 1
            if dl["created_at"] and (not entry["last_activity_at"] or dl["created_at"] > entry["last_activity_at"]):
                entry["last_activity_at"] = dl["created_at"]

        authors = []
        for entry in sorted(
            author_map.values(),
            key=lambda item: (
                -item["downloads"],
                -item["collections_in_period"],
                -item["collections"],
                -item["total_tasks"],
                item["user_id"],
            ),
        )[:200]:
            row_out = {k: v for k, v in entry.items() if k != "email"}
            if include_email:
                row_out["email"] = entry["email"]
            authors.append(row_out)

        # Recent collections created or updated in the period (or all collections for "all").
        scoped_collections = [
            item
            for item in collections
            if _in_current(item["created_day"])
            or _in_current(item["updated_day"])
            or _in_current(item["deleted_day"])
            or period_downloads_by_collection.get(item["collection_id"], 0) > 0
        ]
        recent_collections = []
        for item in scoped_collections[:100]:
            cid = item["collection_id"]
            coll_out: Dict[str, Any] = {
                "collection_id": cid,
                "title": item["title"],
                "header_text": item["header_text"],
                "user_id": item["user_id"],
                "nickname": item["nickname"],
                "is_admin": item["is_admin"],
                "task_count": item["task_count"],
                "pptx_font": item["pptx_font"],
                "has_title_image": item["has_title_image"],
                "has_background_image": item["has_background_image"],
                "downloads": period_downloads_by_collection.get(cid, 0),
                "total_downloads": total_downloads_by_collection.get(cid, 0),
                "created_at": item["created_at"],
                "updated_at": item["updated_at"],
                "deleted_at": item["deleted_at"],
            }
            if include_email:
                coll_out["email"] = item["email"]
            recent_collections.append(coll_out)

        # Time-series buckets across the selected period.
        first = window.start
        if first is None:
            known_days = [
                day
                for day in (
                    *(c["created_day"] for c in collections),
                    *(d["day"] for d in current_downloads),
                )
                if day is not None
            ]
            first = min(known_days) if known_days else window.today - timedelta(days=29)
        granularity, buckets = bucket_plan(first, window.today)
        points = []
        for start, end in buckets:
            bucket_authors: Set[int] = set()
            day_cursor = start
            while day_cursor <= end:
                bucket_authors |= authors_by_day.get(day_cursor, set())
                day_cursor += timedelta(days=1)
            b_pdf = sum(
                1 for d in current_downloads if d["format"] == "pdf" and d["day"] is not None and start <= d["day"] <= end
            )
            b_pptx = sum(
                1 for d in current_downloads if d["format"] == "pptx" and d["day"] is not None and start <= d["day"] <= end
            )
            points.append({
                "start": start.isoformat(),
                "end": end.isoformat(),
                "collections_created": sum(
                    1 for c in collections if c["created_day"] is not None and start <= c["created_day"] <= end
                ),
                "pdf_downloads": b_pdf,
                "pptx_downloads": b_pptx,
                "downloads": b_pdf + b_pptx,
                "active_authors": len(bucket_authors),
            })

        return {
            "period": window.describe(),
            "summary": {
                "collections_created": _compared(created_current, created_previous),
                "collections_deleted": deleted_current,
                "active_authors": _compared(len(current_authors), len(previous_authors)),
                "downloads": _compared(len(current_downloads), len(previous_downloads)),
                "orphan_downloads": orphan_downloads,
                "admin_collections_created": admin_collections_created,
                "admin_downloads": admin_downloads,
                "pdf_downloads": pdf_current,
                "pptx_downloads": pptx_current,
                "downloads_with_answers": with_answers_current,
                "with_answers_share": _ratio(with_answers_current, len(current_downloads)),
                "collections_total": collections_total,
                "non_empty_collections": len(non_empty),
                "empty_collections": collections_total - len(non_empty),
                "authors_total": authors_total,
                "tasks_in_collections": tasks_in_collections,
                "unique_bank_tasks": len(unique_used_ids),
                "bank_tasks_total": bank_tasks_total,
                "avg_tasks_per_collection": round(tasks_in_collections / len(non_empty), 1) if non_empty else None,
                # One admin export of 700 tasks makes the average meaningless; the median is what a collection looks like.
                "median_tasks_per_collection": median(task_counts) if task_counts else None,
                "max_tasks_per_collection": task_counts[-1] if task_counts else None,
                "custom_header_count": custom_header_count,
                "custom_title_image_count": custom_title_image_count,
                "custom_background_image_count": custom_background_image_count,
                "custom_images_count": custom_images_count,
                "branded_count": branded_count,
                "branded_share": _ratio(branded_count, collections_total),
            },
            "series": {"granularity": granularity, "points": points},
            "by_font": by_font,
            "by_topic": by_topic,
            "popular_tasks": popular_tasks,
            "authors": authors,
            "recent_collections": recent_collections,
            "download_tracking_enabled": track_downloads,
            "emails_visible": include_email,
            "launched_on": launched_on.isoformat() if launched_on else None,
            "comparable": comparable,
        }

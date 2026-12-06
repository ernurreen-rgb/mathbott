"""Breakdown of one live quiz game for the admin: questions, players and every answer.

Pure functions over rows the statistics repository reads, so they test without a database.
Times are stored as UTC text ("YYYY-MM-DD HH:MM:SS"); the result carries ISO instants.
"""
from __future__ import annotations

import json
import re
from collections import Counter
from datetime import datetime, timedelta, timezone
from statistics import median
from typing import Any, Dict, Iterable, List, Mapping, Optional, Set

from utils.quiz import QUIZ_STALE_HOURS, TIMEOUT_ANSWER, public_question

# An answer this fast leaves no time to read a question: a player with many of them is tapping.
FAST_ANSWER_SECONDS = 1.5
GUESS_MIN_ANSWERS = 5
GUESS_FAST_SHARE = 0.3
OTHER_ANSWERS_LIMIT = 5


def _moment(value: Any) -> Optional[datetime]:
    text = str(value or "").strip()
    if not text:
        return None
    try:
        moment = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        return None
    return moment.astimezone(timezone.utc).replace(tzinfo=None) if moment.tzinfo else moment


def _iso(moment: Optional[datetime]) -> Optional[str]:
    return moment.strftime("%Y-%m-%dT%H:%M:%SZ") if moment else None


def _ratio(part: float, whole: float) -> Optional[float]:
    return round(part / whole, 4) if whole else None


def _median(values: List[float]) -> Optional[float]:
    return round(median(values), 1) if values else None


def _labels(value: Any) -> Set[str]:
    """Option labels in a stored answer or key: "C", "A,C", "A; C" or a JSON list."""
    text = str(value or "").strip()
    if not text:
        return set()
    if text.startswith("["):
        try:
            parsed = json.loads(text)
            if isinstance(parsed, list):
                return {str(item).strip().upper() for item in parsed if str(item).strip()}
        except ValueError:
            pass
    return {part.strip().upper() for part in re.split(r"[,;\s]+", text) if part.strip()}


def _question_view(question_id: int, position: int, snapshot: Mapping[str, Any]) -> Dict[str, Any]:
    public = public_question(dict(snapshot))
    return {
        "question_id": int(question_id),
        "position": int(position),
        "question_text": public.get("question_text") or "",
        "question_type": public.get("question_type") or "mcq",
        "time_limit_seconds": int(snapshot.get("time_limit_seconds") or 30),
        "options": [
            {"id": str(option["id"]), "text": option.get("text", "")}
            for option in public["options"] if option.get("id") is not None
        ],
        "correct_answer": str(snapshot.get("correct_answer") or ""),
    }


def analyze_quiz_session(
    session: Mapping[str, Any],
    questions: Iterable[Mapping[str, Any]],
    participants: Iterable[Mapping[str, Any]],
    answers: Iterable[Mapping[str, Any]],
    *,
    now: Optional[datetime] = None,
    include_email: bool = False,
) -> Dict[str, Any]:
    now = now or datetime.now(timezone.utc).replace(tzinfo=None)
    question_views = sorted(
        (_question_view(q["question_id"], q["position"], q["snapshot"]) for q in questions),
        key=lambda view: view["position"],
    )
    by_question = {view["question_id"]: view for view in question_views}
    answer_rows = [dict(row) for row in answers]
    by_participant: Dict[int, List[Dict[str, Any]]] = {}
    for row in answer_rows:
        by_participant.setdefault(int(row["participant_id"]), []).append(row)

    def is_timeout(row: Mapping[str, Any]) -> bool:
        return str(row.get("user_answer") or "") == TIMEOUT_ANSWER

    def limit_of(row: Mapping[str, Any]) -> int:
        view = by_question.get(int(row["question_id"]))
        return view["time_limit_seconds"] if view else 30

    def is_late(row: Mapping[str, Any]) -> bool:
        return not is_timeout(row) and float(row.get("time_taken_seconds") or 0) >= limit_of(row)

    # Questions: how many answered, how right, how fast, and what was chosen.
    question_stats = []
    for view in question_views:
        rows = [row for row in answer_rows if int(row["question_id"]) == view["question_id"]]
        given = [row for row in rows if not is_timeout(row)]
        correct = sum(1 for row in rows if row.get("is_correct"))
        option_ids = {option["id"].upper() for option in view["options"]}
        key = _labels(view["correct_answer"]) if option_ids else set()
        picked: Counter = Counter()
        others: Counter = Counter()
        others_correct: Dict[str, bool] = {}
        for row in given:
            text = str(row.get("user_answer") or "").strip()
            labels = _labels(text) if option_ids else set()
            if labels and labels <= option_ids:
                picked.update(labels)
            elif text:
                others[text] += 1
                others_correct[text] = others_correct.get(text, False) or bool(row.get("is_correct"))
        question_stats.append({
            **view,
            "answers": len(rows),
            "correct": correct,
            "accuracy": _ratio(correct, len(rows)),
            "median_time_seconds": _median([float(row.get("time_taken_seconds") or 0) for row in given]),
            "timeouts": len(rows) - len(given),
            "late": sum(1 for row in given if is_late(row)),
            "choices": [
                {"id": option["id"], "text": option["text"], "count": picked.get(option["id"].upper(), 0),
                 "correct": option["id"].upper() in key}
                for option in view["options"]
            ],
            "other_answers": [
                {"answer": text, "count": count, "correct": others_correct.get(text, False)}
                for text, count in others.most_common(OTHER_ANSWERS_LIMIT)
            ],
        })

    # Players, in the game's own ranking (score, then right answers, then who joined first).
    players_raw = sorted(
        (dict(row) for row in participants),
        key=lambda row: (-int(row.get("score") or 0), -int(row.get("correct_count") or 0), int(row["id"])),
    )
    players = []
    for rank, row in enumerate(players_raw, start=1):
        rows = by_participant.get(int(row["id"]), [])
        given = [item for item in rows if not is_timeout(item)]
        times = [float(item.get("time_taken_seconds") or 0) for item in given]
        fast = sum(1 for value in times if value < FAST_ANSWER_SECONDS)
        moments = sorted(filter(None, (_moment(item.get("answered_at")) for item in rows)))
        duration = None
        if moments:
            first = min(rows, key=lambda item: _moment(item.get("answered_at")) or moments[0])
            duration = int((moments[-1] - moments[0]).total_seconds() + float(first.get("time_taken_seconds") or 0))
        correct = sum(1 for item in rows if item.get("is_correct"))
        player = {
            "participant_id": int(row["id"]),
            "rank": rank,
            "nickname": row.get("nickname") or "",
            "user_id": row.get("user_id"),
            "account_nickname": row.get("account_nickname"),
            "score": int(row.get("score") or 0),
            "answers": len(rows),
            "correct": correct,
            "accuracy": _ratio(correct, len(rows)),
            "is_finished": bool(row.get("is_finished")),
            "median_time_seconds": _median(times),
            "fast_answers": fast,
            "late": sum(1 for item in given if is_late(item)),
            "timeouts": len(rows) - len(given),
            "guessing": len(given) >= GUESS_MIN_ANSWERS and fast / len(given) >= GUESS_FAST_SHARE,
            "joined_at": _iso(_moment(row.get("joined_at"))),
            "duration_seconds": duration,
        }
        if include_email:
            player["email"] = row.get("email")
        players.append(player)

    activity = [
        _moment(session.get("created_at")), _moment(session.get("started_at")),
        *(_moment(row.get("last_active_at")) for row in players_raw),
        *(_moment(row.get("answered_at")) for row in answer_rows),
    ]
    last_activity = max(filter(None, activity), default=None)
    answer_moments = sorted(filter(None, (_moment(row.get("answered_at")) for row in answer_rows)))
    total_correct = sum(1 for row in answer_rows if row.get("is_correct"))
    settings = session.get("settings")
    if isinstance(settings, str):
        try:
            settings = json.loads(settings or "{}")
        except ValueError:
            settings = {}
    status = str(session.get("status") or "")
    stale = (
        status != "finished" and last_activity is not None
        and last_activity < now - timedelta(hours=QUIZ_STALE_HOURS)
    )
    return {
        "session": {
            "session_id": int(session["id"]),
            "quiz_id": int(session["quiz_id"]),
            "title": session.get("title") or "",
            "host_nickname": session.get("host_nickname"),
            **({"host_email": session.get("host_email")} if include_email else {}),
            "status": status,
            "shuffle_questions": bool((settings or {}).get("shuffle_questions")),
            "mode": "solo" if (settings or {}).get("mode") == "solo" else "live",
            "created_at": _iso(_moment(session.get("created_at"))),
            "started_at": _iso(_moment(session.get("started_at"))),
            "finished_at": _iso(_moment(session.get("finished_at"))),
            "last_activity_at": _iso(last_activity),
            "stale": stale,
        },
        "summary": {
            "questions": len(question_views),
            "players": len(players),
            "guests": sum(1 for player in players if player["user_id"] is None),
            "finished_players": sum(1 for player in players if player["is_finished"]),
            "answers": len(answer_rows),
            "correct": total_correct,
            "accuracy": _ratio(total_correct, len(answer_rows)),
            "timeouts": sum(1 for row in answer_rows if is_timeout(row)),
            "late": sum(1 for row in answer_rows if is_late(row)),
            "median_time_seconds": _median(
                [float(row.get("time_taken_seconds") or 0) for row in answer_rows if not is_timeout(row)]
            ),
            "guessing_players": sum(1 for player in players if player["guessing"]),
            "first_answer_at": _iso(answer_moments[0]) if answer_moments else None,
            "last_answer_at": _iso(answer_moments[-1]) if answer_moments else None,
        },
        "thresholds": {
            "fast_answer_seconds": FAST_ANSWER_SECONDS,
            "guess_fast_share": GUESS_FAST_SHARE,
            "guess_min_answers": GUESS_MIN_ANSWERS,
            "stale_hours": QUIZ_STALE_HOURS,
        },
        "questions": question_stats,
        "players": players,
        # Every answer, for the per-player sheet of the Excel export.
        "answers": [
            {
                "participant_id": int(row["participant_id"]),
                "question_id": int(row["question_id"]),
                "answer": "" if is_timeout(row) else str(row.get("user_answer") or ""),
                "timeout": is_timeout(row),
                "correct": bool(row.get("is_correct")),
                "time_seconds": round(float(row.get("time_taken_seconds") or 0), 1),
                "points": int(row.get("points_awarded") or 0),
            }
            for row in sorted(answer_rows, key=lambda item: (int(item["participant_id"]), int(item["question_id"])))
        ],
    }

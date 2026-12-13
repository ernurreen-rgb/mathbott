"""Quiz domain rules shared by transactions and HTTP serializers."""
import hashlib
import json
from typing import Any

from utils.validation import is_task_answer_correct


class QuizError(ValueError):
    def __init__(self, kind: str, message: str, *, retry_after: int | None = None):
        super().__init__(message)
        self.kind = kind
        self.retry_after = retry_after


def token_hash(token: str) -> str:
    if not isinstance(token, str) or not 32 <= len(token) <= 256:
        raise QuizError("unauthorized", "Participant token required")
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


# The server starts a question's clock when the activation request reaches it, but the player sees
# the question only once the response is back on the device, which then counts the full limit; the
# answer travels to the server again. So a tap on the last second shown can arrive just after the
# limit (timeout submissions land about 0.5 s late, up to 1 s; more on 3G). Answers within this
# grace still count, and score like an answer at the very end of the limit.
ANSWER_GRACE_SECONDS = 2.0


# The client sends this when a question's time runs out without an answer.
TIMEOUT_ANSWER = "__timeout__"
# A game nobody has touched for this long is closed by the nightly maintenance run: hosts often
# open the next game without pressing «Аяқтау», and an open game keeps its PIN and its results.
QUIZ_STALE_HOURS = 6

# «Жеке ойнау»: a game with one player who is also its host (settings {"mode": "solo"}).
SOLO_MODE = "solo"


def is_solo_settings(settings) -> bool:
    """Whether quiz_sessions.settings (a dict or its JSON text) marks a solo game."""
    if isinstance(settings, str):
        try:
            settings = json.loads(settings or "{}")
        except ValueError:
            return False
    return isinstance(settings, dict) and settings.get("mode") == SOLO_MODE


def answer_in_time(time_limit: int, time_taken: float) -> bool:
    return time_taken < max(1.0, float(time_limit)) + ANSWER_GRACE_SECONDS


def calculate_speed_points(base_points: int, time_limit: int, time_taken: float, current_streak: int) -> int:
    total_time = max(1.0, float(time_limit))
    if not answer_in_time(time_limit, time_taken):
        return 0
    fraction = max(0.0, min(1.0, (total_time - time_taken) / total_time))
    bonus = min(500, max(0, (current_streak - 1) * 100))
    return max(100, int(base_points * (0.5 + 0.5 * fraction)) + bonus)


def _normalize_quiz_options(raw_options: Any) -> list[dict]:
    if isinstance(raw_options, str):
        try:
            raw_options = json.loads(raw_options)
        except Exception:
            return []
    if not isinstance(raw_options, list):
        return []
    normalized: list[dict] = []
    for opt in raw_options:
        if not isinstance(opt, dict):
            continue
        opt_id = opt.get("id") if opt.get("id") is not None else opt.get("label")
        label = opt.get("label") if opt.get("label") is not None else opt.get("id")
        normalized.append({
            **opt,
            "id": opt_id,
            "label": label,
            "text": opt.get("text", ""),
        })
    return normalized


def _normalize_quiz_tf_value(value: Any) -> Any:
    """Quiz editor stores True/False as A/B while bank & validation use true/false."""
    if value is None:
        return value
    cleaned = str(value).strip().lower()
    if cleaned == "a":
        return "true"
    if cleaned == "b":
        return "false"
    return value


def check_question_answer(question: dict, answer: str) -> bool:
    question_type = question.get("question_type", "input")
    correct_answer = question.get("correct_answer")
    normalized_answer: Any = answer
    if question_type == "tf":
        correct_answer = _normalize_quiz_tf_value(correct_answer)
        normalized_answer = _normalize_quiz_tf_value(answer)
    task_payload: dict[str, Any] = {
        "question_type": "mcq" if question_type == "multi_select" else question_type,
        "answer": correct_answer,
        "options": _normalize_quiz_options(question.get("options")),
        "accepted_answers": question.get("accepted_answers"),
    }
    if question.get("answer_mode") is not None:
        task_payload["answer_mode"] = question.get("answer_mode")
    return is_task_answer_correct(task_payload, normalized_answer)


def public_question(question: dict) -> dict:
    # Whitelist nested fields too: imported option dictionaries may contain keys.
    options = _normalize_quiz_options(question.get("options"))
    return {**{key: question.get(key) for key in (
        "id", "quiz_id", "question_text", "question_type", "time_limit_seconds",
        "points", "sort_order", "image_filename",
    )}, "options": [{"id": opt.get("id"), "text": opt.get("text", "")}
                    for opt in options]}


def public_participant(participant: dict) -> dict:
    return {key: participant.get(key) for key in (
        "id", "session_id", "nickname", "avatar_color", "score", "streak",
        "correct_count", "total_answered", "is_finished", "joined_at", "last_active_at",
    )}


def answer_result(answer: dict, participant: dict, question: dict) -> dict[str, Any]:
    return {
        "is_correct": bool(answer["is_correct"]),
        "points_awarded": answer["points_awarded"],
        "streak": participant["streak"],
        "total_score": participant["score"],
        "correct_answer": question.get("correct_answer") if not answer["is_correct"] else None,
        "explanation": question.get("explanation"),
    }

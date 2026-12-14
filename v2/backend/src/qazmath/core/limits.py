"""Shared Pydantic validators for bounded student answers and distributed rate-limit dependency."""

from __future__ import annotations

import json
import logging
from typing import Any

from fastapi import Depends, HTTPException, Request, status
from redis.exceptions import RedisError

from qazmath.core.redis import AsyncKVStore
from qazmath.core.security import get_current_user_optional, get_kv_store
from qazmath.db.models.identity import User

MAX_SINGLE_ANSWER_CHARS = 512
MAX_LIST_ANSWER_ITEMS = 16
MAX_SERIALIZED_ANSWER_BYTES = 2048
MAX_EXAM_ANSWER_SLOTS = 120

logger = logging.getLogger(__name__)


def validate_submitted_answer(value: Any) -> Any:
    """Reject arbitrarily large or nested JSON payloads on answer-submission endpoints."""
    if value is None or isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        if len(str(value)) > 64:
            raise ValueError("Numeric answer too long")
        return value
    if isinstance(value, str):
        if len(value) > MAX_SINGLE_ANSWER_CHARS:
            raise ValueError(f"Answer exceeds {MAX_SINGLE_ANSWER_CHARS} characters")
        return value
    if isinstance(value, list):
        if len(value) > MAX_LIST_ANSWER_ITEMS:
            raise ValueError(f"Answer list exceeds {MAX_LIST_ANSWER_ITEMS} items")
        cleaned: list[str] = []
        for elem in value:
            if not isinstance(elem, (str, int, float, bool)) and elem is not None:
                raise ValueError("Nested objects are not allowed inside answer lists")
            s = "" if elem is None else str(elem)
            if len(s) > MAX_SINGLE_ANSWER_CHARS:
                raise ValueError(f"Answer element exceeds {MAX_SINGLE_ANSWER_CHARS} characters")
            cleaned.append(s)
        if len(json.dumps(cleaned, ensure_ascii=False).encode("utf-8")) > MAX_SERIALIZED_ANSWER_BYTES:
            raise ValueError("Serialized answer exceeds size limit")
        return cleaned
    raise ValueError("Submitted answer must be a string, boolean, number, or flat list of strings")


def validate_exam_answers_map(answers: dict[str, Any]) -> dict[str, Any]:
    """Validate slot_id -> answer mapping size and each individual slot value."""
    if len(answers) > MAX_EXAM_ANSWER_SLOTS:
        raise ValueError(f"Exam answers cannot exceed {MAX_EXAM_ANSWER_SLOTS} slots")
    validated: dict[str, Any] = {}
    for key, val in answers.items():
        if len(str(key)) > 32:
            raise ValueError("Invalid exam slot key")
        validated[str(key)] = validate_submitted_answer(val)
    return validated


def has_submitted_answer(value: Any) -> bool:
    """Return True only when the student actually provided a non-empty answer."""
    if value is None:
        return False
    if isinstance(value, bool):
        return True
    if isinstance(value, (int, float)):
        return True
    if isinstance(value, str):
        return len(value.strip()) > 0
    if isinstance(value, list):
        return any(has_submitted_answer(elem) for elem in value)
    return False


def rate_limit_dependency(
    *,
    bucket: str,
    auth_limit: int,
    anon_limit: int,
    window_seconds: int = 60,
) -> Any:
    """FastAPI dependency enforcing Redis-backed rate limits per user ID or client IP."""

    async def _enforce(
        request: Request,
        store: AsyncKVStore = Depends(get_kv_store),
        user: User | None = Depends(get_current_user_optional),
    ) -> None:
        if user is not None:
            key = f"qm:rl:{bucket}:u:{user.id}"
            limit = auth_limit
        else:
            ip = request.client.host if request.client else "unknown"
            key = f"qm:rl:{bucket}:ip:{ip}"
            limit = anon_limit

        try:
            decision = await store.check_rate_limit(key, limit=limit, window_seconds=window_seconds)
        except (RedisError, OSError):
            # Fail open: a Redis outage must not turn every answer check into a 500.
            logger.warning("Rate limiter unavailable for bucket %s; request allowed", bucket, exc_info=True)
            return
        if not decision.allowed:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Too many requests, please try again shortly",
                headers={"Retry-After": str(decision.retry_after_seconds)},
            )

    return _enforce

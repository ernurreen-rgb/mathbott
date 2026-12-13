"""Pure helpers for choosing a single student-facing topic and difficulty label on trial-test tasks."""
from __future__ import annotations

from typing import Any, Dict, Iterable, Mapping, Optional

_INTERNAL_TOPIC_PREFIXES = (
    "тексеру_",
    "тексеру ",
    "проверка_",
    "проверка ",
)

_BROAD_ROOT_TOPICS = frozenset({
    "алгебра",
    "геометрия",
})

_VALID_DIFFICULTIES = frozenset({"A", "B", "C"})


def normalize_difficulty(value: Any) -> Optional[str]:
    """Return 'A' | 'B' | 'C' when valid, otherwise None."""
    if not isinstance(value, str):
        return None
    cleaned = value.strip().upper()
    return cleaned if cleaned in _VALID_DIFFICULTIES else None


def is_internal_topic(name_norm: str) -> bool:
    """Return True for internal QA/check tags that should never be shown to students."""
    cleaned = " ".join((name_norm or "").strip().lower().split())
    if not cleaned:
        return True
    return any(cleaned.startswith(prefix) for prefix in _INTERNAL_TOPIC_PREFIXES)


def _topic_depth(topic_id: int, parent_by_id: Mapping[int, Optional[int]]) -> int:
    depth = 0
    visited = {topic_id}
    cursor = parent_by_id.get(topic_id)
    while cursor is not None and cursor not in visited and depth < 64:
        visited.add(cursor)
        depth += 1
        cursor = parent_by_id.get(cursor)
    return depth


def _ancestor_ids(topic_id: int, parent_by_id: Mapping[int, Optional[int]]) -> set[int]:
    ancestors: set[int] = set()
    visited = {topic_id}
    cursor = parent_by_id.get(topic_id)
    hops = 0
    while cursor is not None and cursor not in visited and hops < 64:
        visited.add(cursor)
        ancestors.add(cursor)
        cursor = parent_by_id.get(cursor)
        hops += 1
    return ancestors


def pick_display_topic(
    topics: Iterable[Mapping[str, Any]],
    parent_by_id: Mapping[int, Optional[int]],
) -> Optional[str]:
    """Pick the single most specific student-facing topic from a bank task's topic set.

    - Excludes internal check tags (e.g. ``Тексеру_ҰБТ_2026``).
    - Excludes topics that are ancestors of another topic attached to the same task.
    - Excludes bare broad subject roots (``Алгебра``, ``Геометрия``) when no subtopic exists.
    - Prefers the deepest leaf in the topic tree, breaking ties deterministically.
    """
    eligible: list[Dict[str, Any]] = []
    seen_ids: set[int] = set()
    for raw in topics:
        name = " ".join(str(raw.get("name") or "").strip().split())
        if not name:
            continue
        name_norm = " ".join(str(raw.get("name_norm") or name).strip().lower().split())
        if is_internal_topic(name_norm):
            continue
        tid = int(raw["id"])
        if tid in seen_ids:
            continue
        seen_ids.add(tid)
        pid = raw.get("parent_id")
        eligible.append({
            "id": tid,
            "name": name,
            "name_norm": name_norm,
            "parent_id": int(pid) if pid is not None else None,
        })

    if not eligible:
        return None

    attached_ancestors: set[int] = set()
    for topic in eligible:
        attached_ancestors.update(_ancestor_ids(topic["id"], parent_by_id))

    leaves = [topic for topic in eligible if topic["id"] not in attached_ancestors]
    if not leaves:
        leaves = eligible

    specific = [
        topic
        for topic in leaves
        if not (topic["parent_id"] is None and topic["name_norm"] in _BROAD_ROOT_TOPICS)
    ]
    if not specific:
        return None

    best = min(
        specific,
        key=lambda topic: (
            -_topic_depth(topic["id"], parent_by_id),
            topic["name_norm"],
            topic["id"],
        ),
    )
    return best["name"]

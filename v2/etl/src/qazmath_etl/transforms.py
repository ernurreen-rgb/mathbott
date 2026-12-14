"""Pure, typed V1 -> V2 row transformation functions covering all 46 active V1 tables.

Zero DB I/O in this module so every edge case (dirty TEXT timestamps, case-variant emails,
cyclic topic trees, twin separation, JSONB unpacking, quiz TF A/B normalization, solo PIN cleanup)
is exhaustively unit-testable.
"""

from __future__ import annotations

import hashlib
import json
import re
from dataclasses import dataclass
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any
from urllib.parse import unquote, urlsplit

_VALID_TEXT_SCALES = frozenset({"sm", "md", "lg"})
_VALID_DIFFICULTIES = frozenset({"A", "B", "C"})
_VALID_ADMIN_ROLES = frozenset({"super_admin", "content_editor", "reviewer"})
_VALID_LOCALES = frozenset({"kk", "ru"})
_VALID_QUIZ_MODES = frozenset({"teacher_paced", "self_paced", "solo"})
_VALID_QUIZ_STATUSES = frozenset({"lobby", "in_progress", "finished"})
_VALID_PUSH_STATUSES = frozenset({"none", "disabled", "sending", "partial", "done"})
_VALID_DEVICE_STATES = frozenset({"unsupported", "install", "denied", "off", "on"})
_VALID_REMINDER_ACTIONS = frozenset({"seen", "offered", "enabled", "snoozed", "failed"})
_VALID_REPORT_STATUSES = frozenset({"pending", "resolved", "dismissed"})
_VALID_PROGRESS_STATUSES = frozenset({"not_started", "in_progress", "completed"})
_LABEL_RE = re.compile(r"^[A-Za-z]$")

_TRUE_VALUES = frozenset({"true", "1", "a", "yes", "да", "иә", "верно", "шын"})
_FALSE_VALUES = frozenset({"false", "0", "b", "no", "нет", "жоқ", "неверно", "жалған"})


def parse_v1_timestamp(raw: Any, *, fallback: datetime | None = None) -> datetime | None:
    """Parse V1 heterogeneous TEXT/TIMESTAMPTZ values into UTC-aware `datetime`."""
    if raw is None:
        return fallback
    if isinstance(raw, datetime):
        return raw.astimezone(UTC) if raw.tzinfo else raw.replace(tzinfo=UTC)
    if isinstance(raw, date):
        return datetime(raw.year, raw.month, raw.day, tzinfo=UTC)
    text = str(raw).strip()
    if not text:
        return fallback
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    for candidate in (text, text.replace(" ", "T")):
        try:
            dt = datetime.fromisoformat(candidate)
            return dt.astimezone(UTC) if dt.tzinfo else dt.replace(tzinfo=UTC)
        except ValueError:
            pass
    for fmt in ("%Y-%m-%d %H:%M:%S.%f", "%Y-%m-%d %H:%M:%S", "%Y-%m-%d"):
        try:
            return datetime.strptime(text, fmt).replace(tzinfo=UTC)
        except ValueError:
            continue
    return fallback


def parse_v1_date(raw: Any) -> date | None:
    if raw is None:
        return None
    if isinstance(raw, datetime):
        return raw.date()
    if isinstance(raw, date):
        return raw
    text = str(raw).strip()
    if not text:
        return None
    try:
        return date.fromisoformat(text[:10])
    except ValueError:
        dt = parse_v1_timestamp(text)
        return dt.date() if dt else None


def safe_json(raw: Any, default: Any) -> Any:
    """Safely parse TEXT JSON or return existing dict/list, falling back to `default` on corruption."""
    if raw is None:
        return default
    if isinstance(raw, (dict, list)):
        return raw
    if isinstance(raw, (bytes, bytearray)):
        raw = raw.decode("utf-8", errors="replace")
    text = str(raw).strip()
    if not text:
        return default
    try:
        return json.loads(text)
    except (ValueError, TypeError):
        return default


_SAFE_V2_MEDIA_KEY_RE = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9/_\-.]{1,254}$")
_SAFE_SLUG_RE = re.compile(r"[^a-zA-Z0-9_\-]+")


def extract_v1_source_media_key(raw: Any, *, default_prefix: str = "uploads") -> str | None:
    """Extract the exact V1 S3 object key from a filename or URL (stripping host & `?v=2` query)."""
    if raw is None:
        return None
    text = str(raw).strip()
    if not text:
        return None
    parsed = urlsplit(text)
    path = unquote(parsed.path if parsed.scheme else text.split("?", 1)[0].split("#", 1)[0])
    path = path.replace("\\", "/").lstrip("/")
    if not path:
        return None
    segments = [seg for seg in path.split("/") if seg]
    if not segments or any(seg in (".", "..") or ".." in seg for seg in segments):
        return None
    cleaned = "/".join(segments)
    if "/" not in cleaned:
        return f"{default_prefix}/{cleaned}"
    return cleaned


def normalize_media_key(raw: Any, *, default_prefix: str = "uploads") -> str | None:
    """Normalize V1 filename/URL into a deterministic ASCII-safe R2 object key (`[a-zA-Z0-9/_-.]`).

    Legacy filenames containing spaces, parens, Cyrillic, or `?v=2` (e.g. `bank/12/solution (1).jpg?v=2`)
    are deterministically sanitized with a short SHA-256 suffix so they never break V2 validation or URLs.
    """
    source_key = extract_v1_source_media_key(raw, default_prefix=default_prefix)
    if source_key is None:
        return None
    if _SAFE_V2_MEDIA_KEY_RE.match(source_key):
        return source_key

    parts = source_key.split("/")
    filename = parts[-1]
    dir_segments = [_SAFE_SLUG_RE.sub("_", seg).strip("._-") or "dir" for seg in parts[:-1]]
    if "." in filename:
        stem, raw_ext = filename.rsplit(".", 1)
        ext = re.sub(r"[^a-zA-Z0-9]", "", raw_ext).lower()[:10]
    else:
        stem, ext = filename, ""

    safe_stem = _SAFE_SLUG_RE.sub("_", stem).strip("._-")[:80] or "asset"
    digest = hashlib.sha256(source_key.encode("utf-8")).hexdigest()[:10]
    safe_file = f"{safe_stem}_{digest}.{ext}" if ext else f"{safe_stem}_{digest}"
    prefix = "/".join(dir_segments)
    candidate = f"{prefix}/{safe_file}" if prefix else f"{default_prefix}/{safe_file}"
    return candidate[:255]


def normalize_name_norm(name: str) -> str:
    return re.sub(r"\s+", " ", name.strip()).casefold()


# ---------------------------------------------------------------------------
# User Email Deduplication (Case-Variant CITEXT Safety)
# ---------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class DeduplicatedUsers:
    rows: list[dict[str, Any]]
    id_remap: dict[int, int]  # old_user_id -> canonical_user_id


def deduplicate_and_transform_users(v1_rows: list[dict[str, Any]]) -> DeduplicatedUsers:
    """Deduplicate case-variant emails before inserting into V2 `CITEXT UNIQUE` column.

    Keeps the lowest user ID per lowercase email, aggregates `total_solved`/`streak` safely,
    preserves the highest admin role, and returns `id_remap` for all downstream FK tables.
    """
    role_rank = {"super_admin": 3, "content_editor": 2, "reviewer": 1, None: 0}
    grouped: dict[str, list[dict[str, Any]]] = {}

    for row in sorted(v1_rows, key=lambda r: int(r["id"])):
        raw_email = str(row.get("email") or "").strip().lower()
        if not raw_email:
            raw_email = f"legacy-user-{row['id']}@migrated.invalid"
        grouped.setdefault(raw_email, []).append(row)

    out_rows: list[dict[str, Any]] = []
    id_remap: dict[int, int] = {}
    now = datetime.now(UTC)

    for email, group in grouped.items():
        primary = group[0]
        canonical_id = int(primary["id"])
        best_role: str | None = None
        best_nick: str | None = None
        best_locale: str | None = None
        max_streak = 0
        max_solved = 0
        latest_streak_on: date | None = None
        latest_active: datetime | None = None
        latest_path: str | None = None
        earliest_created: datetime | None = None

        for row in group:
            rid = int(row["id"])
            id_remap[rid] = canonical_id

            raw_role = str(row.get("admin_role") or "").strip().lower()
            role = raw_role if raw_role in _VALID_ADMIN_ROLES else None
            if role is None and bool(row.get("is_admin")):
                role = "super_admin"
            if role_rank[role] > role_rank[best_role]:
                best_role = role

            nick = str(row.get("nickname") or "").strip()
            if nick and not best_nick:
                best_nick = nick[:40]

            loc = str(row.get("language") or row.get("locale") or "").strip().lower()
            if loc in _VALID_LOCALES and not best_locale:
                best_locale = loc

            max_streak = max(max_streak, max(0, int(row.get("streak") or 0)))
            max_solved = max(max_solved, max(0, int(row.get("total_solved") or 0)))

            s_date = parse_v1_date(row.get("last_streak_date") or row.get("last_streak_on"))
            if s_date and (latest_streak_on is None or s_date > latest_streak_on):
                latest_streak_on = s_date

            act = parse_v1_timestamp(row.get("last_active") or row.get("last_active_at"))
            if act and (latest_active is None or act > latest_active):
                latest_active = act
                path_val = str(row.get("last_seen_path") or "").strip()
                if path_val:
                    latest_path = path_val

            cr = parse_v1_timestamp(row.get("created_at"))
            if cr and (earliest_created is None or cr < earliest_created):
                earliest_created = cr

        created_at = earliest_created or now
        out_rows.append(
            {
                "id": canonical_id,
                "email": email,
                "nickname": best_nick,
                "admin_role": best_role,
                "locale": best_locale,
                "streak": max_streak,
                "last_streak_on": latest_streak_on,
                "total_solved": max_solved,
                "last_active_at": latest_active,
                "last_seen_path": latest_path,
                "created_at": created_at,
                "updated_at": latest_active or created_at,
            }
        )

    out_rows.sort(key=lambda r: int(r["id"]))
    return DeduplicatedUsers(rows=out_rows, id_remap=id_remap)


# ---------------------------------------------------------------------------
# Topics -> PostgreSQL LTREE Path Computation (with Cycle & Orphan Protection)
# ---------------------------------------------------------------------------


def compute_topic_ltree_rows(v1_topics: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Transform `bank_topics` into V2 `topics` rows with cycle-safe `LTREE` paths (`t1.t4.t9`)."""
    by_id: dict[int, dict[str, Any]] = {int(t["id"]): t for t in v1_topics}
    paths: dict[int, str] = {}
    clean_parents: dict[int, int | None] = {}

    def _resolve(tid: int, stack: set[int]) -> str:
        if tid in paths:
            return paths[tid]
        row = by_id[tid]
        raw_parent = row.get("parent_id")
        parent_id = int(raw_parent) if raw_parent is not None else None
        if parent_id == tid or parent_id not in by_id or parent_id in stack:
            clean_parents[tid] = None
            paths[tid] = f"t{tid}"
            return paths[tid]
        stack.add(tid)
        parent_path = _resolve(parent_id, stack)
        stack.remove(tid)
        clean_parents[tid] = parent_id
        paths[tid] = f"{parent_path}.t{tid}"
        return paths[tid]

    for tid in sorted(by_id):
        _resolve(tid, set())

    # Deduplicate name_norm cleanly (preserve lowest ID, disambiguate collision safely)
    seen_norms: set[str] = set()
    rows: list[dict[str, Any]] = []
    # Topological sort: shorter paths (roots) first so FK parent_id always exists!
    ordered_ids = sorted(by_id.keys(), key=lambda i: (paths[i].count("."), i))
    for tid in ordered_ids:
        row = by_id[tid]
        name = str(row.get("name") or f"Topic {tid}").strip() or f"Topic {tid}"
        norm = normalize_name_norm(str(row.get("name_norm") or name))
        if norm in seen_norms:
            norm = f"{norm} #{tid}"
        seen_norms.add(norm)
        rows.append(
            {
                "id": tid,
                "parent_id": clean_parents[tid],
                "name": name,
                "name_norm": norm,
                "path": paths[tid],
            }
        )
    return rows


# ---------------------------------------------------------------------------
# Item Kind, Payload & Canonical Answer-Key Normalization (Bank, Tasks, Quizzes)
# ---------------------------------------------------------------------------


def _parse_label_list(raw: Any) -> list[str]:
    parsed = safe_json(raw, None)
    if isinstance(parsed, list):
        return [str(x).strip().upper() for x in parsed if str(x).strip()]
    text = str(raw or "").strip()
    if not text:
        return []
    if "," in text:
        parts = [p.strip().upper() for p in text.split(",") if p.strip()]
        if all(_LABEL_RE.match(p) for p in parts):
            return parts
    return [text.upper()]


def _normalize_options(raw_options: Any) -> list[dict[str, str]]:
    parsed = safe_json(raw_options, [])
    if not isinstance(parsed, list):
        return []
    out: list[dict[str, str]] = []
    for idx, opt in enumerate(parsed):
        if isinstance(opt, dict):
            label = str(opt.get("label") or chr(65 + idx)).strip().upper()
            text = str(opt.get("text") or "").strip()
            out.append({"label": label, "text": text})
        elif isinstance(opt, str):
            out.append({"label": chr(65 + idx), "text": opt.strip()})
    return out


def normalize_v1_task_content(
    row: dict[str, Any], *, is_quiz: bool = False
) -> tuple[str, str, dict[str, Any], dict[str, Any]]:
    """Map a V1 task/bank_task/quiz_question into V2 `(kind, answer_mode, payload, answer_key)`."""
    raw_qtype = str(row.get("question_type") or "input").strip().lower()
    raw_mode = str(row.get("answer_mode") or "").strip().lower()
    options = _normalize_options(row.get("options"))
    subquestions = safe_json(row.get("subquestions"), [])
    if not isinstance(subquestions, list):
        subquestions = []
    raw_answer = row.get("answer") if "answer" in row else row.get("correct_answer")
    accepted = safe_json(row.get("accepted_answers"), [])
    if not isinstance(accepted, list):
        accepted = []
    accepted_clean = [str(x).strip() for x in accepted if str(x).strip()]

    payload: dict[str, Any] = {}
    if options:
        payload["options"] = options
    if subquestions:
        payload["subquestions"] = subquestions
    for extra_key in ("context_text", "context_title", "hint", "explanation"):
        val = row.get(extra_key)
        if val is not None and str(val).strip():
            payload[extra_key] = str(val).strip()

    # Determine canonical ItemKind
    if raw_qtype in ("tf", "true_false"):
        kind = "true_false"
        answer_mode = "choices"
        ans_low = str(raw_answer or "").strip().casefold()
        bool_val = ans_low in _TRUE_VALUES if ans_low in (_TRUE_VALUES | _FALSE_VALUES) else True
        answer_key: dict[str, Any] = {"value": bool_val}
        return kind, answer_mode, payload, answer_key

    if raw_qtype in ("select", "matching"):
        kind = "matching"
        answer_mode = "written" if raw_mode == "written" else "choices"
        pairs = _parse_label_list(raw_answer)
        if not pairs and subquestions:
            pairs = [
                str(sq.get("correct") or "").strip().upper() for sq in subquestions if isinstance(sq, dict)
            ]
        answer_key = {"pairs": pairs}
        if accepted_clean:
            answer_key["accepted"] = accepted_clean
        return kind, answer_mode, payload, answer_key

    if raw_qtype in ("mcq6", "multi", "mcq_multi"):
        kind = "mcq_multi"
        answer_mode = "written" if raw_mode == "written" else "choices"
        labels = sorted(set(_parse_label_list(raw_answer)))
        answer_key = {"labels": labels}
        if accepted_clean:
            answer_key["accepted"] = accepted_clean
        return kind, answer_mode, payload, answer_key

    if raw_qtype in ("context", "context_group"):
        kind = "context_group"
        answer_mode = "written" if raw_mode == "written" else "choices"
        labels = _parse_label_list(raw_answer)
        answer_key = {"label": labels[0] if labels else ""}
        if accepted_clean:
            answer_key["accepted"] = accepted_clean
        return kind, answer_mode, payload, answer_key

    if raw_qtype in ("mcq", "mcq4", "mcq_single", "single"):
        labels = _parse_label_list(raw_answer)
        # Legacy 6-option MCQ or multi-answer MCQ maps to canonical `mcq_multi`
        if len(options) >= 6 or len(labels) > 1:
            kind = "mcq_multi"
            answer_key = {"labels": sorted(set(labels))}
        else:
            kind = "mcq_single"
            answer_key = {"label": labels[0] if labels else ""}
        answer_mode = "written" if raw_mode == "written" else "choices"
        if accepted_clean:
            answer_key["accepted"] = accepted_clean
        return kind, answer_mode, payload, answer_key

    # Default: free-form math_input
    kind = "math_input"
    answer_mode = "written" if not is_quiz or raw_mode != "choices" else "written"
    answer_key = {"value": str(raw_answer or "").strip()}
    if accepted_clean:
        answer_key["accepted"] = accepted_clean
    return kind, answer_mode, payload, answer_key


@dataclass(frozen=True, slots=True)
class SplitBankResult:
    items: list[dict[str, Any]]
    variants: list[dict[str, Any]]
    twin_bank_to_parent: dict[int, int]  # legacy twin bank_task_id -> parent item_id
    twin_bank_to_variant_id: dict[int, int]  # legacy twin bank_task_id -> new item_variants.id


def _twin_ids(tw: dict[str, Any]) -> tuple[int, int] | None:
    """Read `(parent_id, twin_id)` supporting both real V1 `source_bank_task_id` and legacy aliases."""
    raw_twin = (
        tw.get("twin_bank_task_id") if tw.get("twin_bank_task_id") is not None else tw.get("twin_task_id")
    )
    raw_parent = (
        tw.get("source_bank_task_id")
        if tw.get("source_bank_task_id") is not None
        else tw.get("parent_task_id")
    )
    if raw_twin is None or raw_parent is None:
        return None
    return int(raw_parent), int(raw_twin)


def split_bank_tasks_and_twins(
    v1_bank_tasks: list[dict[str, Any]],
    v1_twins: list[dict[str, Any]],
    *,
    user_id_remap: dict[int, int],
) -> SplitBankResult:
    """Separate V1 `bank_tasks` into primary `items` and dedicated `item_variants` (twins)."""
    bank_by_id: dict[int, dict[str, Any]] = {int(r["id"]): r for r in v1_bank_tasks}
    twin_meta_by_twin_id: dict[int, dict[str, Any]] = {}
    twin_parent_by_twin_id: dict[int, int] = {}
    for tw in v1_twins:
        pair = _twin_ids(tw)
        if pair is None:
            continue
        parent_tid, twin_tid = pair
        if twin_tid != parent_tid and parent_tid in bank_by_id and twin_tid in bank_by_id:
            twin_meta_by_twin_id[twin_tid] = tw
            twin_parent_by_twin_id[twin_tid] = parent_tid

    now = datetime.now(UTC)
    items: list[dict[str, Any]] = []
    variants: list[dict[str, Any]] = []
    twin_bank_to_parent: dict[int, int] = {}
    twin_bank_to_variant_id: dict[int, int] = {}

    # 1. Primary items (everything NOT marked as a twin)
    for tid in sorted(bank_by_id):
        if tid in twin_meta_by_twin_id:
            continue
        row = bank_by_id[tid]
        kind, answer_mode, payload, answer_key = normalize_v1_task_content(row)
        diff = str(row.get("difficulty") or "B").strip().upper()
        if diff not in _VALID_DIFFICULTIES:
            diff = "B"
        scale = str(row.get("text_scale") or "md").strip().lower()
        if scale not in _VALID_TEXT_SCALES:
            scale = "md"
        created_by_raw = row.get("created_by")
        created_by = user_id_remap.get(int(created_by_raw)) if created_by_raw is not None else None
        created_at = parse_v1_timestamp(row.get("created_at"), fallback=now) or now
        updated_at = parse_v1_timestamp(row.get("updated_at"), fallback=created_at) or created_at
        deleted_at = parse_v1_timestamp(row.get("deleted_at"))
        version = max(1, int(row.get("current_version") or 1))

        items.append(
            {
                "id": tid,
                "scope": "bank",
                "status": "archived" if deleted_at is not None else "published",
                "kind": kind,
                "answer_mode": answer_mode,
                "difficulty": diff,
                "text": str(row.get("text") or ""),
                "text_scale": scale,
                "payload": payload,
                "answer_key": answer_key,
                "image_key": normalize_media_key(row.get("image_filename"), default_prefix="bank"),
                "solution_image_key": normalize_media_key(
                    row.get("solution_filename") or row.get("solution_image_filename"),
                    default_prefix="solutions",
                ),
                "current_version": version,
                "is_quant_comp": bool(row.get("is_quant_comp") or row.get("is_quantitative")),
                "created_by": created_by,
                "created_at": created_at,
                "updated_at": updated_at,
                "deleted_at": deleted_at,
            }
        )

    # 2. Variants (twins separated cleanly from primary items)
    primary_ids = {int(i["id"]) for i in items}
    next_variant_id = 1
    for twin_tid in sorted(twin_meta_by_twin_id):
        tw = twin_meta_by_twin_id[twin_tid]
        parent_id = twin_parent_by_twin_id[twin_tid]
        # Resolve chained twin -> root primary item if any
        hops = 0
        while parent_id in twin_parent_by_twin_id and hops < 10:
            parent_id = twin_parent_by_twin_id[parent_id]
            hops += 1
        if parent_id not in primary_ids:
            continue

        row = bank_by_id[twin_tid]
        _kind, _mode, payload, answer_key = normalize_v1_task_content(row)
        scale = str(row.get("text_scale") or "md").strip().lower()
        if scale not in _VALID_TEXT_SCALES:
            scale = "md"
        v_status = str(tw.get("status") or "approved").strip().lower()
        if v_status not in ("draft", "approved"):
            v_status = "approved"
        v_origin = str(tw.get("origin") or ("ai" if tw.get("ai_model") else "manual")).strip().lower()
        if v_origin not in ("manual", "ai"):
            v_origin = "manual"
        ai_status_raw = str(tw.get("ai_check_status") or "").strip().lower()
        ai_status = ai_status_raw if ai_status_raw in ("match", "mismatch", "error") else None

        created_by_raw = tw.get("created_by") or row.get("created_by")
        created_by = user_id_remap.get(int(created_by_raw)) if created_by_raw is not None else None
        created_at = parse_v1_timestamp(tw.get("created_at") or row.get("created_at"), fallback=now) or now
        updated_at = parse_v1_timestamp(row.get("updated_at"), fallback=created_at) or created_at
        deleted_at = parse_v1_timestamp(row.get("deleted_at"))

        variant_id = int(tw["id"]) if tw.get("id") is not None else next_variant_id
        next_variant_id = max(next_variant_id, variant_id + 1)
        twin_bank_to_parent[twin_tid] = parent_id
        twin_bank_to_variant_id[twin_tid] = variant_id

        variants.append(
            {
                "id": variant_id,
                "parent_item_id": parent_id,
                "legacy_bank_id": twin_tid,
                "status": v_status,
                "origin": v_origin,
                "sort_order": int(tw.get("sort_order") or 0),
                "text": str(row.get("text") or ""),
                "text_scale": scale,
                "payload": payload,
                "answer_key": answer_key,
                "image_key": normalize_media_key(row.get("image_filename"), default_prefix="bank"),
                "solution_image_key": normalize_media_key(
                    row.get("solution_filename") or row.get("solution_image_filename"),
                    default_prefix="solutions",
                ),
                "ai_model": str(tw.get("ai_model")).strip() if tw.get("ai_model") else None,
                "ai_check_status": ai_status,
                "ai_check_answer": str(tw.get("ai_check_answer"))
                if tw.get("ai_check_answer") is not None
                else None,
                "ai_checked_version": (
                    int(tw["ai_checked_version"]) if tw.get("ai_checked_version") is not None else None
                ),
                "ai_checked_at": parse_v1_timestamp(tw.get("ai_checked_at")),
                "created_by": created_by,
                "created_at": created_at,
                "updated_at": updated_at,
                "deleted_at": deleted_at,
            }
        )

    return SplitBankResult(
        items=items,
        variants=variants,
        twin_bank_to_parent=twin_bank_to_parent,
        twin_bank_to_variant_id=twin_bank_to_variant_id,
    )


# ---------------------------------------------------------------------------
# Trial Test Results -> Unpack JSON Blob into Unified `attempts`
# ---------------------------------------------------------------------------


def _is_answered_v1_value(value: Any) -> bool:
    """Mirror V1 `_has_meaningful_trial_answer`: blanks and all-blank multi-part answers are skips."""
    if value is None:
        return False
    if isinstance(value, list):
        return any(part is not None and str(part).strip() != "" for part in value)
    text = str(value).strip()
    if not text:
        return False
    if text.startswith("["):
        try:
            parsed = json.loads(text)
        except (TypeError, ValueError):
            return True
        if isinstance(parsed, list):
            return any(part is not None and str(part).strip() != "" for part in parsed)
    return True


def _v1_decimal(value: Any, default: Decimal) -> Decimal:
    if value is None or isinstance(value, bool):
        return default
    try:
        return Decimal(str(value))
    except (ArithmeticError, ValueError):
        return default


def _grade_v1_answer_entry(entry: dict[str, Any]) -> tuple[bool, Decimal, Decimal]:
    """Return (is_correct, score, max_score) for one graded V1 answer entry.

    V1 saves `correct` (routes/trial_tests.py); `is_correct` is accepted for older exports.
    Without either flag the entry counts as correct only when it earned the full score.
    """
    max_score = _v1_decimal(entry.get("max_score"), Decimal("1"))
    flag = entry.get("is_correct", entry.get("correct"))
    if flag is None:
        score = _v1_decimal(entry.get("score"), Decimal("0"))
        return (max_score > 0 and score >= max_score), score, max_score
    is_correct = bool(flag)
    score = _v1_decimal(entry.get("score"), Decimal("1") if is_correct else Decimal("0"))
    return is_correct, score, max_score


@dataclass(frozen=True, slots=True)
class V1ExamAnswer:
    """One question of a V1 `trial_test_results.answers` blob, graded the way V1 graded it."""

    slot_id: int | None
    submitted: Any
    answered: bool
    is_correct: bool
    score: Decimal
    max_score: Decimal


def parse_v1_exam_answers(raw: Any) -> list[V1ExamAnswer]:
    """Read every question of a V1 exam result blob, answered or not, in blob order."""
    raw_answers = safe_json(raw, {})
    out: list[V1ExamAnswer] = []

    def _add(slot_id: int | None, submitted: Any, graded: tuple[bool, Decimal, Decimal]) -> None:
        answered = _is_answered_v1_value(submitted)
        is_correct, score, max_score = graded
        out.append(
            V1ExamAnswer(
                slot_id=slot_id,
                submitted=submitted if answered else None,
                answered=answered,
                is_correct=is_correct and answered,
                score=score if answered else Decimal("0"),
                max_score=max_score,
            )
        )

    if isinstance(raw_answers, dict):
        # Format A (what V1 saves): {"<trial_test_task_id>": {"answer": ..., "correct": ...,
        # "score": ..., "max_score": ..., "correct_answer": ..., "task": {...}}}
        # or a bare {"<trial_test_task_id>": "B"} with no grading.
        for key, val in raw_answers.items():
            try:
                slot_id = int(str(key))
            except ValueError:
                continue
            if isinstance(val, dict):
                _add(slot_id, val.get("answer", val.get("user_answer", "")), _grade_v1_answer_entry(val))
            else:
                _add(slot_id, val, (False, Decimal("0"), Decimal("1")))
    elif isinstance(raw_answers, list):
        # Format B: [{"task_id": 12, "answer": "A", "is_correct": true, "score": 2, "max_score": 2}]
        for entry in raw_answers:
            if not isinstance(entry, dict):
                continue
            slot_raw = entry.get("task_id") or entry.get("trial_test_task_id")
            try:
                entry_slot_id: int | None = int(slot_raw) if slot_raw is not None else None
            except (TypeError, ValueError):
                entry_slot_id = None
            _add(
                entry_slot_id,
                entry.get("answer", entry.get("user_answer", "")),
                _grade_v1_answer_entry(entry),
            )
    return out


def unpack_trial_test_result_to_attempts(
    result_row: dict[str, Any],
    *,
    user_id: int,
    exam_attempt_id: int,
    slot_to_item_id: dict[int, int | None],
) -> list[dict[str, Any]]:
    """Unpack V1 `trial_test_results.answers` JSON blob into per-question V2 `attempts` rows.

    Like the V2 exam submit, only questions the student actually answered become attempts:
    a blank slot is a skip, not a mistake, so it never reaches mastery or the review queue.
    """
    completed_at = parse_v1_timestamp(result_row.get("completed_at"), fallback=datetime.now(UTC))
    rows: list[dict[str, Any]] = []
    for ans in parse_v1_exam_answers(result_row.get("answers")):
        if not ans.answered:
            continue
        rows.append(
            {
                "user_id": user_id,
                "item_id": slot_to_item_id.get(ans.slot_id) if ans.slot_id is not None else None,
                "variant_id": None,
                "context_type": "exam",
                "context_id": exam_attempt_id,
                "participant_id": None,
                "submitted_answer": {"value": ans.submitted, "slot_id": ans.slot_id},
                "is_correct": ans.is_correct,
                "score": ans.score,
                "max_score": ans.max_score,
                "duration_ms": None,
                "created_at": completed_at,
            }
        )
    return rows


def format_expected_answer(answer_key: Any) -> Any:
    """Same display value as V2 `exams.service._format_expected_answer` for an item answer key."""
    key = answer_key if isinstance(answer_key, dict) else {}
    for field_name in ("labels", "pairs", "label"):
        if field_name in key:
            return key[field_name]
    return key.get("value")


def build_v2_exam_review_snapshot(
    result_row: dict[str, Any],
    *,
    slot_to_item_id: dict[int, int | None],
    slot_sort_order: dict[int, int],
    items_by_id: dict[int, dict[str, Any]],
    topic_names_by_item: dict[int, list[str]],
) -> dict[str, Any]:
    """Turn a V1 result blob into the V2 `exam_attempts.review_snapshot` ({"items": [...]}).

    Each entry has the fields of V2 `GradedExamSlotView`, so a migrated attempt shows the same
    per-question review as a V2 one. V1 grading (correctness and score) is kept as it was.
    `solution_image_url` is left empty: the API fills it from the item when the result is opened.
    Questions whose slot or item no longer exists are left out.
    """
    entries: list[tuple[int, int, V1ExamAnswer, dict[str, Any]]] = []
    seen_slots: set[int] = set()
    for ans in parse_v1_exam_answers(result_row.get("answers")):
        if ans.slot_id is None or ans.slot_id in seen_slots:
            continue
        item_id = slot_to_item_id.get(ans.slot_id)
        item = items_by_id.get(item_id) if item_id is not None else None
        if item is None:
            continue
        seen_slots.add(ans.slot_id)
        entries.append((slot_sort_order.get(ans.slot_id, 0), ans.slot_id, ans, item))

    items: list[dict[str, Any]] = []
    for position, (_sort, slot_id, ans, item) in enumerate(
        sorted(entries, key=lambda e: (e[0], e[1])), start=1
    ):
        item_id = int(item["id"])
        items.append(
            {
                "slot_id": slot_id,
                "position": position,
                "item_id": item_id,
                "submitted_answer": ans.submitted,
                "expected_answer": format_expected_answer(item.get("answer_key")),
                "is_correct": ans.is_correct,
                "score": float(ans.score),
                "max_score": float(ans.max_score),
                "reason": "v1_graded" if ans.answered else "unanswered",
                "solution_image_url": None,
                "text": str(item.get("text") or ""),
                "topic_names": list(topic_names_by_item.get(item_id, [])),
            }
        )
    return {"items": items}


# ---------------------------------------------------------------------------
# Constructor Collections (`task_ids JSONB` -> Normalized `collection_items`)
# ---------------------------------------------------------------------------


def transform_collection_and_items(
    row: dict[str, Any],
    *,
    user_id_remap: dict[int, int],
    valid_item_ids: set[int],
    twin_bank_to_parent: dict[int, int],
) -> tuple[dict[str, Any] | None, list[dict[str, Any]]]:
    """Convert a V1 `task_collections` row into V2 `collections` + `collection_items`."""
    raw_uid = row.get("user_id")
    if raw_uid is None or int(raw_uid) not in user_id_remap:
        return None, []

    now = datetime.now(UTC)
    title = str(row.get("title") or "Collection").strip()[:120] or "Collection"
    header = str(row.get("header_text") or "").strip()[:120]
    pptx_font = str(row.get("pptx_font") or "JUZ40 FONTS").strip()[:64] or "JUZ40 FONTS"
    created_at = parse_v1_timestamp(row.get("created_at"), fallback=now) or now
    updated_at = parse_v1_timestamp(row.get("updated_at"), fallback=created_at) or created_at

    col_id = int(row["id"])
    col_row = {
        "id": col_id,
        "user_id": user_id_remap[int(raw_uid)],
        "title": title,
        "header_text": header,
        "pptx_font": pptx_font,
        "title_image_key": normalize_media_key(
            row.get("title_image") or row.get("title_image_filename"), default_prefix="collections"
        ),
        "background_image_key": normalize_media_key(
            row.get("background_image") or row.get("background_image_filename"), default_prefix="collections"
        ),
        "created_at": created_at,
        "updated_at": updated_at,
        "deleted_at": parse_v1_timestamp(row.get("deleted_at")),
    }

    raw_task_ids = safe_json(row.get("task_ids"), [])
    if not isinstance(raw_task_ids, list):
        raw_task_ids = []

    seen_items: set[int] = set()
    item_rows: list[dict[str, Any]] = []
    pos = 0
    for raw_tid in raw_task_ids:
        try:
            tid = int(raw_tid)
        except (TypeError, ValueError):
            continue
        resolved = twin_bank_to_parent.get(tid, tid)
        if resolved in valid_item_ids and resolved not in seen_items:
            seen_items.add(resolved)
            item_rows.append({"collection_id": col_id, "item_id": resolved, "position": pos})
            pos += 1

    return col_row, item_rows


# ---------------------------------------------------------------------------
# Quiz Session Normalization (`solo` PIN Enforcement + Active PIN Collision Guard)
# ---------------------------------------------------------------------------


def transform_quiz_sessions(
    v1_sessions: list[dict[str, Any]],
    *,
    user_id_remap: dict[int, int],
    valid_quiz_ids: set[int],
) -> list[dict[str, Any]]:
    """Transform V1 `quiz_sessions` enforcing solo-has-no-PIN and unique active PINs."""
    now = datetime.now(UTC)
    active_pins_seen: set[str] = set()
    out: list[dict[str, Any]] = []

    # Process newest first so any active PIN collision keeps the newest session active
    for row in sorted(v1_sessions, key=lambda r: int(r["id"]), reverse=True):
        quiz_id = int(row["quiz_id"])
        host_raw = int(row["host_id"])
        if quiz_id not in valid_quiz_ids or host_raw not in user_id_remap:
            continue

        settings_val = safe_json(row.get("settings"), {})
        if not isinstance(settings_val, dict):
            settings_val = {}

        mode = str(row.get("mode") or settings_val.get("mode") or "self_paced").strip().lower()
        if mode not in _VALID_QUIZ_MODES:
            mode = "self_paced"
        q_status = str(row.get("status") or "finished").strip().lower()
        if q_status not in _VALID_QUIZ_STATUSES:
            q_status = "finished"

        pin_raw = str(row.get("pin_code") or "").strip() or None
        if mode == "solo":
            pin_code = None
        else:
            pin_code = pin_raw
            if pin_code is not None and q_status in ("lobby", "in_progress"):
                if pin_code in active_pins_seen:
                    q_status = "finished"
                else:
                    active_pins_seen.add(pin_code)

        created_at = parse_v1_timestamp(row.get("created_at"), fallback=now) or now
        out.append(
            {
                "id": int(row["id"]),
                "quiz_id": quiz_id,
                "host_id": user_id_remap[host_raw],
                "mode": mode,
                "pin_code": pin_code,
                "status": q_status,
                "settings": settings_val,
                "started_at": parse_v1_timestamp(row.get("started_at")),
                "finished_at": parse_v1_timestamp(row.get("finished_at")),
                "created_at": created_at,
            }
        )

    out.sort(key=lambda r: int(r["id"]))
    return out


# ---------------------------------------------------------------------------
# Miscellaneous Strict Constraint Clamping Helpers
# ---------------------------------------------------------------------------


def sanitize_reminder_event(row: dict[str, Any], user_id_remap: dict[int, int]) -> dict[str, Any] | None:
    uid = user_id_remap.get(int(row["user_id"])) if row.get("user_id") is not None else None
    if uid is None:
        return None
    d_state = str(row.get("device_state") or "unsupported").strip().lower()
    if d_state not in _VALID_DEVICE_STATES:
        d_state = "unsupported"
    action = str(row.get("action") or "seen").strip().lower()
    if action not in _VALID_REMINDER_ACTIONS:
        action = "seen"
    return {
        "id": int(row["id"]),
        "user_id": uid,
        "device_state": d_state,
        "action": action,
        "created_at": parse_v1_timestamp(row.get("created_at"), fallback=datetime.now(UTC)),
    }


def sanitize_report(
    row: dict[str, Any],
    *,
    surface: str,
    user_id_remap: dict[int, int],
    item_id: int | None,
    context_ref_id: int | None,
) -> dict[str, Any] | None:
    uid = user_id_remap.get(int(row["user_id"])) if row.get("user_id") is not None else None
    if uid is None:
        return None
    r_status = str(row.get("status") or "pending").strip().lower()
    if r_status not in _VALID_REPORT_STATUSES:
        r_status = "pending"
    resolved_by_raw = row.get("resolved_by")
    resolved_by = user_id_remap.get(int(resolved_by_raw)) if resolved_by_raw is not None else None
    return {
        "surface": surface,
        "user_id": uid,
        "item_id": item_id,
        "context_ref_id": context_ref_id,
        "message": str(row.get("message") or "").strip() or "(empty report)",
        "status": r_status,
        "created_at": parse_v1_timestamp(row.get("created_at"), fallback=datetime.now(UTC)),
        "resolved_at": parse_v1_timestamp(row.get("resolved_at")),
        "resolved_by": resolved_by,
    }


def sanitize_announcement(row: dict[str, Any], user_id_remap: dict[int, int]) -> dict[str, Any]:
    now = datetime.now(UTC)
    aid = int(row["id"])
    title = str(row.get("title") or "Announcement").strip()[:80] or "Announcement"
    body = str(row.get("body") or "-").strip()[:300] or "-"
    link_raw = str(row.get("link_path") or "").strip()
    link_path = link_raw[:200] if link_raw.startswith("/") else None
    push_status = str(row.get("push_status") or "none").strip().lower()
    if push_status not in _VALID_PUSH_STATUSES:
        push_status = "none"
    req_id = str(row.get("client_request_id") or f"v1-announcement-{aid}").strip()
    created_by_raw = row.get("created_by")
    ended_by_raw = row.get("ended_by")
    return {
        "id": aid,
        "title": title,
        "body": body,
        "link_path": link_path,
        "client_request_id": req_id,
        "created_by": user_id_remap.get(int(created_by_raw)) if created_by_raw is not None else None,
        "created_at": parse_v1_timestamp(row.get("created_at"), fallback=now) or now,
        "ended_by": user_id_remap.get(int(ended_by_raw)) if ended_by_raw is not None else None,
        "ended_at": parse_v1_timestamp(row.get("ended_at")),
        "push_status": push_status,
        "push_cursor": max(0, int(row.get("push_cursor") or 0)),
        "push_sent": max(0, int(row.get("push_sent") or 0)),
        "push_failed": max(0, int(row.get("push_failed") or 0)),
        "push_removed": max(0, int(row.get("push_removed") or 0)),
        "push_started_at": parse_v1_timestamp(row.get("push_started_at")),
        "push_updated_at": parse_v1_timestamp(row.get("push_updated_at")),
        "push_finished_at": parse_v1_timestamp(row.get("push_finished_at")),
    }


def sanitize_progress_status(raw: Any) -> str:
    s = str(raw or "not_started").strip().lower()
    return s if s in _VALID_PROGRESS_STATUSES else "not_started"

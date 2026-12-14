"""Unified Answer Grader for all 6 QazMath ItemKinds in Binary and UNT/ENT Partial modes."""

from __future__ import annotations

import json
import re
from decimal import Decimal
from typing import Any

from qazmath.db.models.enums import AnswerMode, ItemKind
from qazmath.math_engine.equivalence import are_answers_equivalent
from qazmath.math_engine.form_checker import check_final_form
from qazmath.math_engine.types import GradableItem, GradeResult, GradingMode

_TRUE_TOKENS: frozenset[str] = frozenset(
    {
        "true",
        "t",
        "1",
        "yes",
        "a",
        "да",
        "верно",
        "правда",
        "истина",
        "иә",
        "ия",
        "дұрыс",
        "шын",
        "ақиқат",
    }
)
_FALSE_TOKENS: frozenset[str] = frozenset(
    {
        "false",
        "f",
        "0",
        "no",
        "b",
        "нет",
        "неверно",
        "ложь",
        "жоқ",
        "бұрыс",
        "жалған",
        "қате",
    }
)

_LABEL_RE = re.compile(r"^[A-Za-z]$")


def normalize_bool_answer(raw: Any) -> bool | None:
    """Normalize bilingual/legacy true-false values (`true`/`false`, `A`/`B`, `иә`/`жоқ`, `да`/`нет`)."""
    if isinstance(raw, bool):
        return raw
    if isinstance(raw, (int, float)) and raw in (0, 1):
        return bool(raw)
    if raw is None:
        return None
    s = str(raw).strip().casefold()
    if s in _TRUE_TOKENS:
        return True
    if s in _FALSE_TOKENS:
        return False
    return None


def _coerce_to_list(raw: Any, *, split_commas: bool = True) -> list[str]:
    """Coerce a submitted string, JSON list string, or sequence into a list of stripped strings."""
    if raw is None:
        return []
    if isinstance(raw, list):
        return [str(x).strip() for x in raw]
    if isinstance(raw, tuple):
        return [str(x).strip() for x in raw]
    if isinstance(raw, str):
        s = raw.strip()
        if not s:
            return []
        if s.startswith("[") and s.endswith("]"):
            try:
                parsed = json.loads(s)
                if isinstance(parsed, list):
                    return [str(x).strip() for x in parsed]
            except (ValueError, TypeError):
                pass
        if split_commas and "," in s:
            parts = [p.strip() for p in s.split(",")]
            if all(_LABEL_RE.match(p) for p in parts if p):
                return [p for p in parts if p]
        return [s]
    return [str(raw).strip()]


def _extract_options_map(payload: dict[str, Any]) -> dict[str, str]:
    """Build uppercase label -> option text mapping from item payload."""
    options = payload.get("options")
    if isinstance(options, str):
        try:
            options = json.loads(options)
        except (ValueError, TypeError):
            options = []
    if not isinstance(options, list):
        return {}
    result: dict[str, str] = {}
    for opt in options:
        if isinstance(opt, dict):
            label = str(opt.get("label", "")).strip().upper()
            text = str(opt.get("text", "")).strip()
            if label:
                result[label] = text
    return result


def _extract_expected_labels(answer_key: dict[str, Any]) -> list[str]:
    if "labels" in answer_key and isinstance(answer_key["labels"], list):
        return [str(x).strip().upper() for x in answer_key["labels"] if str(x).strip()]
    if "pairs" in answer_key and isinstance(answer_key["pairs"], list):
        return [str(x).strip().upper() for x in answer_key["pairs"]]
    if "label" in answer_key and answer_key["label"] is not None:
        return [str(answer_key["label"]).strip().upper()]
    if "value" in answer_key and answer_key["value"] is not None:
        return [x.upper() for x in _coerce_to_list(answer_key["value"]) if x]
    return []


def _extract_accepted_answers(item: GradableItem) -> list[str]:
    raw = item.answer_key.get("accepted")
    if raw is None:
        raw = item.payload.get("accepted_answers")
    if isinstance(raw, list):
        return [str(x).strip() for x in raw if str(x).strip()]
    return []


def _math_value_matches(
    expected_text: str,
    submitted_text: str,
    *,
    accepted_extras: list[str] | None = None,
    enforce_final_form: bool = True,
) -> tuple[bool, str]:
    """Verify a written mathematical answer against an expected expression and optional extras."""
    sub = submitted_text.strip()
    exp = expected_text.strip()
    if not sub or not exp:
        return False, "empty_answer"

    # Explicit author-whitelisted forms bypass the final-form check (e.g. accepted=["2/4"])
    for extra in accepted_extras or ():
        if sub == extra or sub.replace(" ", "") == extra.replace(" ", ""):
            return True, "accepted_extra_exact"
        eq_extra = are_answers_equivalent(extra, sub)
        if eq_extra.equivalent:
            form_extra = check_final_form(extra, sub) if enforce_final_form else None
            if form_extra is None or form_extra.valid or sub == extra:
                return True, f"accepted_extra:{eq_extra.reason}"

    eq = are_answers_equivalent(exp, sub)
    if not eq.equivalent:
        return False, eq.reason

    if enforce_final_form:
        form = check_final_form(exp, sub)
        if not form.valid:
            return False, f"final_form_rejected:{form.reason}"

    return True, f"equivalent:{eq.tier}:{eq.reason}"


def _max_bipartite_matching(adj: list[list[int]], right_count: int) -> int:
    """Compute maximum bipartite matching size (Kuhn's algorithm; tiny graphs <= 12 nodes)."""
    match_right: list[int] = [-1] * right_count

    def _dfs(u: int, visited: list[bool]) -> bool:
        for v in adj[u]:
            if visited[v]:
                continue
            visited[v] = True
            if match_right[v] == -1 or _dfs(match_right[v], visited):
                match_right[v] = u
                return True
        return False

    matched = 0
    for u in range(len(adj)):
        visited = [False] * right_count
        if _dfs(u, visited):
            matched += 1
    return matched


def _score_ent_multi(hits: int, wrong: int, expected_count: int) -> int:
    """Official Kazakhstan UNT/ENT 0/1/2 scoring rule for multi-select (mcq6) items."""
    if expected_count <= 0:
        return 0
    missed = expected_count - hits
    if hits == expected_count and wrong == 0:
        return 2
    if hits >= 1 and missed <= 1 and wrong <= 1:
        return 1
    return 0


def get_item_max_score(item: GradableItem, mode: GradingMode = GradingMode.ENT_PARTIAL) -> Decimal:
    """Return max achievable score for an item under the requested grading mode."""
    if mode == GradingMode.BINARY:
        return Decimal("1")
    if item.kind == ItemKind.MCQ_MULTI:
        return Decimal("2")
    if item.kind == ItemKind.MATCHING:
        expected = _extract_expected_labels(item.answer_key)
        return Decimal(str(max(len(expected), 1)))
    return Decimal("1")


def _finalize(
    *,
    raw_score: int,
    raw_max: int,
    mode: GradingMode,
    reason: str,
    normalized_submitted: Any,
) -> GradeResult:
    full_correct = raw_max > 0 and raw_score == raw_max
    if mode == GradingMode.BINARY:
        return GradeResult(
            is_correct=full_correct,
            score=Decimal("1") if full_correct else Decimal("0"),
            max_score=Decimal("1"),
            reason=reason,
            normalized_submitted=normalized_submitted,
        )
    return GradeResult(
        is_correct=full_correct,
        score=Decimal(str(raw_score)),
        max_score=Decimal(str(raw_max)),
        reason=reason,
        normalized_submitted=normalized_submitted,
    )


def grade_answer(
    item: GradableItem,
    submitted: Any,
    *,
    mode: GradingMode = GradingMode.BINARY,
    enforce_final_form: bool = True,
) -> GradeResult:
    """Grade any QazMath item deterministically using Math Engine 2.0."""
    accepted_extras = _extract_accepted_answers(item)

    # 1. TRUE / FALSE
    if item.kind == ItemKind.TRUE_FALSE:
        expected_bool = normalize_bool_answer(item.answer_key.get("value"))
        sub_bool = normalize_bool_answer(submitted)
        ok = expected_bool is not None and sub_bool is not None and expected_bool == sub_bool
        return _finalize(
            raw_score=1 if ok else 0,
            raw_max=1,
            mode=mode,
            reason="tf_match" if ok else "tf_mismatch",
            normalized_submitted=sub_bool,
        )

    # 2. MATH INPUT (free-form written expression / equation / inequality / interval / set / system)
    if item.kind == ItemKind.MATH_INPUT:
        expected_val = str(item.answer_key.get("value", "")).strip()
        sub_str = "" if submitted is None else str(submitted).strip()
        ok, reason = _math_value_matches(
            expected_val,
            sub_str,
            accepted_extras=accepted_extras,
            enforce_final_form=enforce_final_form,
        )
        return _finalize(
            raw_score=1 if ok else 0,
            raw_max=1,
            mode=mode,
            reason=reason,
            normalized_submitted=sub_str,
        )

    options_map = _extract_options_map(item.payload)

    # 3. MCQ SINGLE & CONTEXT GROUP (4-option single choice, or written mode against chosen option text)
    if item.kind in (ItemKind.MCQ_SINGLE, ItemKind.CONTEXT_GROUP):
        expected_labels = _extract_expected_labels(item.answer_key)
        expected_label = expected_labels[0] if expected_labels else ""

        if item.answer_mode == AnswerMode.WRITTEN:
            expected_text = options_map.get(expected_label, expected_label)
            sub_str = "" if submitted is None else str(submitted).strip()
            ok, reason = _math_value_matches(
                expected_text,
                sub_str,
                accepted_extras=accepted_extras,
                enforce_final_form=enforce_final_form,
            )
            return _finalize(
                raw_score=1 if ok else 0,
                raw_max=1,
                mode=mode,
                reason=reason,
                normalized_submitted=sub_str,
            )

        sub_list = [x.upper() for x in _coerce_to_list(submitted) if x]
        ok = len(sub_list) == 1 and bool(expected_label) and sub_list[0] == expected_label
        return _finalize(
            raw_score=1 if ok else 0,
            raw_max=1,
            mode=mode,
            reason="mcq_single_match" if ok else "mcq_single_mismatch",
            normalized_submitted=sub_list[0] if len(sub_list) == 1 else sub_list,
        )

    # 4. MCQ MULTI (6-option multi-select; UNT 0/1/2 partial scoring; choices or written mode)
    if item.kind == ItemKind.MCQ_MULTI:
        expected_labels = sorted(set(_extract_expected_labels(item.answer_key)))
        if not expected_labels:
            return _finalize(
                raw_score=0,
                raw_max=2,
                mode=mode,
                reason="missing_expected_labels",
                normalized_submitted=[],
            )

        if item.answer_mode == AnswerMode.WRITTEN:
            sub_values = [x for x in _coerce_to_list(submitted, split_commas=False) if x]
            expected_texts = [options_map.get(lbl, lbl) for lbl in expected_labels]
            adj: list[list[int]] = []
            for sub_val in sub_values:
                matches: list[int] = []
                for j, exp_txt in enumerate(expected_texts):
                    ok, _ = _math_value_matches(
                        exp_txt,
                        sub_val,
                        accepted_extras=accepted_extras,
                        enforce_final_form=enforce_final_form,
                    )
                    if ok:
                        matches.append(j)
                adj.append(matches)
            hits = _max_bipartite_matching(adj, len(expected_texts))
            wrong = len(sub_values) - hits
            score = _score_ent_multi(hits, wrong, len(expected_texts))
            return _finalize(
                raw_score=score,
                raw_max=2,
                mode=mode,
                reason=f"mcq_multi_written:hits={hits},wrong={wrong},expected={len(expected_texts)}",
                normalized_submitted=sub_values,
            )

        sub_labels = sorted({x.upper() for x in _coerce_to_list(submitted) if x})
        exp_set = set(expected_labels)
        sub_set = set(sub_labels)
        hits = len(sub_set & exp_set)
        wrong = len(sub_set - exp_set)
        score = _score_ent_multi(hits, wrong, len(exp_set))
        return _finalize(
            raw_score=score,
            raw_max=2,
            mode=mode,
            reason=f"mcq_multi_choices:hits={hits},wrong={wrong},expected={len(exp_set)}",
            normalized_submitted=sub_labels,
        )

    # 5. MATCHING (ordered pairs; UNT 0/1/2 partial scoring; choices or written mode)
    if item.kind == ItemKind.MATCHING:
        expected_pairs = _extract_expected_labels(item.answer_key)
        max_pts = max(len(expected_pairs), 1)
        if not expected_pairs:
            return _finalize(
                raw_score=0,
                raw_max=max_pts,
                mode=mode,
                reason="missing_expected_pairs",
                normalized_submitted=[],
            )

        if item.answer_mode == AnswerMode.WRITTEN:
            sub_vals = _coerce_to_list(submitted, split_commas=False)
            hits = 0
            for idx, exp_label in enumerate(expected_pairs):
                if idx >= len(sub_vals):
                    continue
                sub_val = sub_vals[idx].strip()
                if not sub_val:
                    continue
                exp_text = options_map.get(exp_label, exp_label)
                ok, _ = _math_value_matches(
                    exp_text,
                    sub_val,
                    accepted_extras=accepted_extras,
                    enforce_final_form=enforce_final_form,
                )
                if ok:
                    hits += 1
            return _finalize(
                raw_score=hits,
                raw_max=max_pts,
                mode=mode,
                reason=f"matching_written:hits={hits}/{max_pts}",
                normalized_submitted=sub_vals,
            )

        sub_pairs = [x.upper() for x in _coerce_to_list(submitted)]
        hits = 0
        for idx, exp_label in enumerate(expected_pairs):
            if idx < len(sub_pairs) and sub_pairs[idx] == exp_label and bool(exp_label):
                hits += 1
        return _finalize(
            raw_score=hits,
            raw_max=max_pts,
            mode=mode,
            reason=f"matching_choices:hits={hits}/{max_pts}",
            normalized_submitted=sub_pairs,
        )

    return _finalize(
        raw_score=0,
        raw_max=1,
        mode=mode,
        reason=f"unsupported_kind:{item.kind}",
        normalized_submitted=submitted,
    )

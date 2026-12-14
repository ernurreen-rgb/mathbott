"""Standalone Math Engine 2.0 integration for V1 `bot/` with lazy SymPy loading.

Keeping `sympy` lazily imported inside `are_written_answers_equivalent` guarantees
0 ms cold-start impact on Vercel Serverless Functions while unlocking full school-math
CAS grading (radicals, trig, logs, chained inequalities, intervals, sets, systems)
and word/unit false-positive protection.
"""
from __future__ import annotations

from utils.math_engine.lexer import tokenize
from utils.math_engine.parser import parse_answer
from utils.math_engine.types import MAX_EXPRESSION_LENGTH, MathParseError, TokenKind


def has_word_or_unit_conflict(submitted: str, expected: str) -> bool:
    """Return True if V1 polynomial canonicalization could falsely equate anagrams or distinct units.

    Examples caught: `ten` vs `net`, `cat` vs `act`, `5mm` vs `5m^2`, `5mm` vs `5cm`, `10cm` vs `10mc`.
    Legitimate algebra like `2ab` vs `2ba` or `5mm` vs `5mm` returns False.
    """
    sub = (submitted or "").strip()
    exp = (expected or "").strip()
    if not sub or not exp or sub.casefold() == exp.casefold():
        return False
    if len(sub) > MAX_EXPRESSION_LENGTH or len(exp) > MAX_EXPRESSION_LENGTH:
        return False
    try:
        t_sub = tokenize(sub)
        t_exp = tokenize(exp)
    except MathParseError:
        return False

    def _attached_units(tokens) -> set[str]:
        found: set[str] = set()
        for idx, tok in enumerate(tokens):
            if tok.kind == TokenKind.UNIT and idx > 0 and tokens[idx - 1].kind in (TokenKind.INT, TokenKind.DECIMAL):
                found.add(tok.value)
        return found

    units_sub = _attached_units(t_sub)
    units_exp = _attached_units(t_exp)
    if units_sub != units_exp:
        return True

    # Multi-letter non-unit, non-function words (e.g. `ten` vs `net`, `east` vs `seat`)
    words_sub = {t.value.casefold() for t in t_sub if t.kind == TokenKind.IDENT and len(t.value) >= 2}
    words_exp = {t.value.casefold() for t in t_exp if t.kind == TokenKind.IDENT and len(t.value) >= 2}
    if (words_sub or words_exp) and words_sub != words_exp:
        return True

    return False


def are_written_answers_equivalent(
    submitted: str,
    expected: str,
    *,
    enforce_final_form: bool = True,
) -> bool:
    """Grade two written math strings using Math Engine 2.0 (lazy SymPy CAS + final-form check)."""
    sub = (submitted or "").strip()
    exp = (expected or "").strip()
    if not sub or not exp:
        return False
    if len(sub) > MAX_EXPRESSION_LENGTH or len(exp) > MAX_EXPRESSION_LENGTH:
        return False
    if has_word_or_unit_conflict(sub, exp):
        return False

    # Pure-stdlib parse check first: plain words or syntax errors never pay SymPy import cost.
    try:
        parse_answer(sub)
        parse_answer(exp)
    except MathParseError:
        return False

    # Lazy import keeps Vercel cold starts at 0 ms overhead for all non-CAS requests.
    from utils.math_engine.equivalence import are_answers_equivalent
    from utils.math_engine.form_checker import check_final_form

    try:
        eq = are_answers_equivalent(sub, exp)
    except MathParseError:
        return False
    if not eq.equivalent:
        return False

    if enforce_final_form:
        try:
            form = check_final_form(exp, sub)
        except MathParseError:
            return False
        if not form.valid:
            return False
    return True


__all__ = ["are_written_answers_equivalent", "has_word_or_unit_conflict"]

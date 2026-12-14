"""Property-based tests (Hypothesis) verifying algebraic invariants & parser robustness."""

from __future__ import annotations

import math

from hypothesis import given, settings
from hypothesis import strategies as st

from qazmath.db.models.enums import AnswerMode, ItemKind
from qazmath.math_engine import GradableItem, are_answers_equivalent, grade_answer


@settings(max_examples=50, deadline=None)
@given(
    a=st.integers(min_value=-500, max_value=500),
    b=st.integers(min_value=-500, max_value=500),
)
def test_linear_polynomial_commutativity(a: int, b: int) -> None:
    if a == 0 or b == 0:
        return
    lhs = f"{a}x + {b}" if b > 0 else f"{a}x - {-b}"
    rhs = f"{b} + {a}x" if a > 0 else f"{b} - {-a}x"
    assert are_answers_equivalent(lhs, rhs).equivalent


@settings(max_examples=50, deadline=None)
@given(
    whole=st.integers(min_value=1, max_value=50),
    den=st.integers(min_value=2, max_value=25),
    num=st.integers(min_value=1, max_value=24),
)
def test_proper_reduced_mixed_fraction_matches_improper_fraction(whole: int, num: int, den: int) -> None:
    if num >= den or math.gcd(num, den) != 1:
        return
    improper_num = whole * den + num
    mixed_latex = rf"{whole}\frac{{{num}}}{{{den}}}"
    improper = f"{improper_num}/{den}"
    assert are_answers_equivalent(improper, mixed_latex).equivalent

    item = GradableItem(
        kind=ItemKind.MATH_INPUT,
        answer_mode=AnswerMode.WRITTEN,
        answer_key={"value": improper},
    )
    assert grade_answer(item, mixed_latex).is_correct
    # Negative counterpart
    neg_item = GradableItem(
        kind=ItemKind.MATH_INPUT,
        answer_mode=AnswerMode.WRITTEN,
        answer_key={"value": f"-{improper}"},
    )
    assert grade_answer(neg_item, f"-{mixed_latex}").is_correct


@settings(max_examples=50, deadline=None)
@given(
    low=st.integers(min_value=-100, max_value=50),
    span=st.integers(min_value=1, max_value=100),
)
def test_chained_inequality_matches_open_interval(low: int, span: int) -> None:
    high = low + span
    assert are_answers_equivalent(f"({low}; {high})", f"{low} < x < {high}").equivalent
    assert are_answers_equivalent(f"({low}; {high})", f"{high} > x > {low}").equivalent


@settings(max_examples=80, deadline=None)
@given(raw=st.text(min_size=0, max_size=120))
def test_fuzz_arbitrary_unicode_never_crashes(raw: str) -> None:
    res = are_answers_equivalent("42", raw)
    assert isinstance(res.equivalent, bool)

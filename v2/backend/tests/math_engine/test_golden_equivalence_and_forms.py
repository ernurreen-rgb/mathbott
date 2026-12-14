"""Golden test suite for QazMath Math Engine 2.0 (parser, SymPy CAS, final-form, UNT grader)."""

from __future__ import annotations

import time
from decimal import Decimal

import pytest

from qazmath.db.models.enums import AnswerMode, ItemKind
from qazmath.math_engine import (
    GradableItem,
    GradingMode,
    MathParseError,
    are_answers_equivalent,
    check_final_form,
    get_item_max_score,
    grade_answer,
    normalize_bool_answer,
    parse_answer,
)


def _math_item(value: str, accepted: list[str] | None = None) -> GradableItem:
    key: dict[str, object] = {"value": value}
    if accepted:
        key["accepted"] = accepted
    return GradableItem(kind=ItemKind.MATH_INPUT, answer_mode=AnswerMode.WRITTEN, answer_key=key)


class TestMixedFractions:
    @pytest.mark.parametrize(
        ("expected", "submitted"),
        [
            ("2.5", r"2\frac{1}{2}"),
            ("5/2", r"2\frac{1}{2}"),
            ("-2.5", r"-2\frac{1}{2}"),
            ("-5/2", r"-2\frac{1}{2}"),
            ("1", r"2\cdot\frac{1}{2}"),
            (r"\frac{2}{3}x", r"2\frac{x}{3}"),
            (r"\frac{1}{2}x^2", r"x^2\frac{1}{2}"),
            ("11/4", r"2\frac{3}{4}"),
        ],
    )
    def test_mixed_fraction_equivalence(self, expected: str, submitted: str) -> None:
        res = are_answers_equivalent(expected, submitted)
        assert res.equivalent, f"Expected {submitted!r} == {expected!r}, got {res}"

    def test_mixed_fraction_is_not_multiplication(self) -> None:
        assert not are_answers_equivalent("1", r"2\frac{1}{2}").equivalent
        assert not are_answers_equivalent("-1", r"-2\frac{1}{2}").equivalent
        # Explicit \cdot IS multiplication
        assert are_answers_equivalent("1", r"2\cdot\frac{1}{2}").equivalent

    def test_mixed_fraction_final_form_rules(self) -> None:
        # Proper reduced mixed fractions are accepted in final form
        assert grade_answer(_math_item("2.5"), r"2\frac{1}{2}").is_correct
        assert grade_answer(_math_item("-5/2"), r"-2\frac{1}{2}").is_correct
        # Improper, unreduced, or zero-whole mixed fractions are rejected in final form
        assert not grade_answer(_math_item("2.5"), r"2\frac{2}{4}").is_correct
        assert not grade_answer(_math_item("2.5"), r"1\frac{3}{2}").is_correct
        assert not grade_answer(_math_item("0.5"), r"0\frac{1}{2}").is_correct


class TestWordAndUnitProtection:
    @pytest.mark.parametrize(
        ("a", "b"),
        [
            ("ten", "net"),
            ("cat", "act"),
            ("east", "seat"),
            ("5mm", "5m^2"),
            ("10cm", "10mc"),
            ("5mm", "5cm"),
        ],
    )
    def test_no_anagram_or_unit_false_positives(self, a: str, b: str) -> None:
        assert not are_answers_equivalent(a, b).equivalent, f"False positive: {a!r} == {b!r}"

    @pytest.mark.parametrize(
        ("a", "b"),
        [
            ("xy", "yx"),
            ("2ab", "2ba"),
            ("xyz", "zyx"),
            ("x*y*z", "zyx"),
            ("(2x^2 - 2xy)/(xy - x^2)", "-2"),
            ("5mm", "5mm"),
            ("10cm", "10cm"),
        ],
    )
    def test_real_algebra_and_identical_units_pass(self, a: str, b: str) -> None:
        assert are_answers_equivalent(a, b).equivalent, f"Expected {a!r} == {b!r}"


class TestSchoolMathCoverage:
    @pytest.mark.parametrize(
        ("expected", "submitted"),
        [
            # Trigonometry (CIS + standard LaTeX)
            ("1", r"\sin^2 x + \cos^2 x"),
            (r"\tg x", r"\frac{\sin x}{\cos x}"),
            (r"\ctg x", r"\frac{\cos x}{\sin x}"),
            (r"\frac{\pi}{4}", r"\arctg 1"),
            (r"\frac{\pi}{6}", r"\arcsin(0.5)"),
            # Logarithms & exponentials
            ("3", r"\log_2 8"),
            ("2", r"\lg 100"),
            ("3", r"\ln(e^3)"),
            ("e^2", r"\exp(2)"),
            (r"\log_2(x) + \log_2(y)", r"\log_2(xy)"),
            # Radicals, fractional exponents & binomial rationalization
            (r"\sqrt{2} - 1", r"\frac{1}{\sqrt{2} + 1}"),
            ("-2", r"\sqrt[3]{-8}"),
            (r"\sqrt{x}", r"x^{1/2}"),
            (r"2^x \cdot 2^y", r"2^{x+y}"),
            # Multivariate rational cancellation
            ("x + y", r"\frac{x^2 - y^2}{x - y}"),
            # Absolute value & percentages
            ("5", "|-5|"),
            ("|x - y|", "|y - x|"),
            (r"25\%", "0,25"),
            ("0.25", "25%"),
            # Equations
            ("x = 3", "3 = x"),
            ("2x - y = 1", "y = 2x - 1"),
            # Inequalities & cross-notation intervals
            (r"x \ge 3", r"3 \le x"),
            (r"x \ge 3", r"[3; +\infty)"),
            ("1 < x < 5", "(1; 5)"),
            ("1 < x < 5", "5 > x > 1"),
            ("(1; 5)", r"x \in (1; 5)"),
            (r"(-\infty; 2] \cup [5; +\infty)", r"[5; +\infty) \cup (-\infty; 2]"),
            # Systems of linear equations
            (r"\begin{cases} x + y = 3 \\ x - y = 1 \end{cases}", "x = 2; y = 1"),
            ("x = 2; y = 1", "y = 1; x = 2"),
            # Solution sets & plus-minus
            (r"\pm 3", "-3; 3"),
            (r"\pm 3", "3; -3"),
            (r"\{-3; 3\}", r"\pm 3"),
            # Empty set & all reals
            (r"\varnothing", "нет решений"),
            (r"\varnothing", "шешімі жоқ"),
            (r"(-\infty; +\infty)", r"\mathbb{R}"),
            (r"(-\infty; +\infty)", "R"),
        ],
    )
    def test_school_math_equivalences(self, expected: str, submitted: str) -> None:
        res = are_answers_equivalent(expected, submitted)
        assert res.equivalent, f"Expected {expected!r} == {submitted!r}, got {res}"

    @pytest.mark.parametrize(
        ("a", "b"),
        [
            ("(1; 5)", "[1; 5)"),
            ("(1; 5)", "(1; 5]"),
            ("x > 3", "x >= 3"),
            ("1 < x < 5", "1 <= x < 5"),
            (r"\sin x", r"\cos x"),
            (r"\log_2 8", "4"),
            ("x = 3", "x = -3"),
        ],
    )
    def test_non_equivalent_expressions_rejected(self, a: str, b: str) -> None:
        assert not are_answers_equivalent(a, b).equivalent, f"Should differ: {a!r} vs {b!r}"


class TestFinalFormStrictness:
    @pytest.mark.parametrize(
        ("key", "answer"),
        [
            ("110", "88+22"),
            ("110", "100+10"),
            ("110", r"\frac{220}{2}"),
            ("12", r"3\cdot4"),
            ("1024", "2^{10}"),
            ("4", r"\sqrt{16}"),
            ("8", r"\sqrt[3]{512}"),
            ("5", "10/2"),
            ("5", "5/1"),
            ("5", "2+3"),
            ("5", "5^1"),
            ("5", r"5\cdot1"),
            ("-5", "-10/2"),
            ("-5", r"\frac{-10}{2}"),
            ("1000", "10^3"),
            ("1/2", "2/4"),
            (r"\frac{2}{3}", r"\frac{4}{6}"),
            ("5x", "3x+2x"),
            ("x^2+2x+1", "(x+1)^2"),
            ("(x+1)^2", "x^2+2x+1"),
            ("2(x+1)", "2x+2"),
            (r"x\ge3", r"2x\ge6"),
            ("x=3", "2x=6"),
            (r"(-\infty;5]", r"(-\infty;2+3]"),
        ],
    )
    def test_uncomputed_or_wrong_form_rejected(self, key: str, answer: str) -> None:
        result = grade_answer(_math_item(key), answer)
        assert not result.is_correct, f"{answer!r} must be rejected for {key!r}, got {result}"

    @pytest.mark.parametrize(
        ("key", "answer"),
        [
            ("110", "110"),
            ("110", "110,0"),
            ("1/2", "0,5"),
            (r"\frac{3}{4}", "3/4"),
            ("-2,5", "-2.5"),
            ("-2,5", "-5/2"),
            ("3", "+3"),
            ("2^{10}", "1024"),
            ("2^{10}", "2^{10}"),
            ("5", "(5)"),
            ("5", "{5}"),
            ("5", r"\left(5\right)"),
            ("5", r"\text{5}"),
            ("5", "5{,}0"),
            ("-5", "−5"),
            ("-5", "-(5)"),
            ("-5", "-5,0"),
            ("1000", "1 000"),
            ("1000", "1\u00a0000"),
            ("1000", r"1\,000"),
            ("2x+1", "1+2x"),
            ("-x+3", "3-x"),
            ("(x+1)^2", "(1+x)^2"),
            ("x/2", r"\frac{1}{2}x"),
            ("x/2", "0,5x"),
            (r"\frac{x}{y}", "x/y"),
            (r"2\sqrt{3}", r"2\sqrt{3}"),
            (r"x\ge3", r"x\geq3"),
            (r"x\ge3", r"3\le x"),
            ("x=3", "3=x"),
            (r"(-\infty;5]", r"(-\infty; 5]"),
            (r"(-\infty;2]\cup[5;+\infty)", r"[5;+\infty)\cup(-\infty;2]"),
            (r"25\%", "0,25"),
        ],
    )
    def test_valid_final_forms_accepted(self, key: str, answer: str) -> None:
        result = grade_answer(_math_item(key), answer)
        assert result.is_correct, f"{answer!r} must be accepted for {key!r}, got {result}"

    def test_explicit_accepted_answers_override_final_form(self) -> None:
        item = _math_item("1/2", accepted=["2/4"])
        assert grade_answer(item, "2/4").is_correct


class TestUnifiedGraderAndEntScoring:
    @staticmethod
    def _mcq6(labels: list[str], *, mode: AnswerMode = AnswerMode.CHOICES) -> GradableItem:
        return GradableItem(
            kind=ItemKind.MCQ_MULTI,
            answer_mode=mode,
            payload={"options": [{"label": lbl, "text": lbl} for lbl in ["A", "B", "C", "D", "E", "F"]]},
            answer_key={"labels": labels},
        )

    def test_true_false_bilingual_and_legacy_labels(self) -> None:
        assert normalize_bool_answer("A") is True
        assert normalize_bool_answer("B") is False
        assert normalize_bool_answer("иә") is True
        assert normalize_bool_answer("жоқ") is False
        assert normalize_bool_answer("да") is True
        assert normalize_bool_answer("нет") is False

        tf = GradableItem(kind=ItemKind.TRUE_FALSE, answer_key={"value": True})
        assert grade_answer(tf, "A").is_correct
        assert grade_answer(tf, "true").is_correct
        assert grade_answer(tf, "иә").is_correct
        assert not grade_answer(tf, "B").is_correct
        assert not grade_answer(tf, "false").is_correct

    def test_mcq6_ent_partial_scoring_one_two_three_keys(self) -> None:
        # 1 correct label
        one = self._mcq6(["C"])
        assert get_item_max_score(one, GradingMode.ENT_PARTIAL) == Decimal("2")
        assert grade_answer(one, "C", mode=GradingMode.ENT_PARTIAL).score == Decimal("2")
        assert grade_answer(one, ["C", "E"], mode=GradingMode.ENT_PARTIAL).score == Decimal("1")
        assert grade_answer(one, ["C", "E", "F"], mode=GradingMode.ENT_PARTIAL).score == Decimal("0")
        assert grade_answer(one, "E", mode=GradingMode.ENT_PARTIAL).score == Decimal("0")
        # Binary mode stays strict
        assert not grade_answer(one, ["C", "E"], mode=GradingMode.BINARY).is_correct

        # 2 correct labels
        two = self._mcq6(["C", "D"])
        assert grade_answer(two, ["D", "C"], mode=GradingMode.ENT_PARTIAL).score == Decimal("2")
        assert grade_answer(two, "C", mode=GradingMode.ENT_PARTIAL).score == Decimal("1")
        assert grade_answer(two, ["C", "E"], mode=GradingMode.ENT_PARTIAL).score == Decimal("1")
        assert grade_answer(two, ["C", "D", "E"], mode=GradingMode.ENT_PARTIAL).score == Decimal("1")
        assert grade_answer(two, ["C", "E", "F"], mode=GradingMode.ENT_PARTIAL).score == Decimal("0")

        # 3 correct labels
        three = self._mcq6(["A", "C", "D"])
        assert grade_answer(three, ["A", "C", "D"], mode=GradingMode.ENT_PARTIAL).score == Decimal("2")
        assert grade_answer(three, ["A", "C"], mode=GradingMode.ENT_PARTIAL).score == Decimal("1")
        assert grade_answer(three, ["A", "C", "E"], mode=GradingMode.ENT_PARTIAL).score == Decimal("1")
        assert grade_answer(three, "A", mode=GradingMode.ENT_PARTIAL).score == Decimal("0")
        assert grade_answer(three, ["A", "E"], mode=GradingMode.ENT_PARTIAL).score == Decimal("0")

    def test_mcq6_written_bipartite_matching(self) -> None:
        item = GradableItem(
            kind=ItemKind.MCQ_MULTI,
            answer_mode=AnswerMode.WRITTEN,
            payload={
                "options": [
                    {"label": "A", "text": "1"},
                    {"label": "B", "text": "0"},
                    {"label": "C", "text": r"-\frac{1}{2}"},
                    {"label": "D", "text": "2"},
                    {"label": "E", "text": "-0,5"},
                    {"label": "F", "text": "3"},
                ]
            },
            answer_key={"labels": ["A", "C"]},
        )
        assert grade_answer(item, ["1", "-0.5"], mode=GradingMode.ENT_PARTIAL).score == Decimal("2")
        assert grade_answer(item, ["1"], mode=GradingMode.ENT_PARTIAL).score == Decimal("1")
        # Duplicate equivalent answers cannot double-count the same correct option
        assert grade_answer(item, ["1", "1"], mode=GradingMode.ENT_PARTIAL).score == Decimal("1")
        assert grade_answer(item, ["-0.5", "-1/2"], mode=GradingMode.ENT_PARTIAL).score == Decimal("1")
        assert not grade_answer(item, ["-0.5", "-1/2"], mode=GradingMode.BINARY).is_correct

        # When BOTH C and E are in the key (same numeric value), bipartite matching awards 2/2
        equiv_item = GradableItem(
            kind=ItemKind.MCQ_MULTI,
            answer_mode=AnswerMode.WRITTEN,
            payload=item.payload,
            answer_key={"labels": ["C", "E"]},
        )
        assert grade_answer(equiv_item, [r"-\frac{1}{2}", "-0,5"], mode=GradingMode.BINARY).is_correct
        assert not grade_answer(equiv_item, ["-0,5"], mode=GradingMode.BINARY).is_correct

    def test_matching_choices_and_written_preserve_order(self) -> None:
        written = GradableItem(
            kind=ItemKind.MATCHING,
            answer_mode=AnswerMode.WRITTEN,
            payload={
                "options": [
                    {"label": "A", "text": "0,5"},
                    {"label": "B", "text": "1"},
                    {"label": "C", "text": "-1"},
                    {"label": "D", "text": "2"},
                ]
            },
            answer_key={"pairs": ["C", "A"]},
        )
        assert grade_answer(written, ["-1", "1/2"], mode=GradingMode.ENT_PARTIAL).score == Decimal("2")
        assert grade_answer(written, ["-1", "2"], mode=GradingMode.ENT_PARTIAL).score == Decimal("1")
        assert grade_answer(written, ["0.5", "-1"], mode=GradingMode.ENT_PARTIAL).score == Decimal("0")
        assert grade_answer(written, ["-1", "1/2"], mode=GradingMode.BINARY).is_correct
        assert not grade_answer(written, ["-1", "2/4"], mode=GradingMode.BINARY).is_correct

    def test_context_group_behaves_like_single_choice_and_written(self) -> None:
        ctx = GradableItem(
            kind=ItemKind.CONTEXT_GROUP,
            answer_mode=AnswerMode.CHOICES,
            payload={"options": [{"label": "A", "text": "10"}, {"label": "B", "text": "20"}]},
            answer_key={"label": "B"},
        )
        assert grade_answer(ctx, "B", mode=GradingMode.ENT_PARTIAL).score == Decimal("1")
        assert grade_answer(ctx, ["B", "A"], mode=GradingMode.ENT_PARTIAL).score == Decimal("0")

        ctx_w = GradableItem(
            kind=ItemKind.CONTEXT_GROUP,
            answer_mode=AnswerMode.WRITTEN,
            payload=ctx.payload,
            answer_key=ctx.answer_key,
        )
        assert grade_answer(ctx_w, "20").is_correct
        assert not grade_answer(ctx_w, "B").is_correct


class TestSecurityAndDosGuards:
    @pytest.mark.parametrize(
        "malicious",
        [
            "9^(9^9)",
            "2^{10000}",
            "10^{999999}",
            "(" * 50 + "1" + ")" * 50,
            "1+" * 200 + "1",
            "x" * 600,
            "1/0",
        ],
    )
    def test_pathological_inputs_fail_fast_within_budget(self, malicious: str) -> None:
        t0 = time.perf_counter()
        res = are_answers_equivalent("1", malicious)
        elapsed_ms = (time.perf_counter() - t0) * 1000
        assert not res.equivalent
        assert elapsed_ms < 250, f"Pathological input took {elapsed_ms:.1f}ms"

    def test_parse_error_on_overflow_length(self) -> None:
        with pytest.raises(MathParseError):
            parse_answer("1+" * 300)

    def test_final_form_checker_direct(self) -> None:
        assert check_final_form("5", "5.0").valid
        assert not check_final_form("5", "2+3").valid

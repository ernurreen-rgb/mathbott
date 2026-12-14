"""QazMath Math Engine 2.0 — Isolated, deterministic LaTeX CAS parser & grader."""

from qazmath.math_engine.equivalence import are_answers_equivalent, ast_to_sympy
from qazmath.math_engine.form_checker import check_final_form
from qazmath.math_engine.grader import get_item_max_score, grade_answer, normalize_bool_answer
from qazmath.math_engine.parser import parse_answer, parse_expression
from qazmath.math_engine.runner import (
    MathEvaluatorPool,
    get_math_evaluator,
    grade_answer_async,
    shutdown_math_evaluator,
)
from qazmath.math_engine.types import (
    EquivalenceResult,
    FinalFormResult,
    GradableItem,
    GradeResult,
    GradingMode,
    MathParseError,
)

__all__ = [
    "EquivalenceResult",
    "FinalFormResult",
    "GradableItem",
    "GradeResult",
    "GradingMode",
    "MathEvaluatorPool",
    "MathParseError",
    "are_answers_equivalent",
    "ast_to_sympy",
    "check_final_form",
    "get_item_max_score",
    "get_math_evaluator",
    "grade_answer",
    "grade_answer_async",
    "normalize_bool_answer",
    "parse_answer",
    "parse_expression",
    "shutdown_math_evaluator",
]

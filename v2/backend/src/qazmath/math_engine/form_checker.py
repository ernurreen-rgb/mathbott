"""AST-based Final-Form Checker for QazMath Math Engine 2.0.

Enforces that a student's mathematically equivalent answer is actually in simplified
final form rather than an uncomputed restatement of the problem:
- Rejects `88+22`, `10/2`, `5/1`, `2^{10}`, `\\sqrt{16}` for integer keys (unless key is uncomputed).
- Rejects unreduced fractions (`2/4`) and improper/unreduced mixed fractions (`1\\frac{3}{2}`).
- Accepts proper reduced mixed fractions (`2\\frac{1}{2}`, `-2\\frac{1}{2}`), decimals, and reduced fractions.
- Rejects uncombined like terms (`3x+2x` for `5x`) and expanded/factored mismatches (`(x+1)^2` vs `x^2+2x+1`).
- Rejects unsolved equations/inequalities (`2x=6`, `2x>=6`) and uncomputed endpoints (`(-\\infty; 2+3]`).
"""

from __future__ import annotations

import math
from decimal import Decimal

import sympy as sp

from qazmath.math_engine.equivalence import ast_to_sympy
from qazmath.math_engine.parser import ParsedAnswer, extract_single_letter_vars, parse_answer
from qazmath.math_engine.types import (
    BinaryOpNode,
    ConstNode,
    DecimalNode,
    ExprNode,
    FinalFormResult,
    FuncCallNode,
    IntervalNode,
    IntervalUnionNode,
    IntNode,
    MathParseError,
    MixedFractionNode,
    PercentNode,
    RelationChainNode,
    SetLiteralNode,
    SpecialSetNode,
    SymbolNode,
    SystemNode,
    UnaryOpNode,
)


def _strip_unary_sign(node: ExprNode) -> ExprNode:
    while isinstance(node, UnaryOpNode) and node.op in ("+", "-"):
        node = node.operand
    return node


def _is_pure_number_expr(node: ExprNode) -> bool:
    """True if AST contains no variables/symbols (pure numeric or constant expression)."""
    if isinstance(node, (IntNode, DecimalNode, MixedFractionNode, ConstNode)):
        return True
    if isinstance(node, SymbolNode):
        return False
    if isinstance(node, (UnaryOpNode, PercentNode)):
        return _is_pure_number_expr(node.operand)
    if isinstance(node, BinaryOpNode):
        return _is_pure_number_expr(node.left) and _is_pure_number_expr(node.right)
    if isinstance(node, FuncCallNode):
        return (
            all(_is_pure_number_expr(a) for a in node.args)
            and (node.base is None or _is_pure_number_expr(node.base))
            and (node.index is None or _is_pure_number_expr(node.index))
        )
    return False


def _is_final_integer_form(node: ExprNode) -> bool:
    """True for `5`, `+5`, `-5`, `5.0`, `-5,0`, `(5)`; False for `10/2`, `5/1`, `2+3`, `5^1`, `sqrt(16)`."""
    core = _strip_unary_sign(node)
    if isinstance(core, IntNode):
        return True
    if isinstance(core, DecimalNode):
        dec = Decimal(core.raw)
        return dec == dec.to_integral_value()
    return False


def _is_final_rational_form(node: ExprNode) -> bool:
    """True for decimals, reduced fractions (d > 1), proper mixed fractions, or numeric percentages."""
    core = _strip_unary_sign(node)
    if isinstance(core, (IntNode, DecimalNode)):
        return True
    if isinstance(core, PercentNode):
        inner = _strip_unary_sign(core.operand)
        return isinstance(inner, (IntNode, DecimalNode))
    if isinstance(core, MixedFractionNode):
        return (
            core.whole > 0 and core.den > 1 and 0 < core.num < core.den and math.gcd(core.num, core.den) == 1
        )
    if isinstance(core, BinaryOpNode) and core.op == "/":
        left_core = _strip_unary_sign(core.left)
        right_core = _strip_unary_sign(core.right)
        if isinstance(left_core, IntNode) and isinstance(right_core, IntNode):
            num, den = left_core.value, right_core.value
            return den > 1 and num != 0 and math.gcd(num, den) == 1
    return False


def _has_uncomputed_numeric_subexpr(node: ExprNode) -> bool:
    """Detect unevaluated numeric arithmetic like `2+3`, `3*4`, `10/2`, `2/4`, `sqrt(16)`, `x^1`, `1*x`."""
    if isinstance(node, (IntNode, DecimalNode, SymbolNode, ConstNode)):
        return False
    if isinstance(node, MixedFractionNode):
        return not _is_final_rational_form(node)
    if isinstance(node, PercentNode):
        return _has_uncomputed_numeric_subexpr(node.operand)
    if isinstance(node, UnaryOpNode):
        return _has_uncomputed_numeric_subexpr(node.operand)
    if isinstance(node, BinaryOpNode):
        if _has_uncomputed_numeric_subexpr(node.left) or _has_uncomputed_numeric_subexpr(node.right):
            return True
        left_c = _strip_unary_sign(node.left)
        right_c = _strip_unary_sign(node.right)

        # Pure numeric arithmetic: 2+3, 3*4, 5-1
        if (
            node.op in ("+", "-", "*")
            and isinstance(left_c, (IntNode, DecimalNode))
            and isinstance(right_c, (IntNode, DecimalNode))
        ):
            return True

        # Fractions: reject integer/1, unreduced p/q, or integer-divisible p/q
        if (
            node.op == "/"
            and isinstance(left_c, IntNode)
            and isinstance(right_c, IntNode)
            and (right_c.value <= 1 or math.gcd(left_c.value, right_c.value) != 1)
        ):
            return True

        # Powers: reject `x^1`, `x^0`, or pure integer power `2^10`, `10^3`
        if node.op == "^":
            if isinstance(right_c, IntNode) and right_c.value in (0, 1):
                return True
            if isinstance(left_c, (IntNode, DecimalNode)) and isinstance(right_c, IntNode):
                return True

        # Trivial identity ops: `0 + x`, `x + 0`, `1 * x`, `x * 1`, `x / 1`
        if node.op == "+" and (
            (isinstance(left_c, IntNode) and left_c.value == 0)
            or (isinstance(right_c, IntNode) and right_c.value == 0)
        ):
            return True
        if node.op == "*" and (
            (isinstance(left_c, IntNode) and left_c.value in (0, 1))
            or (isinstance(right_c, IntNode) and right_c.value in (0, 1))
        ):
            return True
        return node.op == "/" and isinstance(right_c, IntNode) and right_c.value == 1

    if isinstance(node, FuncCallNode):
        if any(_has_uncomputed_numeric_subexpr(a) for a in node.args):
            return True
        # Perfect numeric root like \sqrt{16} or \sqrt[3]{512}
        if node.name == "sqrt" and len(node.args) == 1 and _is_pure_number_expr(node.args[0]):
            try:
                val = ast_to_sympy(node)
                if val.is_Rational:
                    return True
            except MathParseError:
                return False
        return False
    return False


def _flatten_additive_terms(node: ExprNode) -> list[ExprNode]:
    """Flatten top-level `+` and `-` into individual signed terms."""
    if isinstance(node, BinaryOpNode) and node.op == "+":
        return _flatten_additive_terms(node.left) + _flatten_additive_terms(node.right)
    if isinstance(node, BinaryOpNode) and node.op == "-":
        return _flatten_additive_terms(node.left) + [UnaryOpNode(op="-", operand=node.right)]
    return [node]


def _has_uncombined_like_terms(node: ExprNode) -> bool:
    """Detect `3x + 2x` (two additive terms sharing the exact same non-numeric factor)."""
    terms = _flatten_additive_terms(node)
    if len(terms) <= 1:
        return False
    seen_monomials: set[str] = set()
    for term in terms:
        try:
            sp_term = ast_to_sympy(term)
        except MathParseError:
            return False
        # Split numeric coefficient from symbolic part
        _, sym_part = sp_term.as_coeff_Mul()
        key = str(sp.simplify(sym_part))
        if key in seen_monomials:
            return True
        seen_monomials.add(key)
    return False


def _has_top_level_factored_structure(node: ExprNode) -> bool:
    """True if expression contains a product/power of a sum, e.g. `(x+1)^2` or `2(x+1)`."""
    core = _strip_unary_sign(node)
    if isinstance(core, BinaryOpNode):
        if core.op == "^" and isinstance(core.left, BinaryOpNode) and core.left.op in ("+", "-"):
            return True
        if core.op == "*":
            left_sum = isinstance(core.left, BinaryOpNode) and core.left.op in ("+", "-")
            right_sum = isinstance(core.right, BinaryOpNode) and core.right.op in ("+", "-")
            if left_sum or right_sum:
                return True
    return False


def _is_isolated_variable_relation(rel: RelationChainNode) -> bool:
    """True for `x = 3`, `3 = x`, `x >= 3`, `3 <= x`, `1 < x < 5`, `5 > x > 1`."""
    if len(rel.operands) == 2:
        lhs, rhs = rel.operands
        lhs_is_var = isinstance(lhs, SymbolNode) and not lhs.is_unit
        rhs_is_var = isinstance(rhs, SymbolNode) and not rhs.is_unit
        if lhs_is_var and _is_pure_number_expr(rhs):
            return True
        return rhs_is_var and _is_pure_number_expr(lhs)
    if len(rel.operands) == 3:
        left, mid, right = rel.operands
        return (
            isinstance(mid, SymbolNode)
            and not mid.is_unit
            and _is_pure_number_expr(left)
            and _is_pure_number_expr(right)
        )
    return False


def _check_scalar_final_form(exp_node: ExprNode, sub_node: ExprNode) -> FinalFormResult:
    # 1. Pure numeric expected key (integer or rational)
    if _is_pure_number_expr(exp_node):
        # Allow percentage answers when equivalent (e.g. `25%` vs `0.25`)
        if isinstance(_strip_unary_sign(exp_node), PercentNode) or isinstance(
            _strip_unary_sign(sub_node), PercentNode
        ):
            if isinstance(_strip_unary_sign(sub_node), PercentNode):
                if _is_final_rational_form(sub_node):
                    return FinalFormResult(True, "percent_final")
                return FinalFormResult(False, "unsimplified_percent")
            if _is_final_rational_form(sub_node) or _is_final_integer_form(sub_node):
                return FinalFormResult(True, "numeric_for_percent")
            return FinalFormResult(False, "unsimplified_numeric")

        try:
            exp_val = ast_to_sympy(exp_node)
        except MathParseError:
            return FinalFormResult(True, "skip_unreadable_key")

        # If the expected key itself is an uncomputed expression (e.g. key = `2^{10}`),
        # accept either the same form (`2^{10}`) OR the computed final number (`1024`).
        if exp_val.is_Integer:
            if not _is_final_integer_form(exp_node):
                # Key is uncomputed expression (e.g. `2^{10}`) -> allow computed integer OR matching AST
                if _is_final_integer_form(sub_node) or sub_node == exp_node:
                    return FinalFormResult(True, "uncomputed_key_allowed")
                return FinalFormResult(False, "must_be_final_integer_or_key_form")
            if _is_final_integer_form(sub_node):
                return FinalFormResult(True, "final_integer")
            return FinalFormResult(False, "uncomputed_integer_expression")

        if exp_val.is_Rational:
            if not _is_final_rational_form(exp_node):
                if _is_final_rational_form(sub_node) or sub_node == exp_node:
                    return FinalFormResult(True, "uncomputed_rational_key_allowed")
                return FinalFormResult(False, "unsimplified_rational")
            if _is_final_rational_form(sub_node):
                return FinalFormResult(True, "final_rational")
            return FinalFormResult(False, "unreduced_or_uncomputed_rational")

        # Irrational numeric expression (e.g. `2\sqrt{3}`, `\pi/2`, `\sqrt{2}-1`)
        if _has_uncomputed_numeric_subexpr(sub_node):
            return FinalFormResult(False, "uncomputed_subexpression")
        return FinalFormResult(True, "final_irrational")

    # 2. Algebraic expression
    if _has_uncomputed_numeric_subexpr(sub_node):
        return FinalFormResult(False, "uncomputed_numeric_subexpr")
    if _has_uncombined_like_terms(sub_node):
        return FinalFormResult(False, "uncombined_like_terms")

    # Preserve factored vs expanded form parity (`(x+1)^2` vs `x^2+2x+1`, `2(x+1)` vs `2x+2`)
    exp_factored = _has_top_level_factored_structure(exp_node)
    sub_factored = _has_top_level_factored_structure(sub_node)
    if exp_factored != sub_factored:
        return FinalFormResult(False, "factored_expanded_mismatch")

    return FinalFormResult(True, "final_algebraic")


def _check_endpoint_final_form(node: ExprNode) -> bool:
    core = _strip_unary_sign(node)
    if isinstance(core, ConstNode) and core.name == "infty":
        return True
    if _has_uncomputed_numeric_subexpr(node):
        return False
    if _is_pure_number_expr(node):
        try:
            val = ast_to_sympy(node)
        except MathParseError:
            return True
        if val.is_Integer:
            return _is_final_integer_form(node)
        if val.is_Rational:
            return _is_final_rational_form(node)
    return True


def _check_parsed_final_form(exp_ast: ParsedAnswer, sub_ast: ParsedAnswer) -> FinalFormResult:
    # Intervals & unions: every endpoint must be simplified
    if isinstance(sub_ast, IntervalNode):
        if _check_endpoint_final_form(sub_ast.left) and _check_endpoint_final_form(sub_ast.right):
            return FinalFormResult(True, "final_interval")
        return FinalFormResult(False, "unsimplified_interval_endpoint")

    if isinstance(sub_ast, IntervalUnionNode):
        for iv in sub_ast.intervals:
            if not (_check_endpoint_final_form(iv.left) and _check_endpoint_final_form(iv.right)):
                return FinalFormResult(False, "unsimplified_interval_endpoint")
        return FinalFormResult(True, "final_interval_union")

    if isinstance(sub_ast, SpecialSetNode):
        return FinalFormResult(True, "special_set")

    if isinstance(sub_ast, SetLiteralNode):
        for el in sub_ast.elements:
            if not _check_endpoint_final_form(el):
                return FinalFormResult(False, "unsimplified_set_element")
        return FinalFormResult(True, "final_set")

    # Equations & inequalities: if key is isolated (x = 3, x >= 3, 1 < x < 5), submitted must be too
    if isinstance(sub_ast, RelationChainNode):
        if isinstance(exp_ast, RelationChainNode) and _is_isolated_variable_relation(exp_ast):
            if not _is_isolated_variable_relation(sub_ast):
                return FinalFormResult(False, "unsolved_relation")
            # Also verify every numeric side is in final form
            for op in sub_ast.operands:
                if _is_pure_number_expr(op) and not _check_endpoint_final_form(op):
                    return FinalFormResult(False, "unsimplified_relation_value")
            return FinalFormResult(True, "solved_relation")
        if isinstance(exp_ast, (IntervalNode, IntervalUnionNode)):
            if not _is_isolated_variable_relation(sub_ast):
                return FinalFormResult(False, "unsolved_inequality_for_interval")
            for op in sub_ast.operands:
                if _is_pure_number_expr(op) and not _check_endpoint_final_form(op):
                    return FinalFormResult(False, "unsimplified_inequality_bound")
            return FinalFormResult(True, "solved_inequality")
        return FinalFormResult(True, "relation_allowed")

    if isinstance(sub_ast, SystemNode):
        if (
            isinstance(exp_ast, SystemNode)
            and all(_is_isolated_variable_relation(r) for r in exp_ast.relations)
            and not all(_is_isolated_variable_relation(r) for r in sub_ast.relations)
        ):
            return FinalFormResult(False, "unsolved_system")
        return FinalFormResult(True, "system_allowed")

    if isinstance(exp_ast, ExprNode) and isinstance(sub_ast, ExprNode):
        return _check_scalar_final_form(exp_ast, sub_ast)

    return FinalFormResult(True, "fallback_allowed")


def check_final_form(expected_raw: str, submitted_raw: str) -> FinalFormResult:
    """Validate that `submitted_raw` is in simplified final form relative to `expected_raw`."""
    exp_str = (expected_raw or "").strip()
    sub_str = (submitted_raw or "").strip()
    if not exp_str or not sub_str:
        return FinalFormResult(False, "empty_input")

    exp_vars = extract_single_letter_vars(exp_str)
    sub_vars = extract_single_letter_vars(sub_str)
    try:
        exp_ast = parse_answer(exp_str, allowed_single_vars=sub_vars or None)
        sub_ast = parse_answer(sub_str, allowed_single_vars=exp_vars or None)
    except MathParseError:
        # If the form checker cannot parse an exotic format (e.g. text/unit), defer to equivalence.
        return FinalFormResult(True, "unparsed_defer")

    return _check_parsed_final_form(exp_ast, sub_ast)

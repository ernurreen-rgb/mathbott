"""3-Tier Mathematical Equivalence Engine (Exact -> SymPy CAS -> Multi-Point Numerical Probe).

Handles numbers, fractions, mixed fractions, percentages, radicals, rational expressions,
trig/log/exp, equations, single & chained inequalities, linear systems, intervals & unions,
sets, and special sets (empty / all reals) with strict pre-evaluation DoS guards.
"""

from __future__ import annotations

import contextlib
import math
import time
from typing import Any

import sympy as sp

from qazmath.math_engine.parser import ParsedAnswer, extract_single_letter_vars, parse_answer
from qazmath.math_engine.types import (
    MAX_EXPONENT_ABS,
    MAX_INT_BITS,
    BinaryOpNode,
    ConstNode,
    DecimalNode,
    EquivalenceResult,
    ExprNode,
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

# Deterministic transcendental-ish probe seeds avoiding poles at 0, 1, -1, pi/2, etc.
_PROBE_BASE_VALUES: tuple[float, ...] = (
    0.371293,
    0.731891,
    1.294713,
    1.842179,
    2.419231,
    3.178423,
    4.289137,
)


def _ast_uses_euler_e(node: object) -> bool:
    """Return True if an AST contains `ln` or `exp` so bare `e` binds to Euler's constant."""
    if isinstance(node, FuncCallNode):
        if node.name in ("ln", "exp"):
            return True
        if any(_ast_uses_euler_e(a) for a in node.args):
            return True
        return (node.base is not None and _ast_uses_euler_e(node.base)) or (
            node.index is not None and _ast_uses_euler_e(node.index)
        )
    if isinstance(node, BinaryOpNode):
        return _ast_uses_euler_e(node.left) or _ast_uses_euler_e(node.right)
    if isinstance(node, (UnaryOpNode, PercentNode)):
        return _ast_uses_euler_e(node.operand)
    if isinstance(node, RelationChainNode):
        return any(_ast_uses_euler_e(o) for o in node.operands)
    if isinstance(node, IntervalNode):
        return _ast_uses_euler_e(node.left) or _ast_uses_euler_e(node.right)
    if isinstance(node, IntervalUnionNode):
        return any(_ast_uses_euler_e(iv) for iv in node.intervals)
    if isinstance(node, SetLiteralNode):
        return any(_ast_uses_euler_e(el) for el in node.elements)
    if isinstance(node, SystemNode):
        return any(_ast_uses_euler_e(rel) for rel in node.relations)
    return False


def _safe_power(base: Any, exp: Any) -> Any:
    """Apply strict pre-exponentiation bit-length & magnitude checks before computing `base ** exp`."""
    if isinstance(exp, sp.Integer):
        exp_int = int(exp)
        if abs(exp_int) > MAX_EXPONENT_ABS:
            raise MathParseError(f"Exponent magnitude exceeds limit ({MAX_EXPONENT_ABS})")
        if isinstance(base, sp.Integer):
            base_abs = abs(int(base))
            if base_abs > 1 and abs(exp_int) * base_abs.bit_length() > MAX_INT_BITS:
                raise MathParseError(f"Integer power exceeds bit limit ({MAX_INT_BITS})")
        elif isinstance(base, sp.Rational):
            p_abs = abs(int(base.p))
            q_abs = abs(int(base.q))
            if max(p_abs, q_abs) > 1 and abs(exp_int) * max(p_abs, q_abs).bit_length() > MAX_INT_BITS:
                raise MathParseError(f"Rational power exceeds bit limit ({MAX_INT_BITS})")
    elif isinstance(exp, sp.Rational) and (
        abs(int(exp.p)) > MAX_EXPONENT_ABS or abs(int(exp.q)) > MAX_EXPONENT_ABS
    ):
        raise MathParseError(f"Rational exponent exceeds limit ({MAX_EXPONENT_ABS})")
    return base**exp


def ast_to_sympy(node: ExprNode, *, euler_e: bool = False) -> Any:
    """Convert a parsed ExprNode AST into a SymPy expression safely."""
    if isinstance(node, IntNode):
        if node.value.bit_length() > MAX_INT_BITS:
            raise MathParseError(f"Integer literal exceeds bit limit ({MAX_INT_BITS})")
        return sp.Integer(node.value)

    if isinstance(node, DecimalNode):
        return sp.Rational(node.raw)

    if isinstance(node, MixedFractionNode):
        if node.den == 0:
            raise MathParseError("Division by zero in mixed fraction")
        if max(node.whole.bit_length(), node.num.bit_length(), node.den.bit_length()) > MAX_INT_BITS:
            raise MathParseError("Mixed fraction exceeds bit limit")
        return sp.Integer(node.whole) + sp.Rational(node.num, node.den)

    if isinstance(node, SymbolNode):
        if node.is_unit:
            return sp.Symbol(f"__unit_{node.name}", positive=True)
        if euler_e and node.name == "e":
            return sp.E
        return sp.Symbol(node.name, real=True)

    if isinstance(node, ConstNode):
        if node.name == "pi":
            return sp.pi
        if node.name == "infty":
            return sp.oo
        if node.name == "e":
            return sp.E
        raise MathParseError(f"Constant {node.name!r} is not valid inside a scalar expression")

    if isinstance(node, UnaryOpNode):
        val = ast_to_sympy(node.operand, euler_e=euler_e)
        if node.op == "+":
            return val
        if node.op == "-":
            return -val
        raise MathParseError(f"Unary operator {node.op!r} is not valid inside a scalar expression")

    if isinstance(node, PercentNode):
        return ast_to_sympy(node.operand, euler_e=euler_e) * sp.Rational(1, 100)

    if isinstance(node, BinaryOpNode):
        left = ast_to_sympy(node.left, euler_e=euler_e)
        right = ast_to_sympy(node.right, euler_e=euler_e)
        if node.op == "+":
            return left + right
        if node.op == "-":
            return left - right
        if node.op == "*":
            return left * right
        if node.op == "/":
            if right == 0:
                raise MathParseError("Division by zero")
            return left / right
        if node.op == "^":
            return _safe_power(left, right)
        raise MathParseError(f"Unsupported binary operator {node.op!r}")

    if isinstance(node, FuncCallNode):
        args = [ast_to_sympy(arg, euler_e=euler_e) for arg in node.args]
        if not args:
            raise MathParseError(f"Function {node.name!r} requires at least one argument")
        a0 = args[0]

        if node.name == "sqrt":
            if node.index is None:
                return sp.sqrt(a0)
            idx = ast_to_sympy(node.index, euler_e=euler_e)
            if idx == 0:
                raise MathParseError("Zero root index")
            if isinstance(idx, sp.Integer) and int(idx) > 0 and int(idx) <= MAX_EXPONENT_ABS:
                idx_int = int(idx)
                if a0.is_number and a0.is_real and bool(a0 < 0) and idx_int % 2 == 1:
                    return sp.real_root(a0, idx_int)
                return sp.root(a0, idx_int)
            return _safe_power(a0, sp.Integer(1) / idx)

        if node.name == "ln":
            return sp.log(a0)
        if node.name == "lg":
            return sp.log(a0, 10)
        if node.name == "log":
            if node.base is not None:
                base = ast_to_sympy(node.base, euler_e=euler_e)
                return sp.log(a0, base)
            return sp.log(a0)
        if node.name == "exp":
            return sp.exp(a0)
        if node.name == "abs":
            return sp.Abs(a0)

        fn_map: dict[str, Any] = {
            "sin": sp.sin,
            "cos": sp.cos,
            "tan": sp.tan,
            "cot": sp.cot,
            "sec": sp.sec,
            "csc": sp.csc,
            "arcsin": sp.asin,
            "arccos": sp.acos,
            "arctan": sp.atan,
            "arccot": sp.acot,
            "sinh": sp.sinh,
            "cosh": sp.cosh,
            "tanh": sp.tanh,
        }
        sp_fn = fn_map.get(node.name)
        if sp_fn is not None:
            return sp_fn(a0)
        raise MathParseError(f"Unsupported function {node.name!r}")

    raise MathParseError(f"Unsupported AST node: {type(node).__name__}")


def _unit_symbols(expr: Any) -> set[str]:
    return {s.name for s in expr.free_symbols if s.name.startswith("__unit_")}


def _multipoint_numeric_equal(e1: Any, e2: Any) -> bool:
    """Tier 3: Deterministic multi-point numerical probe in valid domain."""
    if _unit_symbols(e1) != _unit_symbols(e2):
        return False

    syms = sorted(e1.free_symbols | e2.free_symbols, key=lambda s: s.name)
    valid_points = 0
    for idx, base in enumerate(_PROBE_BASE_VALUES):
        subs = {sym: base + 0.13791 * (s_i + 1) + 0.031 * idx for s_i, sym in enumerate(syms)}
        try:
            v1_raw = e1.subs(subs).evalf(20)
            v2_raw = e2.subs(subs).evalf(20)
            v1 = complex(v1_raw)
            v2 = complex(v2_raw)
        except (TypeError, ValueError, ZeroDivisionError, OverflowError):
            continue
        if not (
            math.isfinite(v1.real)
            and math.isfinite(v1.imag)
            and math.isfinite(v2.real)
            and math.isfinite(v2.imag)
        ):
            continue
        scale = max(1.0, abs(v1), abs(v2))
        if abs(v1 - v2) > 1e-9 * scale:
            return False
        valid_points += 1

    return valid_points >= 4


def sympy_expressions_equivalent(e1: Any, e2: Any, *, budget_seconds: float = 0.75) -> EquivalenceResult:
    """Check mathematical equivalence of two SymPy expressions via 3-tier pipeline with time budget."""
    deadline = time.monotonic() + budget_seconds

    # Never equate different SI units (e.g. 5mm vs 5cm or 5mm vs 5m^2)
    if _unit_symbols(e1) != _unit_symbols(e2):
        return EquivalenceResult(False, "unit_mismatch", tier="exact")

    # Tier 1: Direct equality & exact numeric rational equality
    if e1 == e2:
        return EquivalenceResult(True, "identical", tier="exact")
    if e1.is_Number and e2.is_Number:
        return EquivalenceResult(bool(e1 == e2), "numeric_mismatch", tier="exact")

    # Tier 2: Symbolic CAS simplifications (guarded by per-call monotonic budget)
    diff = e1 - e2
    if diff == 0:
        return EquivalenceResult(True, "zero_diff", tier="exact")

    with contextlib.suppress(Exception):
        if sp.cancel(sp.together(diff)) == 0:
            return EquivalenceResult(True, "rational_cancel", tier="symbolic")

    if time.monotonic() < deadline:
        with contextlib.suppress(Exception):
            if sp.radsimp(diff) == 0 or sp.simplify(sp.radsimp(e1) - sp.radsimp(e2)) == 0:
                return EquivalenceResult(True, "radical_simplify", tier="symbolic")

    if time.monotonic() < deadline:
        with contextlib.suppress(Exception):
            if sp.trigsimp(diff) == 0:
                return EquivalenceResult(True, "trig_simplify", tier="symbolic")

    if time.monotonic() < deadline:
        with contextlib.suppress(Exception):
            log_pow = sp.powsimp(sp.expand_log(diff, force=True), force=True)
            if log_pow == 0 or sp.simplify(log_pow) == 0:
                return EquivalenceResult(True, "log_pow_simplify", tier="symbolic")

    if time.monotonic() < deadline:
        with contextlib.suppress(Exception):
            if sp.count_ops(diff) <= 80 and sp.simplify(diff) == 0:
                return EquivalenceResult(True, "sympy_simplify", tier="symbolic")

    # Tier 3: Multi-point numerical probe fallback
    if time.monotonic() < deadline and _multipoint_numeric_equal(e1, e2):
        return EquivalenceResult(True, "numeric_probe", tier="numeric_probe")

    return EquivalenceResult(False, "not_equivalent", tier="none")


# ---------------------------------------------------------------------------
# High-Level Structure Equivalence (Sets, Intervals, Inequalities, Equations, Systems)
# ---------------------------------------------------------------------------


def _relation_to_interval_set(rel: RelationChainNode, *, euler_e: bool) -> Any | None:
    """Convert a 1-variable inequality chain (`x >= 3`, `1 < x < 5`, `5 > x > 1`) into a SymPy Set."""
    if not all(op in ("<", "<=", ">", ">=") for op in rel.operators):
        return None
    sp_ops = [ast_to_sympy(o, euler_e=euler_e) for o in rel.operands]
    all_syms: set[Any] = set()
    for expr in sp_ops:
        all_syms.update(expr.free_symbols)
    if len(all_syms) != 1:
        return None
    var = next(iter(all_syms))

    op_map: dict[str, Any] = {
        "<": sp.Lt,
        "<=": sp.Le,
        ">": sp.Gt,
        ">=": sp.Ge,
    }
    sets: list[Any] = []
    for idx, op_str in enumerate(rel.operators):
        ineq = op_map[op_str](sp_ops[idx], sp_ops[idx + 1])
        try:
            sol = sp.reduce_inequalities([ineq], var)
            sets.append(sol.as_set())
        except Exception:
            return None
    if not sets:
        return None
    result = sets[0]
    for nxt in sets[1:]:
        result = sp.Intersection(result, nxt)
    return result


def _interval_node_to_sympy(node: IntervalNode, *, euler_e: bool) -> Any:
    left = ast_to_sympy(node.left, euler_e=euler_e)
    right = ast_to_sympy(node.right, euler_e=euler_e)
    if left.free_symbols or right.free_symbols:
        raise MathParseError("Interval endpoints must be constant")
    return sp.Interval(left, right, left_open=not node.left_closed, right_open=not node.right_closed)


def _to_sympy_set(node: ParsedAnswer, *, euler_e: bool) -> Any | None:
    if isinstance(node, SpecialSetNode):
        return sp.EmptySet if node.kind == "empty" else sp.Interval(-sp.oo, sp.oo)
    if isinstance(node, IntervalNode):
        return _interval_node_to_sympy(node, euler_e=euler_e)
    if isinstance(node, IntervalUnionNode):
        return sp.Union(*[_interval_node_to_sympy(iv, euler_e=euler_e) for iv in node.intervals])
    if isinstance(node, RelationChainNode):
        return _relation_to_interval_set(node, euler_e=euler_e)
    if isinstance(node, SetLiteralNode):
        items: list[Any] = []
        for elem in node.elements:
            if isinstance(elem, UnaryOpNode) and elem.op == "pm":
                val = ast_to_sympy(elem.operand, euler_e=euler_e)
                items.extend([val, -val])
            else:
                items.append(ast_to_sympy(elem, euler_e=euler_e))
        return sp.FiniteSet(*items)
    if isinstance(node, UnaryOpNode) and node.op == "pm":
        val = ast_to_sympy(node.operand, euler_e=euler_e)
        return sp.FiniteSet(val, -val)
    return None


def _sets_equivalent(s1: Any, s2: Any) -> bool:
    if s1 == s2:
        return True
    with contextlib.suppress(Exception):
        if sp.simplify(s1.symmetric_difference(s2)) == sp.EmptySet:
            return True
    # Fallback element-wise for FiniteSets containing symbolic expressions
    if isinstance(s1, sp.FiniteSet) and isinstance(s2, sp.FiniteSet):
        l1 = list(s1)
        l2 = list(s2)
        if len(l1) != len(l2):
            return False
        used: set[int] = set()
        for a in l1:
            matched = False
            for j, b in enumerate(l2):
                if j not in used and sympy_expressions_equivalent(a, b).equivalent:
                    used.add(j)
                    matched = True
                    break
            if not matched:
                return False
        return True
    return False


def _equations_equivalent(r1: RelationChainNode, r2: RelationChainNode, *, euler_e: bool) -> bool:
    if r1.operators != ("=",) or r2.operators != ("=",):
        return False
    d1 = ast_to_sympy(r1.operands[0], euler_e=euler_e) - ast_to_sympy(r1.operands[1], euler_e=euler_e)
    d2 = ast_to_sympy(r2.operands[0], euler_e=euler_e) - ast_to_sympy(r2.operands[1], euler_e=euler_e)

    # Identical or opposite signs (handles x = 3 vs 3 = x)
    if sympy_expressions_equivalent(d1, d2).equivalent or sympy_expressions_equivalent(d1, -d2).equivalent:
        return True

    # Single-variable equation: compare real solution sets (handles 2x = 6 vs x = 3 before final-form check)
    syms1 = d1.free_symbols
    syms2 = d2.free_symbols
    if syms1 == syms2 and len(syms1) == 1:
        var = next(iter(syms1))
        with contextlib.suppress(Exception):
            sol1 = sp.solveset(d1, var, domain=sp.S.Reals)
            sol2 = sp.solveset(d2, var, domain=sp.S.Reals)
            if _sets_equivalent(sol1, sol2):
                return True

    # Multi-variable equation: check if d1 / d2 simplifies to a nonzero constant
    if syms1 == syms2 and d2 != 0:
        with contextlib.suppress(Exception):
            ratio = sp.cancel(sp.together(d1 / d2))
            if not ratio.free_symbols and ratio != 0:
                return True
    return False


def _systems_equivalent(s1: SystemNode, s2: SystemNode, *, euler_e: bool) -> bool:
    if not all(r.operators == ("=",) for r in s1.relations) or not all(
        r.operators == ("=",) for r in s2.relations
    ):
        return False

    eqs1 = [
        ast_to_sympy(r.operands[0], euler_e=euler_e) - ast_to_sympy(r.operands[1], euler_e=euler_e)
        for r in s1.relations
    ]
    eqs2 = [
        ast_to_sympy(r.operands[0], euler_e=euler_e) - ast_to_sympy(r.operands[1], euler_e=euler_e)
        for r in s2.relations
    ]

    syms1: set[Any] = set()
    for eq in eqs1:
        syms1.update(eq.free_symbols)
    syms2: set[Any] = set()
    for eq in eqs2:
        syms2.update(eq.free_symbols)

    if syms1 != syms2 or not syms1 or len(syms1) > 4:
        return False

    ordered_syms = sorted(syms1, key=lambda s: s.name)
    with contextlib.suppress(Exception):
        sol1 = sp.linsolve(eqs1, ordered_syms)
        sol2 = sp.linsolve(eqs2, ordered_syms)
        if sol1 == sol2:
            return True
    with contextlib.suppress(Exception):
        sol1_nl = sp.nonlinsolve(eqs1, ordered_syms)
        sol2_nl = sp.nonlinsolve(eqs2, ordered_syms)
        if sol1_nl == sol2_nl:
            return True
    return False


def are_answers_equivalent(expected_raw: str, submitted_raw: str) -> EquivalenceResult:
    """Compare two mathematical answers (expressions, equations, inequalities, intervals, sets, systems)."""
    exp_str = (expected_raw or "").strip()
    sub_str = (submitted_raw or "").strip()
    if not exp_str or not sub_str:
        return EquivalenceResult(False, "empty_input", tier="none")

    # Collect single-letter variables from peer expression so `x*y*z` vs `zyx` splits cleanly
    # while `ten` vs `net` NEVER splits!
    exp_vars = extract_single_letter_vars(exp_str)
    sub_vars = extract_single_letter_vars(sub_str)

    try:
        exp_ast = parse_answer(exp_str, allowed_single_vars=sub_vars or None)
        sub_ast = parse_answer(sub_str, allowed_single_vars=exp_vars or None)
    except MathParseError as exc:
        # Plain case-insensitive fallback ONLY for identical non-math text strings
        if exp_str.casefold() == sub_str.casefold():
            return EquivalenceResult(True, "exact_text_fallback", tier="exact")
        return EquivalenceResult(False, f"parse_error:{exc}", tier="none")

    euler_e = _ast_uses_euler_e(exp_ast) or _ast_uses_euler_e(sub_ast)

    # 1. Special sets, intervals, interval unions, inequalities, finite sets, `\pm a`
    exp_set = _to_sympy_set(exp_ast, euler_e=euler_e)
    sub_set = _to_sympy_set(sub_ast, euler_e=euler_e)
    if exp_set is not None or sub_set is not None:
        # Handle bare `R` compared against an interval/all_reals
        if exp_set is not None and isinstance(sub_ast, SymbolNode) and sub_ast.name == "R":
            sub_set = sp.Interval(-sp.oo, sp.oo)
        elif sub_set is not None and isinstance(exp_ast, SymbolNode) and exp_ast.name == "R":
            exp_set = sp.Interval(-sp.oo, sp.oo)

        if exp_set is not None and sub_set is not None:
            try:
                ok = _sets_equivalent(exp_set, sub_set)
            except Exception:
                ok = False
            return EquivalenceResult(ok, "set_equal" if ok else "set_mismatch", tier="symbolic")
        return EquivalenceResult(False, "structure_mismatch", tier="none")

    # 2. Systems of equations
    if isinstance(exp_ast, SystemNode) and isinstance(sub_ast, SystemNode):
        ok = _systems_equivalent(exp_ast, sub_ast, euler_e=euler_e)
        return EquivalenceResult(ok, "system_equal" if ok else "system_mismatch", tier="symbolic")

    # 3. Single equations (`x = 3` vs `3 = x`)
    if isinstance(exp_ast, RelationChainNode) and isinstance(sub_ast, RelationChainNode):
        ok = _equations_equivalent(exp_ast, sub_ast, euler_e=euler_e)
        return EquivalenceResult(ok, "equation_equal" if ok else "equation_mismatch", tier="symbolic")

    # 4. Scalar mathematical expressions
    if isinstance(exp_ast, ExprNode) and isinstance(sub_ast, ExprNode):
        try:
            e1 = ast_to_sympy(exp_ast, euler_e=euler_e)
            e2 = ast_to_sympy(sub_ast, euler_e=euler_e)
        except MathParseError as exc:
            return EquivalenceResult(False, f"eval_error:{exc}", tier="none")
        return sympy_expressions_equivalent(e1, e2)

    return EquivalenceResult(False, "structure_mismatch", tier="none")

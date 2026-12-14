"""Core types, limits, and AST definitions for QazMath Math Engine 2.0."""

from __future__ import annotations

from dataclasses import dataclass, field
from decimal import Decimal
from enum import StrEnum
from typing import Any

from qazmath.db.models.enums import AnswerMode, ItemKind

# Strict DoS / resource limits enforced before any symbolic evaluation
MAX_EXPRESSION_LENGTH = 512
MAX_TOKENS = 256
MAX_AST_NODES = 256
MAX_AST_DEPTH = 32
MAX_EXPONENT_ABS = 500
MAX_INT_BITS = 1024


class MathParseError(ValueError):
    """Raised when an input expression violates syntax or resource limits."""


class GradingMode(StrEnum):
    BINARY = "binary"
    ENT_PARTIAL = "ent_partial"


class TokenKind(StrEnum):
    INT = "INT"
    DECIMAL = "DECIMAL"
    IDENT = "IDENT"
    UNIT = "UNIT"
    FUNC = "FUNC"
    CONST = "CONST"
    FRAC = "FRAC"
    SQRT = "SQRT"
    PLUS = "PLUS"
    MINUS = "MINUS"
    MUL = "MUL"
    DIV = "DIV"
    POW = "POW"
    PERCENT = "PERCENT"
    PM = "PM"
    LPAREN = "LPAREN"
    RPAREN = "RPAREN"
    LBRACKET = "LBRACKET"
    RBRACKET = "RBRACKET"
    LBRACE = "LBRACE"
    RBRACE = "RBRACE"
    PIPE = "PIPE"
    COMMA = "COMMA"
    SEMI = "SEMI"
    UNDERSCORE = "UNDERSCORE"
    REL = "REL"  # =, <, <=, >, >=, !=
    UNION = "UNION"
    EOF = "EOF"


@dataclass(frozen=True, slots=True)
class Token:
    kind: TokenKind
    value: str
    pos: int


# ---------------------------------------------------------------------------
# AST Nodes (immutable, lightweight, slots=True)
# ---------------------------------------------------------------------------


class ExprNode:
    """Base marker for parsed expression AST nodes."""


@dataclass(frozen=True, slots=True)
class IntNode(ExprNode):
    value: int
    raw: str


@dataclass(frozen=True, slots=True)
class DecimalNode(ExprNode):
    raw: str  # canonical dot-decimal string, e.g. "0.5"


@dataclass(frozen=True, slots=True)
class MixedFractionNode(ExprNode):
    whole: int
    num: int
    den: int


@dataclass(frozen=True, slots=True)
class SymbolNode(ExprNode):
    name: str
    is_unit: bool = False


@dataclass(frozen=True, slots=True)
class ConstNode(ExprNode):
    name: str  # "pi", "infty", "e"


@dataclass(frozen=True, slots=True)
class UnaryOpNode(ExprNode):
    op: str  # "+", "-", "pm"
    operand: ExprNode


@dataclass(frozen=True, slots=True)
class BinaryOpNode(ExprNode):
    op: str  # "+", "-", "*", "/", "^"
    left: ExprNode
    right: ExprNode
    explicit_frac: bool = False


@dataclass(frozen=True, slots=True)
class PercentNode(ExprNode):
    operand: ExprNode


@dataclass(frozen=True, slots=True)
class FuncCallNode(ExprNode):
    name: str  # normalized: sin, cos, tan, cot, arcsin, arccos, arctan, arccot, ln, lg, log, exp, abs, sqrt
    args: tuple[ExprNode, ...]
    base: ExprNode | None = None  # for \log_b(x)
    index: ExprNode | None = None  # for \sqrt[n]{x}


# ---------------------------------------------------------------------------
# High-level Structured Answer AST
# ---------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class RelationChainNode:
    """Equation or chained inequality: a = b, x >= 3, 1 < x < 5."""

    operands: tuple[ExprNode, ...]
    operators: tuple[str, ...]  # "=", "<", "<=", ">", ">=", "!="


@dataclass(frozen=True, slots=True)
class IntervalNode:
    left: ExprNode
    right: ExprNode
    left_closed: bool
    right_closed: bool


@dataclass(frozen=True, slots=True)
class IntervalUnionNode:
    intervals: tuple[IntervalNode, ...]


@dataclass(frozen=True, slots=True)
class SetLiteralNode:
    elements: tuple[ExprNode, ...]


@dataclass(frozen=True, slots=True)
class SystemNode:
    relations: tuple[RelationChainNode, ...]


@dataclass(frozen=True, slots=True)
class SpecialSetNode:
    kind: str  # "empty" | "all_reals"


# ---------------------------------------------------------------------------
# Public Grading Interfaces
# ---------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class EquivalenceResult:
    equivalent: bool
    reason: str
    tier: str = "none"


@dataclass(frozen=True, slots=True)
class FinalFormResult:
    valid: bool
    reason: str


@dataclass(frozen=True, slots=True)
class GradableItem:
    """ORM-independent representation of a gradable item."""

    kind: ItemKind
    answer_mode: AnswerMode = AnswerMode.CHOICES
    payload: dict[str, Any] = field(default_factory=dict)
    answer_key: dict[str, Any] = field(default_factory=dict)


@dataclass(frozen=True, slots=True)
class GradeResult:
    is_correct: bool
    score: Decimal
    max_score: Decimal
    reason: str
    normalized_submitted: Any = None

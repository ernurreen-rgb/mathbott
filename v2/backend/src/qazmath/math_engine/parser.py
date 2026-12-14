"""Recursive-descent LaTeX math parser for QazMath Math Engine 2.0.

Builds a bounded, immutable AST with native support for:
- Mixed fractions (`2\\frac{1}{2}` vs `2\\cdot\\frac{1}{2}` vs `x^2\\frac{1}{2}`)
- Nested fractions, radicals (`\\sqrt[n]{x}`), logarithms (`\\log_b(x)`), trig powers (`\\sin^2 x`)
- Absolute values (`|x|`), percentages (`25\\%`), `\\pm`
- Equations, chained inequalities (`1 < x < 5`), systems (`\\begin{cases}...\\end{cases}`)
- Intervals and interval unions (`(-\\infty; 2]\\cup[5; +\\infty)`), sets (`\\{1; 2\\}`)
"""

from __future__ import annotations

import re

from qazmath.math_engine.lexer import preprocess_latex, tokenize
from qazmath.math_engine.types import (
    MAX_AST_DEPTH,
    MAX_AST_NODES,
    BinaryOpNode,
    ConstNode,
    DecimalNode,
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
    Token,
    TokenKind,
    UnaryOpNode,
)

ParsedAnswer = (
    ExprNode
    | RelationChainNode
    | IntervalNode
    | IntervalUnionNode
    | SetLiteralNode
    | SystemNode
    | SpecialSetNode
)

_CASES_RE = re.compile(r"^\\begin\{cases\}(.*)\\end\{cases\}$", re.DOTALL)
_VAR_IN_SET_RE = re.compile(r"^[a-zA-Z]\s*(?:\\in|∈)\s*(.+)$")
_EMPTY_PHRASES: frozenset[str] = frozenset(
    {
        "нет решений",
        "нет корней",
        "шешімі жоқ",
        "түбірі жоқ",
        "no solution",
        "no solutions",
        "empty",
        "emptyset",
        "varnothing",
    }
)
_ALL_REALS_PHRASES: frozenset[str] = frozenset(
    {
        "all reals",
        "r",
        "x\\in r",
        "x\\in\\mathbb{r}",
        "\\mathbb{r}",
    }
)

# Token kinds that can start an implicit multiplication factor after a primary/power
_IMPLICIT_MUL_STARTS: frozenset[TokenKind] = frozenset(
    {
        TokenKind.IDENT,
        TokenKind.UNIT,
        TokenKind.FUNC,
        TokenKind.CONST,
        TokenKind.FRAC,
        TokenKind.SQRT,
        TokenKind.LPAREN,
        TokenKind.LBRACE,
    }
)


class _ExprParser:
    """Bounded recursive-descent parser for mathematical expressions."""

    def __init__(self, tokens: list[Token]) -> None:
        self.tokens = tokens
        self.pos = 0
        self.nodes = 0
        self.depth = 0

    def _cur(self) -> Token:
        return self.tokens[self.pos]

    def _peek(self, offset: int = 1) -> Token:
        idx = self.pos + offset
        if idx >= len(self.tokens):
            return self.tokens[-1]
        return self.tokens[idx]

    def _advance(self) -> Token:
        tok = self.tokens[self.pos]
        if tok.kind != TokenKind.EOF:
            self.pos += 1
        return tok

    def _expect(self, kind: TokenKind) -> Token:
        tok = self._cur()
        if tok.kind != kind:
            raise MathParseError(f"Expected {kind.value}, got {tok.kind.value} ({tok.value!r}) at {tok.pos}")
        return self._advance()

    def _bump_node(self) -> None:
        self.nodes += 1
        if self.nodes > MAX_AST_NODES:
            raise MathParseError(f"Expression exceeds max AST nodes ({MAX_AST_NODES})")

    def _enter(self) -> None:
        self.depth += 1
        if self.depth > MAX_AST_DEPTH:
            raise MathParseError(f"Expression exceeds max nesting depth ({MAX_AST_DEPTH})")

    def _leave(self) -> None:
        self.depth -= 1

    def parse_full_expr(self) -> ExprNode:
        node = self.parse_additive()
        if self._cur().kind != TokenKind.EOF:
            tok = self._cur()
            raise MathParseError(f"Unexpected trailing token {tok.value!r} at position {tok.pos}")
        return node

    def parse_relation_or_expr(self) -> ExprNode | RelationChainNode:
        first = self.parse_additive()
        if self._cur().kind != TokenKind.REL:
            if self._cur().kind != TokenKind.EOF:
                tok = self._cur()
                raise MathParseError(f"Unexpected trailing token {tok.value!r} at position {tok.pos}")
            return first

        operands: list[ExprNode] = [first]
        operators: list[str] = []
        while self._cur().kind == TokenKind.REL:
            op_tok = self._advance()
            operators.append(op_tok.value)
            operands.append(self.parse_additive())

        if self._cur().kind != TokenKind.EOF:
            tok = self._cur()
            raise MathParseError(f"Unexpected trailing token {tok.value!r} at position {tok.pos}")
        return RelationChainNode(operands=tuple(operands), operators=tuple(operators))

    def parse_additive(self) -> ExprNode:
        self._enter()
        try:
            left = self.parse_multiplicative()
            while self._cur().kind in (TokenKind.PLUS, TokenKind.MINUS):
                op = self._advance().value
                right = self.parse_multiplicative()
                self._bump_node()
                left = BinaryOpNode(op=op, left=left, right=right)
            return left
        finally:
            self._leave()

    def parse_multiplicative(self) -> ExprNode:
        self._enter()
        try:
            left = self.parse_unary()
            while True:
                kind = self._cur().kind
                if kind in (TokenKind.MUL, TokenKind.DIV):
                    op = self._advance().value
                    right = self.parse_unary()
                    self._bump_node()
                    left = BinaryOpNode(op=op, left=left, right=right)
                elif kind in _IMPLICIT_MUL_STARTS:
                    # Mixed fraction check: bare unsigned integer directly before \frac{int}{int}
                    if isinstance(left, IntNode) and kind == TokenKind.FRAC:
                        mixed = self._try_parse_mixed_fraction(left)
                        if mixed is not None:
                            left = mixed
                            continue
                    right = self.parse_power()
                    self._bump_node()
                    left = BinaryOpNode(op="*", left=left, right=right)
                else:
                    break
            return left
        finally:
            self._leave()

    def _try_parse_mixed_fraction(self, whole: IntNode) -> ExprNode | None:
        """Consume `\\frac{a}{b}` after a bare IntNode; return MixedFractionNode if pure integer fraction."""
        saved_pos = self.pos
        frac_node = self._parse_frac()
        if (
            isinstance(frac_node, BinaryOpNode)
            and frac_node.explicit_frac
            and isinstance(frac_node.left, IntNode)
            and isinstance(frac_node.right, IntNode)
        ):
            self._bump_node()
            return MixedFractionNode(
                whole=whole.value,
                num=frac_node.left.value,
                den=frac_node.right.value,
            )
        # Not a pure integer fraction (e.g. 2\frac{x}{3}): rewind and treat as implicit multiplication
        self.pos = saved_pos
        return None

    def parse_unary(self) -> ExprNode:
        self._enter()
        try:
            kind = self._cur().kind
            if kind == TokenKind.PLUS:
                self._advance()
                operand = self.parse_unary()
                self._bump_node()
                return UnaryOpNode(op="+", operand=operand)
            if kind == TokenKind.MINUS:
                self._advance()
                # Check for -2\frac{1}{2} so unary minus binds OUTSIDE the mixed fraction!
                if self._cur().kind == TokenKind.INT and self._peek().kind == TokenKind.FRAC:
                    whole_tok = self._advance()
                    self._bump_node()
                    whole_node = IntNode(value=int(whole_tok.value), raw=whole_tok.value)
                    mixed = self._try_parse_mixed_fraction(whole_node)
                    if mixed is not None:
                        self._bump_node()
                        return UnaryOpNode(op="-", operand=mixed)
                    # Fallback: parse_frac via rewind already happened, parse implicit mul
                    frac_node = self.parse_power()
                    self._bump_node()
                    return UnaryOpNode(
                        op="-",
                        operand=BinaryOpNode(op="*", left=whole_node, right=frac_node),
                    )
                operand = self.parse_unary()
                self._bump_node()
                return UnaryOpNode(op="-", operand=operand)
            if kind == TokenKind.PM:
                self._advance()
                operand = self.parse_unary()
                self._bump_node()
                return UnaryOpNode(op="pm", operand=operand)
            return self.parse_power()
        finally:
            self._leave()

    def parse_power(self) -> ExprNode:
        self._enter()
        try:
            base = self.parse_postfix()
            if self._cur().kind == TokenKind.POW:
                self._advance()
                exponent = self.parse_exponent()
                self._bump_node()
                return BinaryOpNode(op="^", left=base, right=exponent)
            return base
        finally:
            self._leave()

    def parse_exponent(self) -> ExprNode:
        """Parse right-hand side of `^` (right-associative, supports `-2`, `{1/2}`, `x^2`)."""
        self._enter()
        try:
            if self._cur().kind == TokenKind.MINUS:
                self._advance()
                operand = self.parse_exponent()
                self._bump_node()
                return UnaryOpNode(op="-", operand=operand)
            if self._cur().kind == TokenKind.PLUS:
                self._advance()
                operand = self.parse_exponent()
                self._bump_node()
                return UnaryOpNode(op="+", operand=operand)
            atom = self.parse_postfix()
            if self._cur().kind == TokenKind.POW:
                self._advance()
                right = self.parse_exponent()
                self._bump_node()
                return BinaryOpNode(op="^", left=atom, right=right)
            return atom
        finally:
            self._leave()

    def parse_postfix(self) -> ExprNode:
        node = self.parse_primary()
        while self._cur().kind == TokenKind.PERCENT:
            self._advance()
            self._bump_node()
            node = PercentNode(operand=node)
        return node

    def _parse_frac(self) -> ExprNode:
        self._expect(TokenKind.FRAC)
        num = self._parse_latex_arg()
        den = self._parse_latex_arg()
        self._bump_node()
        return BinaryOpNode(op="/", left=num, right=den, explicit_frac=True)

    def _parse_latex_arg(self) -> ExprNode:
        """Parse a LaTeX macro argument: `{expr}` or a single atomic token (e.g., `\\frac12`)."""
        if self._cur().kind == TokenKind.LBRACE:
            self._advance()
            inner = self.parse_additive()
            self._expect(TokenKind.RBRACE)
            return inner
        if self._cur().kind == TokenKind.LPAREN:
            self._advance()
            inner = self.parse_additive()
            self._expect(TokenKind.RPAREN)
            return inner
        # Compact TeX single-token argument: \frac12 or \sqrt2 or \sqrt x
        tok = self._cur()
        if tok.kind == TokenKind.INT and len(tok.value) > 1:
            # Handle compact `\frac12` -> split first digit? No, keep `\frac{1}{2}` or single-char `\frac1 2`
            return self.parse_primary()
        return self.parse_primary()

    def _parse_sqrt(self) -> ExprNode:
        self._expect(TokenKind.SQRT)
        index_node: ExprNode | None = None
        if self._cur().kind == TokenKind.LBRACKET:
            self._advance()
            index_node = self.parse_additive()
            self._expect(TokenKind.RBRACKET)
        arg = self._parse_latex_arg()
        self._bump_node()
        return FuncCallNode(name="sqrt", args=(arg,), index=index_node)

    def _parse_func_call(self) -> ExprNode:
        func_tok = self._advance()
        fname = func_tok.value
        base_node: ExprNode | None = None
        power_node: ExprNode | None = None

        # Optional base for \log_b(x)
        if fname == "log" and self._cur().kind == TokenKind.UNDERSCORE:
            self._advance()
            base_node = self._parse_latex_arg()

        # Optional exponent on function name: \sin^2(x), \cos^2 x, \ln^2 x
        if self._cur().kind == TokenKind.POW:
            self._advance()
            power_node = self.parse_exponent()

        # Optional base AFTER power (rare LaTeX `\log^2_3 x`)
        if fname == "log" and base_node is None and self._cur().kind == TokenKind.UNDERSCORE:
            self._advance()
            base_node = self._parse_latex_arg()

        # Parse argument(s)
        arg_tuple: tuple[ExprNode, ...]
        if self._cur().kind == TokenKind.LPAREN:
            self._advance()
            args: list[ExprNode] = [self.parse_additive()]
            while self._cur().kind == TokenKind.COMMA:
                self._advance()
                args.append(self.parse_additive())
            self._expect(TokenKind.RPAREN)
            # Support log(x, b) two-arg form
            if fname == "log" and base_node is None and len(args) == 2:
                arg_tuple = (args[0],)
                base_node = args[1]
            else:
                arg_tuple = tuple(args)
        elif self._cur().kind == TokenKind.LBRACE:
            self._advance()
            arg_tuple = (self.parse_additive(),)
            self._expect(TokenKind.RBRACE)
        else:
            # Implicit argument without parens: \sin x, \cos 2x, \log_2 8, \ln e^3
            arg_tuple = (self._parse_implicit_func_arg(),)

        self._bump_node()
        call: ExprNode = FuncCallNode(name=fname, args=arg_tuple, base=base_node)
        if power_node is not None:
            self._bump_node()
            call = BinaryOpNode(op="^", left=call, right=power_node)
        return call

    def _parse_implicit_func_arg(self) -> ExprNode:
        r"""Parse argument of `\sin 2x` or `\log_2 8`: stops at `+`, `-`, `=`, `,`, `;`, `)`."""
        self._enter()
        try:
            left = self.parse_unary()
            while self._cur().kind in _IMPLICIT_MUL_STARTS:
                # Don't swallow another standalone function after a completed term unless multiplying
                if self._cur().kind == TokenKind.FUNC:
                    break
                right = self.parse_power()
                self._bump_node()
                left = BinaryOpNode(op="*", left=left, right=right)
            return left
        finally:
            self._leave()

    def parse_primary(self) -> ExprNode:
        tok = self._cur()
        if tok.kind == TokenKind.INT:
            self._advance()
            self._bump_node()
            return IntNode(value=int(tok.value), raw=tok.value)

        if tok.kind == TokenKind.DECIMAL:
            self._advance()
            self._bump_node()
            return DecimalNode(raw=tok.value)

        if tok.kind == TokenKind.CONST:
            self._advance()
            self._bump_node()
            return ConstNode(name=tok.value)

        if tok.kind == TokenKind.UNIT:
            self._advance()
            self._bump_node()
            return SymbolNode(name=tok.value, is_unit=True)

        if tok.kind == TokenKind.IDENT:
            self._advance()
            name = tok.value
            # Support subscripted variable names: x_1, x_{12}, a_n
            if self._cur().kind == TokenKind.UNDERSCORE:
                self._advance()
                if self._cur().kind == TokenKind.LBRACE:
                    self._advance()
                    sub_parts: list[str] = []
                    while self._cur().kind not in (TokenKind.RBRACE, TokenKind.EOF):
                        sub_parts.append(self._advance().value)
                    self._expect(TokenKind.RBRACE)
                    name = f"{name}_{''.join(sub_parts)}"
                elif self._cur().kind in (TokenKind.INT, TokenKind.IDENT):
                    name = f"{name}_{self._advance().value}"
                else:
                    raise MathParseError(f"Invalid subscript at position {self._cur().pos}")
            self._bump_node()
            return SymbolNode(name=name)

        if tok.kind == TokenKind.FRAC:
            return self._parse_frac()

        if tok.kind == TokenKind.SQRT:
            return self._parse_sqrt()

        if tok.kind == TokenKind.FUNC:
            return self._parse_func_call()

        if tok.kind == TokenKind.LPAREN:
            self._advance()
            inner = self.parse_additive()
            self._expect(TokenKind.RPAREN)
            return inner

        if tok.kind == TokenKind.LBRACE:
            self._advance()
            inner = self.parse_additive()
            self._expect(TokenKind.RBRACE)
            return inner

        if tok.kind == TokenKind.PIPE:
            self._advance()
            inner = self.parse_additive()
            self._expect(TokenKind.PIPE)
            self._bump_node()
            return FuncCallNode(name="abs", args=(inner,))

        raise MathParseError(f"Unexpected token {tok.kind.value} ({tok.value!r}) at position {tok.pos}")


# ---------------------------------------------------------------------------
# High-Level Answer Parser Helpers (Intervals, Unions, Sets, Systems)
# ---------------------------------------------------------------------------


def _split_top_level(text: str, sep: str) -> list[str]:
    """Split text by `sep` only when outside (), [], {}."""
    parts: list[str] = []
    depth = 0
    buf: list[str] = []
    i = 0
    n = len(text)
    sep_len = len(sep)
    while i < n:
        ch = text[i]
        if ch in "([{":
            depth += 1
            buf.append(ch)
            i += 1
        elif ch in ")]}":
            depth = max(0, depth - 1)
            buf.append(ch)
            i += 1
        elif depth == 0 and text[i : i + sep_len] == sep:
            parts.append("".join(buf).strip())
            buf = []
            i += sep_len
        else:
            buf.append(ch)
            i += 1
    parts.append("".join(buf).strip())
    return parts


def _parse_single_interval(
    chunk: str, *, allowed_single_vars: frozenset[str] | None = None
) -> IntervalNode | None:
    """Parse `(a; b]`, `[a; b)`, `(-\\infty; 5]` or asymmetric `[a, b)`. Returns None if not an interval."""
    s = chunk.strip()
    if len(s) < 5:
        return None
    if s[0] not in "([":
        return None
    if s[-1] not in ")]":
        return None

    # Ensure outer brackets enclose the entire chunk (not `(1+2)+(3+4)`)
    depth = 0
    for idx, ch in enumerate(s):
        if ch in "([{":
            depth += 1
        elif ch in ")]}":
            depth -= 1
            if depth == 0 and idx < len(s) - 1:
                return None
    if depth != 0:
        return None

    inner = s[1:-1].strip()
    # Primary KZ/RU interval delimiter is `;`
    parts = _split_top_level(inner, ";")
    if len(parts) != 2:
        # Secondary: comma delimiter ONLY when asymmetric brackets `[a, b)` or comma+space `(1, 5)`
        if (s[0] != "(" or s[-1] != ")") or (", " in inner):
            comma_parts = _split_top_level(inner, ",")
            if len(comma_parts) == 2:
                parts = comma_parts
            else:
                return None
        else:
            return None

    left_str, right_str = parts
    if not left_str or not right_str:
        return None

    left_expr = parse_expression(left_str, allowed_single_vars=allowed_single_vars)
    right_expr = parse_expression(right_str, allowed_single_vars=allowed_single_vars)
    return IntervalNode(
        left=left_expr,
        right=right_expr,
        left_closed=(s[0] == "["),
        right_closed=(s[-1] == "]"),
    )


def parse_expression(
    raw: str,
    *,
    decimal_comma: bool = True,
    allowed_single_vars: frozenset[str] | None = None,
) -> ExprNode:
    """Parse a single mathematical expression into an ExprNode AST."""
    tokens = tokenize(raw, decimal_comma=decimal_comma, allowed_single_vars=allowed_single_vars)
    if tokens[0].kind == TokenKind.EOF:
        raise MathParseError("Empty expression")
    return _ExprParser(tokens).parse_full_expr()


def parse_answer(
    raw: str,
    *,
    allowed_single_vars: frozenset[str] | None = None,
) -> ParsedAnswer:
    """Parse any school-math answer (expression, equation, inequality, interval, set, system)."""
    s = preprocess_latex(raw)
    if not s:
        raise MathParseError("Empty answer")

    low_compact = re.sub(r"\s+", " ", s.lower()).strip()
    low_nospace = low_compact.replace(" ", "")
    if low_compact in _EMPTY_PHRASES or low_nospace in (r"\varnothing", r"\emptyset"):
        return SpecialSetNode(kind="empty")
    if low_nospace in _ALL_REALS_PHRASES and low_nospace != "r":
        return SpecialSetNode(kind="all_reals")

    # Normalize `x \in (1; 5)` or `x ∈ (-\infty; 2] \cup [5; +\infty)`
    var_in_match = _VAR_IN_SET_RE.match(s)
    if var_in_match:
        s = var_in_match.group(1).strip()
        low_in = s.lower().replace(" ", "")
        if low_in in (r"\varnothing", r"\emptyset"):
            return SpecialSetNode(kind="empty")
        if low_in in (r"\mathbb{r}", "r"):
            return SpecialSetNode(kind="all_reals")

    # 1. LaTeX \begin{cases}...\end{cases} system
    cases_match = _CASES_RE.match(s)
    if cases_match:
        body = cases_match.group(1).strip()
        raw_rows = re.split(r"\\\\|;", body)
        rows = [row.strip() for row in raw_rows if row.strip()]
        if not rows:
            raise MathParseError("Empty cases block")
        relations: list[RelationChainNode] = []
        for row in rows:
            toks = tokenize(row, allowed_single_vars=allowed_single_vars)
            parsed = _ExprParser(toks).parse_relation_or_expr()
            if not isinstance(parsed, RelationChainNode):
                raise MathParseError("Expected relation inside system cases")
            relations.append(parsed)
        return SystemNode(relations=tuple(relations))

    # 2. Interval union separated by \cup
    if r"\cup" in s:
        union_parts = _split_top_level(s, r"\cup")
        if len(union_parts) >= 2:
            intervals: list[IntervalNode] = []
            for part in union_parts:
                iv = _parse_single_interval(part, allowed_single_vars=allowed_single_vars)
                if iv is None:
                    raise MathParseError(f"Invalid interval in union: {part!r}")
                intervals.append(iv)
            return IntervalUnionNode(intervals=tuple(intervals))

    # 3. Single interval: (a; b), [a; b], (-oo; 5], etc.
    single_iv = _parse_single_interval(s, allowed_single_vars=allowed_single_vars)
    if single_iv is not None:
        return single_iv

    # 4. Explicit set literal \{a; b\} or {a; b} (must have >= 2 elements or explicit \{ \})
    if (s.startswith(r"\{") and s.endswith(r"\}")) or (s.startswith("{") and s.endswith("}")):
        explicit_set = s.startswith(r"\{")
        inner = s[2:-2].strip() if explicit_set else s[1:-1].strip()
        if explicit_set and not inner:
            return SpecialSetNode(kind="empty")
        semi_parts = _split_top_level(inner, ";")
        if len(semi_parts) >= 2 or (explicit_set and len(semi_parts) >= 1):
            elems = tuple(
                parse_expression(p, allowed_single_vars=allowed_single_vars) for p in semi_parts if p
            )
            if elems:
                return SetLiteralNode(elements=elems)

    # 5. Semicolon-separated list of relations (system) or values (solution set)
    semi_top = _split_top_level(s, ";")
    if len(semi_top) >= 2:
        parsed_parts: list[ExprNode | RelationChainNode] = []
        for part in semi_top:
            if not part:
                raise MathParseError("Empty semicolon-separated part")
            toks = tokenize(part, allowed_single_vars=allowed_single_vars)
            parsed_parts.append(_ExprParser(toks).parse_relation_or_expr())
        if all(isinstance(p, RelationChainNode) for p in parsed_parts):
            return SystemNode(relations=tuple(p for p in parsed_parts if isinstance(p, RelationChainNode)))
        if all(isinstance(p, ExprNode) for p in parsed_parts):
            return SetLiteralNode(elements=tuple(p for p in parsed_parts if isinstance(p, ExprNode)))
        raise MathParseError("Cannot mix expressions and relations in semicolon list")

    # 6. Single relation (equation / single or chained inequality) or expression
    tokens = tokenize(s, allowed_single_vars=allowed_single_vars)
    if tokens[0].kind == TokenKind.EOF:
        raise MathParseError("Empty answer")
    return _ExprParser(tokens).parse_relation_or_expr()


def extract_single_letter_vars(raw: str) -> frozenset[str]:
    """Collect single-letter alphabetic variables from an expression for safe peer disambiguation."""
    try:
        tokens = tokenize(raw)
    except MathParseError:
        return frozenset()
    return frozenset(
        tok.value
        for tok in tokens
        if tok.kind == TokenKind.IDENT and len(tok.value) == 1 and tok.value.isascii()
    )

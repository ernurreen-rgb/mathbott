"""Deterministic LaTeX / Unicode preprocessor and lexer for Math Engine 2.0."""

from __future__ import annotations

import re

from utils.math_engine.types import (
    MAX_EXPRESSION_LENGTH,
    MAX_TOKENS,
    MathParseError,
    Token,
    TokenKind,
)

# Canonical function names supported in school math (Kazakhstan / CIS + standard LaTeX)
FUNC_ALIASES: dict[str, str] = {
    "sin": "sin",
    "cos": "cos",
    "tan": "tan",
    "tg": "tan",
    "cot": "cot",
    "ctg": "cot",
    "sec": "sec",
    "csc": "csc",
    "cosec": "csc",
    "arcsin": "arcsin",
    "arccos": "arccos",
    "arctan": "arctan",
    "arctg": "arctan",
    "arccot": "arccot",
    "arcctg": "arccot",
    "sinh": "sinh",
    "cosh": "cosh",
    "tanh": "tanh",
    "th": "tanh",
    "sh": "sinh",
    "ch": "cosh",
    "ln": "ln",
    "lg": "lg",
    "log": "log",
    "exp": "exp",
    "sqrt": "sqrt",
    "abs": "abs",
}

# Multi-letter SI units / currency units that MUST NEVER be split into variables (e.g. 5mm != 5*m^2)
SI_UNITS: frozenset[str] = frozenset(
    {
        "mm",
        "cm",
        "dm",
        "km",
        "mg",
        "kg",
        "ml",
        "ms",
        "ha",
        "hz",
        "pa",
        "kw",
        "mw",
        "min",
        "hr",
        "kzt",
        "мм",
        "см",
        "дм",
        "км",
        "мг",
        "кг",
        "мл",
        "мс",
        "га",
        "гц",
        "па",
        "квт",
        "мвт",
        "сек",
        "мин",
        "сағ",
        "час",
        "тг",
        "град",
    }
)

# Short 2-letter natural-language words that must never be split into variable products
NON_VAR_TWO_LETTER_WORDS: frozenset[str] = frozenset(
    {
        "no",
        "on",
        "in",
        "is",
        "it",
        "to",
        "or",
        "of",
        "an",
        "as",
        "at",
        "by",
        "do",
        "go",
        "if",
        "so",
        "up",
        "us",
        "we",
        "he",
        "me",
        "my",
        "ok",
        "да",
        "не",
        "иә",
        "ия",
    }
)

# Single-letter common algebra variables for safe 2-letter implicit products like `xy`, `ab`
ALGEBRA_VARS: frozenset[str] = frozenset("abcdefghijklmnopqrstuvwxyz")

# 3-letter algebraic monomials commonly written without explicit `*`
SAFE_THREE_LETTER_MONOMIALS: frozenset[str] = frozenset(
    {
        "xyz",
        "xzy",
        "yxz",
        "yzx",
        "zxy",
        "zyx",
        "abc",
        "acb",
        "bac",
        "bca",
        "cab",
        "cba",
        "abh",
        "ahb",
        "bah",
        "bha",
        "hab",
        "hba",
    }
)

_LATEX_WRAPPER_RE = re.compile(r"\\(?:text|mathrm|mathbf|mathit|operatorname|rm|bf)\s*\{([^{}]*)\}")
_THOUSAND_GROUP_RE = re.compile(r"(?<![A-Za-zА-Яа-яЁё0-9.,])(\d{1,3}(?:[ \u00a0\u202f]\d{3})+)(?![0-9])")
_LATEX_SPACE_RE = re.compile(r"(?<!\\)\\(?:,|;|!|:|quad|qquad| )")
_DEC_BRACE_COMMA_RE = re.compile(r"(\d)\{,\}(\d)")
_DISPLAY_CMD_RE = re.compile(
    r"\\(?:displaystyle|textstyle|scriptstyle|scriptscriptstyle|left|right|big|Big|bigg|Bigg)\b"
)
_DEGREE_CMD_RE = re.compile(r"\^\s*\{\s*\\circ\s*\}|\^\s*\\circ|°")

# LaTeX commands mapped to tokens directly
_CMD_RELATIONS: dict[str, str] = {
    "le": "<=",
    "leq": "<=",
    "leqslant": "<=",
    "ge": ">=",
    "geq": ">=",
    "geqslant": ">=",
    "ne": "!=",
    "neq": "!=",
}


def preprocess_latex(raw: str) -> str:
    """Normalize cosmetic LaTeX formatting and Unicode math glyphs safely."""
    if not isinstance(raw, str):
        raise MathParseError("Expression must be a string")
    if len(raw) > MAX_EXPRESSION_LENGTH:
        raise MathParseError(f"Expression exceeds max length ({MAX_EXPRESSION_LENGTH})")

    s = raw.strip()
    if not s:
        return ""

    # Strip outer math delimiters ($...$, $$...$$, \(...\), \[...\])
    if s.startswith("$$") and s.endswith("$$") and len(s) >= 4:
        s = s[2:-2].strip()
    elif s.startswith("$") and s.endswith("$") and len(s) >= 2:
        s = s[1:-1].strip()
    elif (s.startswith(r"\(") and s.endswith(r"\)") and len(s) >= 4) or (
        s.startswith(r"\[") and s.endswith(r"\]") and len(s) >= 4
    ):
        s = s[2:-2].strip()

    # Replace LaTeX brace-comma decimals: 5{,}0 -> 5.0
    s = _DEC_BRACE_COMMA_RE.sub(r"\1.\2", s)

    # Unwrap \text{...}, \mathrm{...}, etc. (bounded iterations)
    for _ in range(4):
        new_s = _LATEX_WRAPPER_RE.sub(r"\1", s)
        if new_s == s:
            break
        s = new_s

    # Replace LaTeX explicit spacing commands with plain spaces
    s = _LATEX_SPACE_RE.sub(" ", s)

    # Remove sizing / style commands (\left, \right, \displaystyle, etc.)
    s = _DISPLAY_CMD_RE.sub(" ", s)

    # Normalize Unicode operators & symbols
    unicode_map = {
        "\u2212": "-",  # minus sign −
        "\u2013": "-",  # en dash –
        "\u2014": "-",  # em dash —
        "\u00d7": "*",  # ×
        "\u00b7": "*",  # ·
        "\u22c5": "*",  # ⋅
        "\u00f7": "/",  # ÷
        "\u2264": "<=",  # ≤
        "\u2265": ">=",  # ≥
        "\u2260": "!=",  # ≠
        "\u221e": r" \infty ",  # ∞
        "\u03c0": r" \pi ",  # π
        "\u222a": r" \cup ",  # ∪
        "\u00b1": r" \pm ",  # ±
        "\u221a": r" \sqrt ",  # √
        "\u2205": r" \varnothing ",  # ∅
        "\u00b2": "^2",  # ²
        "\u00b3": "^3",  # ³
        "\u00a0": " ",  # nbsp
        "\u202f": " ",  # narrow nbsp
        "\u2009": " ",  # thin space
        "\u200b": "",  # zero-width space
    }
    for src, dst in unicode_map.items():
        if src in s:
            s = s.replace(src, dst)

    # Strip degree symbol if attached to numbers (optional cosmetic, e.g., 90^\circ -> 90)
    # Wait: keep degrees distinguishable only if explicitly needed; in UNT angle answers `90°` == `90`.
    s = _DEGREE_CMD_RE.sub("", s)

    # Collapse thousand-grouped integers like `1 000` or `1 000 000` -> `1000`, `1000000`
    s = _THOUSAND_GROUP_RE.sub(lambda m: m.group(1).replace(" ", ""), s)

    return s.strip()


def _should_split_identifier(
    ident: str,
    *,
    has_math_context: bool,
    allowed_single_vars: frozenset[str] | None,
) -> bool:
    """Decide whether an alphabetic identifier should be split into implicit variable products.

    Prevents word-anagram false positives (ten != net, cat != act, east != seat)
    and protects SI units (5mm != 5m^2, 10cm != 10mc), while preserving real algebra
    like `xy`, `ab`, `2ab`, `(2x^2 - 2xy)/(xy - x^2)`, and `xyz`.
    """
    low = ident.lower()
    if len(ident) <= 1:
        return False
    if low in SI_UNITS or low in NON_VAR_TWO_LETTER_WORDS or low in FUNC_ALIASES:
        return False
    if not ident.isascii():
        return False

    # If caller tells us the peer expression uses single-letter variables covering every char here
    if allowed_single_vars and len(ident) <= 4 and all(ch in allowed_single_vars for ch in ident):
        return True

    # Two-letter ASCII algebraic pairs like `xy`, `ab`, `mn`, `ax`, `kx`, `pq`
    if len(ident) == 2 and all(ch in ALGEBRA_VARS for ch in low):
        return True

    # Standard 3-letter monomial permutations like `xyz`, `abc`
    if len(ident) == 3 and low in SAFE_THREE_LETTER_MONOMIALS:
        return True

    # Explicitly do NOT split arbitrary >=3 letter English words (ten, net, cat, act, east, seat)
    _ = has_math_context
    return False


def tokenize(
    raw: str,
    *,
    decimal_comma: bool = True,
    allowed_single_vars: frozenset[str] | None = None,
) -> list[Token]:
    """Tokenize a preprocessed math expression into a bounded list of Tokens."""
    s = preprocess_latex(raw)
    if not s:
        return [Token(TokenKind.EOF, "", 0)]

    has_math_context = any(ch in s for ch in "+-*/^=<>()[]{}\\0123456789")
    tokens: list[Token] = []
    i = 0
    n = len(s)

    def _emit(kind: TokenKind, value: str, pos: int) -> None:
        if len(tokens) >= MAX_TOKENS:
            raise MathParseError(f"Expression exceeds max tokens ({MAX_TOKENS})")
        tokens.append(Token(kind, value, pos))

    while i < n:
        ch = s[i]
        if ch.isspace():
            i += 1
            continue

        # LaTeX commands (\frac, \sqrt, \sin, \cdot, \le, \infty, \pi, \cup, \pm, \%, etc.)
        if ch == "\\":
            start = i
            i += 1
            if i < n and s[i] in "%{}|":
                sym = s[i]
                i += 1
                if sym == "%":
                    _emit(TokenKind.PERCENT, "%", start)
                elif sym == "{":
                    _emit(TokenKind.LBRACE, "{", start)
                elif sym == "}":
                    _emit(TokenKind.RBRACE, "}", start)
                elif sym == "|":
                    _emit(TokenKind.PIPE, "|", start)
                continue

            cmd_start = i
            while i < n and s[i].isalpha():
                i += 1
            cmd = s[cmd_start:i]
            if not cmd:
                raise MathParseError(f"Unexpected backslash at position {start}")

            if cmd in ("frac", "dfrac", "tfrac", "cfrac"):
                _emit(TokenKind.FRAC, "frac", start)
            elif cmd == "sqrt":
                _emit(TokenKind.SQRT, "sqrt", start)
            elif cmd in ("cdot", "times", "ast"):
                _emit(TokenKind.MUL, "*", start)
            elif cmd == "div":
                _emit(TokenKind.DIV, "/", start)
            elif cmd == "pm":
                _emit(TokenKind.PM, "+-", start)
            elif cmd in ("cup", "bigcup"):
                _emit(TokenKind.UNION, "cup", start)
            elif cmd in _CMD_RELATIONS:
                _emit(TokenKind.REL, _CMD_RELATIONS[cmd], start)
            elif cmd == "pi":
                _emit(TokenKind.CONST, "pi", start)
            elif cmd == "infty":
                _emit(TokenKind.CONST, "infty", start)
            elif cmd in ("varnothing", "emptyset"):
                _emit(TokenKind.CONST, "empty", start)
            elif cmd == "mathbb":
                # Consume {R} -> all_reals
                while i < n and s[i].isspace():
                    i += 1
                if i < n and s[i] == "{":
                    end_brace = s.find("}", i + 1)
                    if end_brace == -1:
                        raise MathParseError("Unclosed \\mathbb{...}")
                    inner = s[i + 1 : end_brace].strip()
                    i = end_brace + 1
                    if inner == "R":
                        _emit(TokenKind.CONST, "all_reals", start)
                    else:
                        _emit(TokenKind.IDENT, f"mathbb_{inner}", start)
                else:
                    _emit(TokenKind.IDENT, "mathbb", start)
            elif cmd in FUNC_ALIASES:
                _emit(TokenKind.FUNC, FUNC_ALIASES[cmd], start)
            elif cmd == "mid":
                _emit(TokenKind.PIPE, "|", start)
            elif cmd == "colon":
                _emit(TokenKind.DIV, "/", start)
            else:
                raise MathParseError(f"Unsupported LaTeX command '\\{cmd}' at position {start}")
            continue

        # Numbers (ASCII integers and decimals; supports comma decimal `0,5` when enabled)
        if (ch.isascii() and ch.isdigit()) or (
            ch == "." and i + 1 < n and s[i + 1].isascii() and s[i + 1].isdigit()
        ):
            start = i
            while i < n and s[i].isascii() and s[i].isdigit():
                i += 1
            is_dec = False
            if i < n and s[i] == "." and (i + 1 < n and s[i + 1].isascii() and s[i + 1].isdigit()):
                is_dec = True
                i += 1
                while i < n and s[i].isascii() and s[i].isdigit():
                    i += 1
            elif (
                decimal_comma
                and i < n
                and s[i] == ","
                and (i + 1 < n and s[i + 1].isascii() and s[i + 1].isdigit())
            ):
                # Check there's no space around comma (already true since s[i+1].isdigit())
                is_dec = True
                i += 1
                while i < n and s[i].isascii() and s[i].isdigit():
                    i += 1
            raw_num = s[start:i].replace(",", ".")
            if is_dec:
                _emit(TokenKind.DECIMAL, raw_num, start)
            else:
                _emit(TokenKind.INT, raw_num, start)
            continue

        # Identifiers / functions / constants / SI units
        if ch.isalpha():
            start = i
            while i < n and s[i].isalpha():
                i += 1
            ident = s[start:i]
            low = ident.lower()

            if low == "pi":
                _emit(TokenKind.CONST, "pi", start)
            elif low in ("inf", "infty", "infinity"):
                _emit(TokenKind.CONST, "infty", start)
            elif low in FUNC_ALIASES:
                _emit(TokenKind.FUNC, FUNC_ALIASES[low], start)
            elif low in SI_UNITS:
                _emit(TokenKind.UNIT, low, start)
            elif _should_split_identifier(
                ident, has_math_context=has_math_context, allowed_single_vars=allowed_single_vars
            ):
                for offset, letter in enumerate(ident):
                    _emit(TokenKind.IDENT, letter, start + offset)
            else:
                _emit(TokenKind.IDENT, ident, start)
            continue

        # Two-char relations and operators
        two = s[i : i + 2]
        if two in ("<=", ">=", "!="):
            _emit(TokenKind.REL, two, i)
            i += 2
            continue
        if two == "+-":
            _emit(TokenKind.PM, "+-", i)
            i += 2
            continue
        if two == "**":
            _emit(TokenKind.POW, "^", i)
            i += 2
            continue

        # Single-char operators & delimiters
        single_map: dict[str, TokenKind] = {
            "+": TokenKind.PLUS,
            "-": TokenKind.MINUS,
            "*": TokenKind.MUL,
            "/": TokenKind.DIV,
            ":": TokenKind.DIV,
            "^": TokenKind.POW,
            "%": TokenKind.PERCENT,
            "(": TokenKind.LPAREN,
            ")": TokenKind.RPAREN,
            "[": TokenKind.LBRACKET,
            "]": TokenKind.RBRACKET,
            "{": TokenKind.LBRACE,
            "}": TokenKind.RBRACE,
            "|": TokenKind.PIPE,
            ",": TokenKind.COMMA,
            ";": TokenKind.SEMI,
            "_": TokenKind.UNDERSCORE,
            "=": TokenKind.REL,
            "<": TokenKind.REL,
            ">": TokenKind.REL,
        }
        kind = single_map.get(ch)
        if kind is not None:
            _emit(kind, ch, i)
            i += 1
            continue

        raise MathParseError(f"Unexpected character {ch!r} at position {i}")

    _emit(TokenKind.EOF, "", n)
    return tokens

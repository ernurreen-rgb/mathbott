"""
Validation utilities
"""
import ast
import json
import re
from decimal import Decimal, InvalidOperation
from fractions import Fraction
from math import isqrt
from typing import Any, List, Optional

from utils.math_algebra import _replace_latex_fractions, looks_like_comma_collection
from utils.math_equivalence import (
    canonicalize_algebraic_expression,
    canonicalize_interval_set,
    canonicalize_math_statement,
)
from utils.math_engine import are_written_answers_equivalent, has_word_or_unit_conflict
from utils.math_final_form import matches_key_form

MCQ_ANSWER_LABELS = tuple("ABCDEFGH")
MAX_MCQ_CORRECT_OPTIONS = 3
ANSWER_MODES = {"choices", "written"}
ANSWER_MODE_SWITCH_QUESTION_TYPES = {"mcq", "mcq6", "context", "select"}
MAX_ACCEPTED_ANSWERS = 20

_MATH_CHAR_TRANSLATION = str.maketrans({
    "\u2212": "-",
    "\u2013": "-",
    "\u2014": "-",
    "\ufe63": "-",
    "\uff0d": "-",
})

_MAX_NUMERIC_EXPRESSION_LENGTH = 256
_MAX_NUMERIC_AST_NODES = 64
_MAX_NUMERIC_EXPONENT = 100
_MAX_NUMERIC_ROOT_DEGREE = 20
_MAX_NUMERIC_BITS = 4096


def _unwrap_text_wrapper(value: str) -> str:
    current = value
    while True:
        match = re.fullmatch(r"\\text\{([^{}]*)\}", current)
        if not match:
            return current
        current = match.group(1).strip()


def validate_email(email: str) -> str:
    """Validate email format"""
    email_pattern = r"^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$"
    if not re.match(email_pattern, email):
        raise ValueError("Invalid email format")
    return email.strip().lower()


def validate_string_length(value: str, min_length: int = 1, max_length: int = 10000, field_name: str = "field") -> str:
    """Validate string length"""
    if not value:
        if min_length > 0:
            raise ValueError(f"{field_name} must be at least {min_length} characters")
        return ""
    value = value.strip()
    if len(value) < min_length:
        raise ValueError(f"{field_name} must be at least {min_length} characters")
    if len(value) > max_length:
        raise ValueError(f"{field_name} must be at most {max_length} characters")
    return value


def sanitize_html(text: str) -> str:
    """Remove HTML tags and script content from text"""
    # Remove script tags and their content
    text = re.sub(r"<script[^>]*>.*?</script>", "", text, flags=re.DOTALL | re.IGNORECASE)
    # Remove all other HTML tags
    text = re.sub(r"<[^>]+>", "", text)
    return text


def normalize_answer_mode(raw_value: Any, question_type: Any) -> str:
    """Return the effective UI answer mode for a task.

    Only tasks that already have answer options can be switched. Other task
    types retain their natural interaction regardless of stored legacy data.
    """
    qt = str(question_type or "input").strip().lower()
    if qt == "input":
        return "written"
    if qt not in ANSWER_MODE_SWITCH_QUESTION_TYPES:
        return "choices"
    value = str(raw_value or "choices").strip().lower()
    return value if value in ANSWER_MODES else "choices"


def normalize_accepted_answers(raw_value: Any) -> List[str]:
    """Validate and normalize additional accepted answers stored as JSON."""
    if raw_value is None or raw_value == "":
        return []
    parsed = raw_value
    if isinstance(raw_value, str):
        try:
            parsed = json.loads(raw_value)
        except Exception as exc:
            raise ValueError("accepted_answers must be a JSON array") from exc
    if not isinstance(parsed, list):
        raise ValueError("accepted_answers must be an array")
    if len(parsed) > MAX_ACCEPTED_ANSWERS:
        raise ValueError(f"accepted_answers must contain at most {MAX_ACCEPTED_ANSWERS} items")

    normalized: List[str] = []
    seen: set[str] = set()
    for item in parsed:
        if not isinstance(item, str):
            raise ValueError("accepted_answers items must be strings")
        answer = item.strip()
        if not answer:
            continue
        if len(answer) > 10000:
            raise ValueError("accepted_answers items must be at most 10000 characters")
        if answer in seen:
            continue
        seen.add(answer)
        normalized.append(answer)
    return normalized


def _normalize_freeform_answer(value: str) -> str:
    trimmed = _unwrap_text_wrapper((value or "").translate(_MATH_CHAR_TRANSLATION).strip())
    # Preserve case for LaTeX-like answers (commands/superscripts/subscripts/groups).
    if re.search(r"[\\\\^_{}]", trimmed):
        return trimmed
    return trimmed.lower()


def parse_mcq_answer_labels(raw_answer: Any) -> List[str]:
    if raw_answer is None:
        return []

    if isinstance(raw_answer, list):
        values = raw_answer
    elif isinstance(raw_answer, str):
        text = raw_answer.strip()
        if not text:
            return []
        try:
            parsed = json.loads(text)
            values = parsed if isinstance(parsed, list) else [parsed]
        except Exception:
            if re.search(r"[,;|]", text):
                values = re.split(r"[,;|]", text)
            elif re.fullmatch(r"[A-Ha-h](?:\s+[A-Ha-h]){1,7}", text):
                values = re.split(r"\s+", text)
            else:
                values = [text]
    else:
        values = [raw_answer]

    labels: List[str] = []
    seen: set[str] = set()
    for item in values:
        label = str(item or "").strip().upper()
        if not label or label in seen:
            continue
        seen.add(label)
        labels.append(label)
    return labels


def serialize_mcq_answer_labels(raw_answer: Any) -> str:
    labels = parse_mcq_answer_labels(raw_answer)
    if not labels:
        return ""
    if len(labels) == 1:
        return labels[0]
    return json.dumps(labels, ensure_ascii=False)


def get_mcq_answer_count(raw_answer: Any) -> int:
    labels = parse_mcq_answer_labels(raw_answer)
    if not labels:
        return 1
    return min(len(labels), MAX_MCQ_CORRECT_OPTIONS)


def _parse_task_options(task: dict) -> List[dict]:
    raw_options = task.get("options")
    if isinstance(raw_options, str):
        try:
            raw_options = json.loads(raw_options)
        except Exception:
            return []
    if not isinstance(raw_options, list):
        return []
    return [item for item in raw_options if isinstance(item, dict)]


def _parse_written_answer_slots(raw_answer: Any, *, expected_slots: Optional[int] = None) -> List[str]:
    if isinstance(raw_answer, list):
        return [("" if item is None else str(item)).strip() for item in raw_answer]
    text = "" if raw_answer is None else str(raw_answer).strip()
    if not text:
        return []
    try:
        parsed = json.loads(text)
        if isinstance(parsed, list):
            if expected_slots == 1 and (len(parsed) != 1 or not all(isinstance(item, str) for item in parsed)):
                return [text]
            return [("" if item is None else str(item)).strip() for item in parsed]
    except Exception:
        pass
    return [text]


def _prepare_written_math_text(value: str) -> str:
    """Notation-only cleanup shared by the value and the form comparison."""
    normalized = _normalize_freeform_answer(value)
    previous = None
    while previous != normalized:
        previous = normalized
        normalized = re.sub(r"\\text\{([^{}]*)\}", r"\1", normalized)
    normalized = normalized.replace(r"\left", "").replace(r"\right", "")
    normalized = normalized.replace(r"\dfrac", r"\frac").replace(r"\tfrac", r"\frac")
    normalized = normalized.replace("{,}", ",")
    normalized = re.sub(r"\\[,;:! ]", "", normalized)
    # Preserve command boundary when a Greek symbol is followed by whitespace and another identifier (e.g. "2\pi r").
    return re.sub(
        r"\\(alpha|beta|delta|gamma|lambda|mu|omega|phi|pi|rho|sigma|theta|varphi)\s+(?=[A-Za-z])",
        r"\\\1\\cdot ",
        normalized,
    )


def _same_written_form(answer: Any, key: Any) -> bool:
    """An answer equal to the key in value must also be written in its form: "88+22" is the
    task's condition, not the answer 110 (see utils/math_final_form.py)."""
    answer_text = re.sub(r"\s+", "", _prepare_written_math_text("" if answer is None else str(answer)))
    key_text = re.sub(r"\s+", "", _prepare_written_math_text("" if key is None else str(key)))
    return matches_key_form(answer_text, key_text) is not False


def _normalize_written_math_answer(value: str) -> str:
    normalized = _prepare_written_math_text(value)
    interval_set = canonicalize_interval_set(normalized)
    mathematical_statement = canonicalize_math_statement(normalized)
    is_comma_collection = looks_like_comma_collection(normalized)
    compact = re.sub(r"\s+", "", normalized)
    if not is_comma_collection:
        numeric_value = _parse_exact_numeric_expression(compact)
        if numeric_value is not None:
            if numeric_value.denominator == 1:
                return str(numeric_value.numerator)
            return f"{numeric_value.numerator}/{numeric_value.denominator}"
    if mathematical_statement is not None:
        return mathematical_statement
    if interval_set is not None:
        return interval_set
    if is_comma_collection:
        return compact
    return canonicalize_algebraic_expression(compact) or compact


def _read_latex_group(value: str, start: int, opening: str = "{", closing: str = "}") -> Optional[tuple[str, int]]:
    if start >= len(value) or value[start] != opening:
        return None
    depth = 0
    for index in range(start, len(value)):
        char = value[index]
        if char == opening:
            depth += 1
        elif char == closing:
            depth -= 1
            if depth == 0:
                return value[start + 1:index], index + 1
    return None


def _replace_latex_roots(value: str) -> Optional[str]:
    output: List[str] = []
    cursor = 0
    while cursor < len(value):
        if not value.startswith(r"\sqrt", cursor):
            output.append(value[cursor])
            cursor += 1
            continue

        argument_start = cursor + len(r"\sqrt")
        degree = "2"
        if argument_start < len(value) and value[argument_start] == "[":
            degree_group = _read_latex_group(value, argument_start, "[", "]")
            if degree_group is None:
                return None
            degree, argument_start = degree_group
        radicand_group = _read_latex_group(value, argument_start)
        if radicand_group is None:
            return None
        radicand, after_radicand = radicand_group
        normalized_radicand = _replace_latex_fractions(radicand)
        if normalized_radicand is None:
            return None
        normalized_radicand = _replace_latex_roots(normalized_radicand)
        if normalized_radicand is None:
            return None
        output.append(f"root(({normalized_radicand}),({degree}))")
        cursor = after_radicand
    return "".join(output)


def _integer_nth_root_exact(value: int, degree: int) -> Optional[int]:
    if value < 0 or degree < 1:
        return None
    if value in {0, 1} or degree == 1:
        return value
    if degree == 2:
        result = isqrt(value)
        return result if result * result == value else None

    low, high = 0, 1 << ((value.bit_length() + degree - 1) // degree)
    while low <= high:
        middle = (low + high) // 2
        powered = middle ** degree
        if powered == value:
            return middle
        if powered < value:
            low = middle + 1
        else:
            high = middle - 1
    return None


def _ensure_safe_fraction(value: Fraction) -> Fraction:
    if value.numerator.bit_length() > _MAX_NUMERIC_BITS or value.denominator.bit_length() > _MAX_NUMERIC_BITS:
        raise ValueError("numeric expression is too large")
    return value


def _fraction_from_numeric_literal(literal: str) -> Fraction:
    try:
        decimal_value = Decimal(literal)
    except InvalidOperation as exc:
        raise ValueError("invalid number") from exc
    if not decimal_value.is_finite() or abs(decimal_value.adjusted()) > 1000:
        raise ValueError("number is too large")
    return _ensure_safe_fraction(Fraction(decimal_value))


def _evaluate_numeric_ast(node: ast.AST, source: str) -> Fraction:
    if isinstance(node, ast.Expression):
        return _evaluate_numeric_ast(node.body, source)
    if isinstance(node, ast.Constant) and type(node.value) in {int, float}:
        literal = ast.get_source_segment(source, node)
        if not literal:
            raise ValueError("invalid number")
        return _fraction_from_numeric_literal(literal)
    if isinstance(node, ast.UnaryOp) and isinstance(node.op, (ast.UAdd, ast.USub)):
        value = _evaluate_numeric_ast(node.operand, source)
        return value if isinstance(node.op, ast.UAdd) else -value
    if isinstance(node, ast.BinOp):
        left = _evaluate_numeric_ast(node.left, source)
        right = _evaluate_numeric_ast(node.right, source)
        if isinstance(node.op, ast.Add):
            return _ensure_safe_fraction(left + right)
        if isinstance(node.op, ast.Sub):
            return _ensure_safe_fraction(left - right)
        if isinstance(node.op, ast.Mult):
            return _ensure_safe_fraction(left * right)
        if isinstance(node.op, ast.Div):
            if right == 0:
                raise ValueError("division by zero")
            return _ensure_safe_fraction(left / right)
        if isinstance(node.op, ast.Pow):
            if right.denominator != 1 or abs(right.numerator) > _MAX_NUMERIC_EXPONENT:
                raise ValueError("unsupported exponent")
            if left == 0 and right.numerator < 0:
                raise ValueError("division by zero")
            exp_abs = abs(right.numerator)
            if exp_abs > 1:
                max_bits = max(left.numerator.bit_length(), left.denominator.bit_length())
                if max_bits * exp_abs > _MAX_NUMERIC_BITS + 64:
                    raise ValueError("numeric expression is too large")
            return _ensure_safe_fraction(left ** right.numerator)
        raise ValueError("unsupported numeric operator")
    if (
        isinstance(node, ast.Call)
        and isinstance(node.func, ast.Name)
        and node.func.id == "mixfrac"
        and len(node.args) == 3
        and not node.keywords
    ):
        parts = []
        for arg in node.args:
            if not (isinstance(arg, ast.Constant) and type(arg.value) is int):
                raise ValueError("invalid mixed fraction")
            parts.append(arg.value)
        whole, num, den = parts
        if whole < 0 or num <= 0 or den <= 0:
            raise ValueError("invalid mixed fraction")
        return _ensure_safe_fraction(Fraction(whole) + Fraction(num, den))
    if (
        isinstance(node, ast.Call)
        and isinstance(node.func, ast.Name)
        and node.func.id == "root"
        and len(node.args) == 2
        and not node.keywords
    ):
        radicand = _evaluate_numeric_ast(node.args[0], source)
        degree_value = _evaluate_numeric_ast(node.args[1], source)
        if degree_value.denominator != 1:
            raise ValueError("root degree must be an integer")
        degree = degree_value.numerator
        if degree < 2 or degree > _MAX_NUMERIC_ROOT_DEGREE:
            raise ValueError("unsupported root degree")
        negative = radicand < 0
        if negative and degree % 2 == 0:
            raise ValueError("even root of a negative number")
        numerator_root = _integer_nth_root_exact(abs(radicand.numerator), degree)
        denominator_root = _integer_nth_root_exact(radicand.denominator, degree)
        if numerator_root is None or denominator_root is None:
            raise ValueError("irrational root")
        if negative:
            numerator_root = -numerator_root
        return _ensure_safe_fraction(Fraction(numerator_root, denominator_root))
    raise ValueError("unsupported numeric expression")


def _parse_exact_numeric_expression(value: str) -> Optional[Fraction]:
    """Parse a small, safe numeric expression and return its exact value.

    This deliberately supports only arithmetic emitted by the math keyboard.
    Unknown commands, variables and irrational roots fall back to strict text
    comparison instead of being guessed approximately.
    """
    if not value or len(value) > _MAX_NUMERIC_EXPRESSION_LENGTH:
        return None
    if looks_like_comma_collection(value) or "mixfrac" in value.lower():
        return None

    expression = value.translate(_MATH_CHAR_TRANSLATION)
    expression = expression.replace(r"\cdot", "*").replace(r"\times", "*").replace(r"\div", "/")
    expression = expression.replace("×", "*").replace("·", "*").replace("÷", "/")
    expression = re.sub(r"(?<=\d),(?=\d)", ".", expression)

    expression = _replace_latex_fractions(expression)
    if expression is None:
        return None
    expression = _replace_latex_roots(expression)
    if expression is None:
        return None
    # Treat 'e'/'E' as Euler's constant / variable in algebraic parser, never Python float scientific notation.
    if re.search(r"[eE]", expression):
        return None

    if expression.endswith(r"\%"):
        expression = f"({expression[:-2]})/100"
    elif expression.endswith("%"):
        expression = f"({expression[:-1]})/100"

    expression = expression.replace("^", "**").replace("{", "(").replace("}", ")")
    try:
        parsed = ast.parse(expression, mode="eval")
    except (SyntaxError, ValueError, MemoryError):
        return None
    if sum(1 for _ in ast.walk(parsed)) > _MAX_NUMERIC_AST_NODES:
        return None
    try:
        return _evaluate_numeric_ast(parsed, expression)
    except (ValueError, ZeroDivisionError, OverflowError, MemoryError):
        return None


def _written_math_matches(
    submitted: Any,
    expected: Any,
    *,
    submitted_normalized: Optional[str] = None,
    expected_normalized: Optional[str] = None,
) -> bool:
    """Compare written math answers: instant V1 fast-path + Math Engine 2.0 CAS & unit/word guard."""
    sub_str = "" if submitted is None else str(submitted).strip()
    exp_str = "" if expected is None else str(expected).strip()
    if not sub_str or not exp_str:
        return sub_str == exp_str

    if has_word_or_unit_conflict(sub_str, exp_str):
        return False

    sub_norm = submitted_normalized if submitted_normalized is not None else _normalize_written_math_answer(sub_str)
    exp_norm = expected_normalized if expected_normalized is not None else _normalize_written_math_answer(exp_str)
    if sub_norm == exp_norm:
        return _same_written_form(submitted, expected)

    # Fallback to Math Engine 2.0 (radicals, trig, logs, chained inequalities, intervals, systems)
    # Math Engine 2.0 runs its own AST final-form checker (`enforce_final_form=True`).
    return are_written_answers_equivalent(sub_str, exp_str, enforce_final_form=True)


def _map_written_slots_to_option_labels(
    task: dict,
    raw_answer: Any,
    *,
    ordered: bool = False,
) -> Optional[List[str]]:
    correct_labels = [
        label for label in parse_mcq_answer_labels(task.get("answer")) if label in MCQ_ANSWER_LABELS
    ]
    expected_slot_count = len(correct_labels) if correct_labels else None
    slots = _parse_written_answer_slots(raw_answer, expected_slots=expected_slot_count)
    if not slots:
        return None

    option_values: dict[str, str] = {}
    option_texts: dict[str, str] = {}
    for option in _parse_task_options(task):
        label = str(option.get("label") or "").strip().upper()
        text = str(option.get("text") or "").strip()
        if label in MCQ_ANSWER_LABELS and text:
            option_values[label] = _normalize_written_math_answer(text)
            option_texts[label] = text

    if not option_values:
        return None

    mapped: List[str] = []
    used_labels: set[str] = set()
    for slot_index, slot in enumerate(slots):
        normalized_slot = _normalize_written_math_answer(slot)

        def matches(label: str) -> bool:
            # The written value must be the option itself, not an expression equal to it.
            if label not in option_values:
                return False
            return _written_math_matches(
                slot,
                option_texts[label],
                submitted_normalized=normalized_slot,
                expected_normalized=option_values[label],
            )

        preferred: List[str] = []
        if ordered and slot_index < len(correct_labels):
            expected_label = correct_labels[slot_index]
            if expected_label not in used_labels and matches(expected_label):
                preferred.append(expected_label)
        # Assign each written slot to a distinct option label so equivalent option values don't collapse.
        candidates = preferred + [
            label
            for label in correct_labels
            if label not in used_labels
            and label not in preferred
            and matches(label)
        ]
        if not candidates:
            candidates = [
                label
                for label in option_values
                if label not in used_labels and matches(label)
            ]
        if not candidates:
            return None
        chosen = candidates[0]
        used_labels.add(chosen)
        mapped.append(chosen)
    return mapped


def _normalize_choice_or_written_answer_for_compare(
    task: dict,
    raw_answer: Any,
    *,
    ordered: bool,
    strict_mode: bool = False,
) -> str:
    mode = (task.get("answer_mode") or "").strip().lower() or "choices"
    allow_label_match = (not strict_mode) or (mode != "written")
    allow_written_match = (not strict_mode) or (mode == "written")

    if allow_label_match:
        labels = parse_mcq_answer_labels(raw_answer)
        if labels and all(label in MCQ_ANSWER_LABELS for label in labels):
            normalized_labels = labels if ordered else sorted(labels)
            correct_labels = [
                label for label in parse_mcq_answer_labels(task.get("answer")) if label in MCQ_ANSWER_LABELS
            ]
            normalized_correct = correct_labels if ordered else sorted(correct_labels)
            if normalized_labels == normalized_correct:
                if len(normalized_labels) <= 1:
                    return normalized_labels[0] if normalized_labels else ""
                return json.dumps(normalized_labels, ensure_ascii=False)

            if allow_written_match:
                # Only in non-strict mode (or written mode): try matching option text when value is a letter.
                mapped_labels = _map_written_slots_to_option_labels(task, raw_answer, ordered=ordered)
                if mapped_labels is not None:
                    normalized_mapped = mapped_labels if ordered else sorted(mapped_labels)
                    if normalized_mapped == normalized_correct:
                        if len(normalized_mapped) <= 1:
                            return normalized_mapped[0] if normalized_mapped else ""
                        return json.dumps(normalized_mapped, ensure_ascii=False)

            if len(normalized_labels) <= 1:
                return normalized_labels[0] if normalized_labels else ""
            return json.dumps(normalized_labels, ensure_ascii=False)

    if allow_written_match:
        mapped = _map_written_slots_to_option_labels(task, raw_answer, ordered=ordered)
        if mapped is not None:
            normalized_mapped = mapped if ordered else sorted(mapped)
            if len(normalized_mapped) <= 1:
                return normalized_mapped[0] if normalized_mapped else ""
            return json.dumps(normalized_mapped, ensure_ascii=False)

    slots = [_normalize_written_math_answer(item) for item in _parse_written_answer_slots(raw_answer)]
    return "__written__" + json.dumps(slots, ensure_ascii=False)


def normalize_task_answer_for_compare(task: dict, user_answer: Any, *, strict_mode: bool = False) -> str:
    """Normalize user answer depending on task type (mcq/tf/input)."""
    qt = (task.get("question_type") or "input").strip().lower()
    ans = "" if user_answer is None else str(user_answer).strip()
    if qt in {"mcq", "mcq6", "context"}:
        return _normalize_choice_or_written_answer_for_compare(
            task, user_answer, ordered=False, strict_mode=strict_mode
        )
    if qt == "select":
        return _normalize_choice_or_written_answer_for_compare(
            task, user_answer, ordered=True, strict_mode=strict_mode
        )
    if qt == "tf":
        v = ans.strip().lower()
        true_set = {"true", "1", "t", "да", "истина", "правда", "верно", "yes"}
        false_set = {"false", "0", "f", "нет", "ложь", "неверно", "no"}
        if v in true_set:
            return "true"
        if v in false_set:
            return "false"
        return v
    # input (default)
    return _normalize_written_math_answer(ans)


def is_six_option_mcq(task: dict) -> bool:
    """True for six-option multi-select questions (question_type='mcq6' or legacy 6-option 'mcq')."""
    qt = (task.get("question_type") or "input").strip().lower()
    if qt == "mcq6":
        return True
    return qt == "mcq" and len(_parse_task_options(task)) == 6


def get_task_max_score(task: dict) -> int:
    """Maximum ENT/UBT score for a task (2 for 6-option MCQ and 2-part matching; 1 otherwise)."""
    qt = (task.get("question_type") or "input").strip().lower()
    if is_six_option_mcq(task) or qt == "select":
        return 2
    return 1


def _parse_select_answer_slots(raw_answer: Any) -> List[str]:
    if isinstance(raw_answer, list):
        return [str(item or "").strip() for item in raw_answer[:2]]
    text = "" if raw_answer is None else str(raw_answer).strip()
    if not text:
        return []
    try:
        parsed = json.loads(text)
        if isinstance(parsed, list):
            return [str(item or "").strip() for item in parsed[:2]]
    except Exception:
        pass
    if re.search(r"[,;|]", text):
        return [item.strip() for item in re.split(r"[,;|]", text)[:2]]
    return [text]


def _extract_mcq6_user_counts(task: dict, user_answer: Any, expected_labels: List[str]) -> Optional[tuple[int, int]]:
    """Return (right_count, wrong_count) for an mcq6 attempt against expected_labels."""
    mode = (task.get("answer_mode") or "").strip().lower() or "choices"
    if mode != "written":
        user_labels = [label for label in parse_mcq_answer_labels(user_answer) if label in MCQ_ANSWER_LABELS]
        if not user_labels or len(user_labels) > MAX_MCQ_CORRECT_OPTIONS:
            return None
        user_set = set(user_labels)
        expected_set = set(expected_labels)
        return len(user_set & expected_set), len(user_set - expected_set)

    slots = [slot for slot in _parse_written_answer_slots(user_answer) if slot.strip()]
    if not slots:
        return None
    if len(slots) > MAX_MCQ_CORRECT_OPTIONS:
        return None

    option_values: dict[str, str] = {}
    option_texts: dict[str, str] = {}
    for option in _parse_task_options(task):
        label = str(option.get("label") or "").strip().upper()
        text = str(option.get("text") or "").strip()
        if label in MCQ_ANSWER_LABELS and text:
            option_values[label] = _normalize_written_math_answer(text)
            option_texts[label] = text

    if option_values:
        used_labels: set[str] = set()
        right_count = 0
        wrong_count = 0
        unmatched_slots = 0

        for slot in slots:
            normalized_slot = _normalize_written_math_answer(slot)

            def matches_option(label: str) -> bool:
                if label not in option_values:
                    return False
                return _written_math_matches(
                    slot,
                    option_texts[label],
                    submitted_normalized=normalized_slot,
                    expected_normalized=option_values[label],
                )

            matched_correct = next(
                (label for label in expected_labels if label not in used_labels and matches_option(label)),
                None,
            )
            if matched_correct is not None:
                used_labels.add(matched_correct)
                right_count += 1
                continue

            matched_wrong = next(
                (label for label in option_values if label not in used_labels and matches_option(label)),
                None,
            )
            if matched_wrong is not None:
                used_labels.add(matched_wrong)
                wrong_count += 1
                continue

            unmatched_slots += 1

        return right_count, wrong_count + unmatched_slots

    return None


def _grade_mcq6_against_expected(task: dict, user_answer: Any, expected: Any) -> int:
    expected_labels = [
        label for label in parse_mcq_answer_labels(expected) if label in MCQ_ANSWER_LABELS
    ]
    if not expected_labels:
        return 0
    counts = _extract_mcq6_user_counts(task, user_answer, expected_labels)
    if counts is None:
        return 0
    right_count, wrong_count = counts
    expected_count = len(set(expected_labels))
    if right_count == expected_count and wrong_count == 0:
        return 2
    if right_count >= 1 and right_count >= expected_count - 1 and wrong_count <= 1:
        return 1
    return 0


def _grade_select_against_expected(task: dict, user_answer: Any, expected: Any) -> int:
    user_slots = _parse_select_answer_slots(user_answer)
    expected_slots = _parse_select_answer_slots(expected)
    if len(expected_slots) < 2 or not user_slots:
        return 0

    mode = (task.get("answer_mode") or "").strip().lower() or "choices"
    option_values: dict[str, str] = {}
    option_texts: dict[str, str] = {}
    if mode == "written":
        for option in _parse_task_options(task):
            label = str(option.get("label") or "").strip().upper()
            text = str(option.get("text") or "").strip()
            if label in MCQ_ANSWER_LABELS and text:
                option_values[label] = _normalize_written_math_answer(text)
                option_texts[label] = text

    score = 0
    for idx in range(2):
        user_slot = user_slots[idx] if idx < len(user_slots) else ""
        expected_label = expected_slots[idx].strip().upper()
        if not user_slot or not expected_label:
            continue
        if mode != "written":
            if user_slot.upper() == expected_label:
                score += 1
            continue

        if expected_label in option_values:
            normalized_user = _normalize_written_math_answer(user_slot)
            if _written_math_matches(
                user_slot,
                option_texts[expected_label],
                submitted_normalized=normalized_user,
                expected_normalized=option_values[expected_label],
            ):
                score += 1
                continue
    return score


def grade_task_answer(task: dict, user_answer: Any) -> tuple[int, int]:
    """Score a task answer under ENT/UBT rules: returns (earned_score, max_score)."""
    max_score = get_task_max_score(task)
    if is_task_answer_correct(task, user_answer):
        return max_score, max_score

    qt = (task.get("question_type") or "input").strip().lower()
    if not is_six_option_mcq(task) and qt != "select":
        return 0, max_score

    try:
        alternatives = normalize_accepted_answers(task.get("accepted_answers"))
    except ValueError:
        alternatives = []
    expected_answers = [task.get("answer"), *alternatives]

    best = 0
    for expected in expected_answers:
        if expected is None:
            continue
        if is_six_option_mcq(task):
            earned = _grade_mcq6_against_expected(task, user_answer, expected)
        else:
            earned = _grade_select_against_expected(task, user_answer, expected)
        if earned > best:
            best = earned
        if best >= max_score - 1:
            break
    # Only exact full answers accepted by is_task_answer_correct may earn full points.
    return min(best, max_score - 1), max_score


def is_task_answer_correct(task: dict, user_answer: Any) -> bool:
    """Compare an answer against the primary answer and all accepted aliases."""
    user_normalized = normalize_task_answer_for_compare(task, user_answer, strict_mode=True)
    try:
        alternatives = normalize_accepted_answers(task.get("accepted_answers"))
    except ValueError:
        alternatives = []
    expected_answers = [task.get("answer"), *alternatives]
    written = (task.get("question_type") or "input").strip().lower() == "input"
    for expected in expected_answers:
        if expected is None:
            continue
        expected_normalized = normalize_task_answer_for_compare(task, expected, strict_mode=False)
        if written:
            if _written_math_matches(
                user_answer,
                expected,
                submitted_normalized=user_normalized,
                expected_normalized=expected_normalized,
            ):
                return True
        elif expected_normalized == user_normalized:
            return True
    return False

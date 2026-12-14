"""Tests verifying Math Engine 2.0 integration inside V1 `bot/utils/validation.py`."""
from __future__ import annotations

import subprocess
import sys
import time
import unittest

from utils.validation import grade_task_answer, is_task_answer_correct


class MathEngineV2IntegrationTests(unittest.TestCase):
    def test_validation_import_is_lazy_and_never_loads_sympy_at_boot(self):
        code = (
            "import sys; "
            "from utils.validation import is_task_answer_correct; "
            "assert is_task_answer_correct({'question_type': 'mcq', 'answer': 'B'}, 'B'); "
            "assert is_task_answer_correct({'question_type': 'input', 'answer': '5'}, '5'); "
            "assert 'sympy' not in sys.modules, 'sympy must be lazily imported only on CAS fallback!'"
        )
        proc = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, check=False)
        self.assertEqual(proc.returncode, 0, msg=proc.stderr or proc.stdout)

    def test_radicals_trig_logs_chained_inequalities_intervals_and_systems(self):
        cases = [
            # Radicals (equivalent notations & binomial conjugate rationalization)
            (r"\frac{\sqrt{2}}{2}", r"0.5\sqrt{2}"),
            (r"\frac{\sqrt{3}+1}{2}", r"\frac{1}{\sqrt{3}-1}"),
            # Trig identities & constants
            (r"\frac{\sin x}{\cos x}", r"\tg x"),
            (r"\frac{\cos x}{\sin x}", r"\ctg x"),
            (r"\frac{\pi}{4}", r"\arctg 1"),
            # Logarithms & exponentials
            (r"\log_a(xy)", r"\log_a x + \log_a y"),
            # Chained inequalities & interval <-> inequality equivalence
            (r"-2 < x \le 5", r"5 \ge x > -2"),
            (r"(-2; 5]", r"-2 < x \le 5"),
            (r"(-2; 5]", r"5 \ge x > -2"),
            # Systems of equations (order-independent)
            (r"\begin{cases} x=2 \\ y=3 \end{cases}", r"y=3; x=2"),
            # Mixed fractions
            (r"2\frac{1}{2}", "5/2"),
            (r"-2\frac{1}{2}", "-2.5"),
        ]
        for expected, submitted in cases:
            with self.subTest(expected=expected, submitted=submitted):
                task = {"question_type": "input", "answer": expected}
                self.assertTrue(
                    is_task_answer_correct(task, submitted),
                    f"Expected {submitted!r} to match {expected!r}",
                )

    def test_word_and_unit_false_positive_protection(self):
        rejected = [
            ("ten", "net"),
            ("cat", "act"),
            ("5mm", "5m^2"),
            ("5mm", "5cm"),
            ("10cm", "10mc"),
        ]
        for expected, submitted in rejected:
            with self.subTest(expected=expected, submitted=submitted):
                task = {"question_type": "input", "answer": expected}
                self.assertFalse(
                    is_task_answer_correct(task, submitted),
                    f"Expected {submitted!r} NOT to match {expected!r}",
                )

        # Genuine commutative algebra and identical units still pass
        self.assertTrue(is_task_answer_correct({"question_type": "input", "answer": "2ab"}, "2ba"))
        self.assertTrue(is_task_answer_correct({"question_type": "input", "answer": "5mm"}, "5mm"))

    def test_final_form_anti_cheating_still_enforced(self):
        self.assertFalse(is_task_answer_correct({"question_type": "input", "answer": "110"}, "88+22"))
        self.assertFalse(is_task_answer_correct({"question_type": "input", "answer": "1/2"}, "2/4"))
        self.assertFalse(is_task_answer_correct({"question_type": "input", "answer": "4"}, r"\sqrt{16}"))
        # V1 final-form policy intentionally requires rationalizing monomial radical denominators
        self.assertFalse(
            is_task_answer_correct({"question_type": "input", "answer": r"\frac{\sqrt{2}}{2}"}, r"\frac{1}{\sqrt{2}}")
        )

    def test_written_mode_mcq_benefits_from_math_engine_v2(self):
        task = {
            "question_type": "mcq",
            "answer_mode": "written",
            "answer": "B",
            "options": [
                {"label": "A", "text": "1"},
                {"label": "B", "text": r"\frac{\sqrt{3}+1}{2}"},
                {"label": "C", "text": "0"},
                {"label": "D", "text": "2"},
            ],
        }
        self.assertTrue(is_task_answer_correct(task, r"\frac{1}{\sqrt{3}-1}"))
        self.assertEqual(grade_task_answer(task, r"\frac{1}{\sqrt{3}-1}"), (1, 1))

    def test_pathological_exponent_fails_fast_without_hanging(self):
        t0 = time.monotonic()
        res = is_task_answer_correct({"question_type": "input", "answer": "1"}, "2^{99999999}")
        elapsed = time.monotonic() - t0
        self.assertFalse(res)
        self.assertLess(elapsed, 0.5)

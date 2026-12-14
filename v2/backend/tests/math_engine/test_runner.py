"""Tests for process-isolated, timeout-guarded SymPy MathEvaluatorPool."""

from __future__ import annotations

import contextlib
import os
import time

from qazmath.db.models.enums import AnswerMode, ItemKind
from qazmath.math_engine.equivalence import ast_to_sympy, sympy_expressions_equivalent
from qazmath.math_engine.grader import grade_answer
from qazmath.math_engine.parser import parse_answer
from qazmath.math_engine.runner import MathEvaluatorPool, PipeChannel
from qazmath.math_engine.types import GradableItem


def _timeout_test_worker(conn: PipeChannel) -> None:
    """Top-level picklable worker that stalls on sentinel input '__HANG__' to verify SIGKILL + respawn."""
    try:
        conn.send(("ready", None))
        while True:
            try:
                payload = conn.recv()
            except (EOFError, OSError):
                break
            if payload is None:
                break
            item, submitted, mode, enforce_final_form = payload
            if submitted == "__HANG__":
                time.sleep(10.0)
            result = grade_answer(
                item,
                submitted,
                mode=mode,
                enforce_final_form=enforce_final_form,
            )
            conn.send(("ok", result))
    finally:
        with contextlib.suppress(OSError):
            conn.close()


async def test_runner_fast_path_choices_and_tf_never_spawn_worker() -> None:
    pool = MathEvaluatorPool(pool_size=1)
    try:
        mcq = GradableItem(
            kind=ItemKind.MCQ_SINGLE,
            answer_mode=AnswerMode.CHOICES,
            answer_key={"label": "B"},
        )
        res = await pool.grade(mcq, "B")
        assert res.is_correct is True
        assert pool._slots[0].pid is None

        tf = GradableItem(
            kind=ItemKind.TRUE_FALSE,
            answer_mode=AnswerMode.CHOICES,
            answer_key={"value": True},
        )
        tf_res = await pool.grade(tf, True)
        assert tf_res.is_correct is True
        assert pool._slots[0].pid is None
    finally:
        pool.shutdown()


async def test_runner_written_math_executes_in_isolated_child_process() -> None:
    pool = MathEvaluatorPool(pool_size=1, default_timeout_seconds=3.0)
    try:
        item = GradableItem(
            kind=ItemKind.MATH_INPUT,
            answer_mode=AnswerMode.WRITTEN,
            answer_key={"value": "5/2"},
        )
        res1 = await pool.grade(item, r"2\frac{1}{2}")
        assert res1.is_correct is True
        worker_pid = pool._slots[0].pid
        assert worker_pid is not None
        assert worker_pid != os.getpid()

        trig = GradableItem(
            kind=ItemKind.MATH_INPUT,
            answer_mode=AnswerMode.WRITTEN,
            answer_key={"value": "1"},
        )
        res2 = await pool.grade(trig, r"\sin^2 x + \cos^2 x", enforce_final_form=False)
        assert res2.is_correct is True
        # Same warm worker process reused across normal evaluations
        assert pool._slots[0].pid == worker_pid
    finally:
        pool.shutdown()


async def test_runner_hard_timeout_kills_stuck_worker_and_transparently_respawns() -> None:
    pool = MathEvaluatorPool(
        pool_size=1,
        default_timeout_seconds=2.0,
        worker_target=_timeout_test_worker,
    )
    try:
        item = GradableItem(
            kind=ItemKind.MATH_INPUT,
            answer_mode=AnswerMode.WRITTEN,
            answer_key={"value": "5/2"},
        )
        # 1. Warm up worker and record its PID
        ok_before = await pool.grade(item, "2.5")
        assert ok_before.is_correct is True
        first_pid = pool._slots[0].pid
        assert first_pid is not None

        # 2. Trigger a stuck evaluation -> must hard-kill within timeout and return evaluation_timeout
        started = time.monotonic()
        timed_out = await pool.grade(item, "__HANG__", timeout_seconds=0.2)
        elapsed = time.monotonic() - started
        assert timed_out.is_correct is False
        assert timed_out.reason == "evaluation_timeout"
        assert elapsed < 2.5
        assert pool._slots[0].pid is None

        # 3. Very next request on the SAME pool respawns a fresh worker PID and succeeds!
        ok_after = await pool.grade(item, "5/2")
        assert ok_after.is_correct is True
        second_pid = pool._slots[0].pid
        assert second_pid is not None
        assert second_pid != first_pid
    finally:
        pool.shutdown()


def test_equivalence_respects_internal_time_budget() -> None:
    a = ast_to_sympy(parse_answer(r"\sin^2 x + \cos^2 x"))
    b = ast_to_sympy(parse_answer(r"2 + x - x"))
    # Zero budget should skip expensive Tier-2 passes cleanly without hanging
    res = sympy_expressions_equivalent(a, b, budget_seconds=0.0)
    assert res.equivalent is False

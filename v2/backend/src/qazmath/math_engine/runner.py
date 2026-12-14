"""Process-isolated, timeout-guarded async Math Engine runner.

Keeps FastAPI's asyncio event loop 100% non-blocking during SymPy CAS evaluation
and guarantees hard wall-clock termination (SIGKILL + transparent worker respawn)
if any pathological expression stalls inside SymPy.
"""

from __future__ import annotations

import asyncio
import contextlib
import logging
import multiprocessing as mp
import time
from collections.abc import Callable
from decimal import Decimal
from typing import Any, Protocol

from qazmath.db.models.enums import AnswerMode, ItemKind
from qazmath.math_engine.grader import get_item_max_score, grade_answer
from qazmath.math_engine.types import GradableItem, GradeResult, GradingMode

logger = logging.getLogger(__name__)

DEFAULT_EVAL_TIMEOUT_SECONDS = 1.5
DEFAULT_STARTUP_TIMEOUT_SECONDS = 15.0
DEFAULT_POOL_SIZE = 2


class PipeChannel(Protocol):
    """Cross-platform typing protocol satisfied by both POSIX Connection and Windows PipeConnection."""

    def send(self, obj: Any) -> None: ...
    def recv(self) -> Any: ...
    def poll(self, timeout: float | None = 0.0) -> bool: ...
    def close(self) -> None: ...


def _requires_cas_isolation(item: GradableItem) -> bool:
    """Pure choice/boolean comparisons never invoke SymPy and finish in <0.05ms in-process."""
    if item.kind == ItemKind.TRUE_FALSE:
        return False
    if item.kind == ItemKind.MATH_INPUT:
        return True
    return item.answer_mode == AnswerMode.WRITTEN


def _worker_main(conn: PipeChannel) -> None:
    """Child process entrypoint: imports SymPy once, signals readiness, and serves Pipe requests."""
    # Pre-warm SymPy import inside the worker process before signalling ready
    import sympy  # noqa: F401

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
            try:
                result = grade_answer(
                    item,
                    submitted,
                    mode=mode,
                    enforce_final_form=enforce_final_form,
                )
                conn.send(("ok", result))
            except Exception as exc:
                conn.send(("err", f"{type(exc).__name__}: {exc}"))
    finally:
        with contextlib.suppress(OSError):
            conn.close()


class _WorkerSlot:
    """Owns one lazily spawned child worker process with hard kill-and-replace on timeout."""

    def __init__(
        self,
        ctx: mp.context.SpawnContext,
        *,
        worker_target: Callable[[PipeChannel], None] = _worker_main,
        startup_timeout_seconds: float = DEFAULT_STARTUP_TIMEOUT_SECONDS,
    ) -> None:
        self._ctx = ctx
        self._worker_target = worker_target
        self._startup_timeout = startup_timeout_seconds
        self._proc: mp.context.SpawnProcess | None = None
        self._parent_conn: PipeChannel | None = None

    @property
    def pid(self) -> int | None:
        if self._proc is not None and self._proc.is_alive():
            return self._proc.pid
        return None

    def _ensure_started_sync(self) -> PipeChannel:
        if self._proc is not None and self._proc.is_alive() and self._parent_conn is not None:
            return self._parent_conn
        self.kill()
        parent_conn, child_conn = self._ctx.Pipe(duplex=True)
        proc = self._ctx.Process(target=self._worker_target, args=(child_conn,), daemon=True)
        proc.start()
        child_conn.close()
        self._proc = proc
        self._parent_conn = parent_conn
        if not parent_conn.poll(self._startup_timeout):
            self.kill()
            raise TimeoutError("Math worker process did not become ready in time")
        ready_tag, _ = parent_conn.recv()
        if ready_tag != "ready":
            self.kill()
            raise RuntimeError(f"Unexpected math worker handshake: {ready_tag!r}")
        return parent_conn

    def _exchange_sync(
        self,
        request_payload: tuple[GradableItem, Any, GradingMode, bool],
        timeout_seconds: float,
    ) -> tuple[str, Any] | None:
        """Ensure worker is warm, then send one grading request with a strict per-call timeout."""
        conn = self._ensure_started_sync()
        conn.send(request_payload)
        if conn.poll(timeout_seconds):
            res: tuple[str, Any] = conn.recv()
            return res
        return None

    def kill(self) -> None:
        conn = self._parent_conn
        proc = self._proc
        self._parent_conn = None
        self._proc = None
        if conn is not None:
            with contextlib.suppress(OSError):
                conn.close()
        if proc is not None:
            if proc.is_alive():
                proc.kill()
            proc.join(timeout=1.0)

    def shutdown(self) -> None:
        conn = self._parent_conn
        proc = self._proc
        self._parent_conn = None
        self._proc = None
        if conn is not None:
            with contextlib.suppress(OSError):
                conn.send(None)
            with contextlib.suppress(OSError):
                conn.close()
        if proc is not None:
            proc.join(timeout=1.0)
            if proc.is_alive():
                proc.kill()
                proc.join(timeout=1.0)

    async def evaluate(
        self,
        item: GradableItem,
        submitted: Any,
        *,
        mode: GradingMode,
        enforce_final_form: bool,
        timeout_seconds: float,
    ) -> GradeResult:
        started = time.monotonic()
        try:
            reply = await asyncio.to_thread(
                self._exchange_sync,
                (item, submitted, mode, enforce_final_form),
                timeout_seconds,
            )
        except TimeoutError:
            logger.warning("Math worker startup timed out; recycling worker process")
            self.kill()
            return GradeResult(
                is_correct=False,
                score=Decimal("0"),
                max_score=get_item_max_score(item, mode),
                reason="evaluation_timeout",
                normalized_submitted=submitted,
            )
        except (EOFError, OSError, BrokenPipeError, RuntimeError):
            logger.warning("Math worker pipe broken; recycling worker process")
            self.kill()
            return GradeResult(
                is_correct=False,
                score=Decimal("0"),
                max_score=get_item_max_score(item, mode),
                reason="evaluation_worker_error",
                normalized_submitted=submitted,
            )

        if reply is None:
            elapsed_ms = (time.monotonic() - started) * 1000
            logger.warning(
                "Math evaluation timed out after %.1fms (limit=%.2fs); killing worker process",
                elapsed_ms,
                timeout_seconds,
            )
            self.kill()
            return GradeResult(
                is_correct=False,
                score=Decimal("0"),
                max_score=get_item_max_score(item, mode),
                reason="evaluation_timeout",
                normalized_submitted=submitted,
            )

        status_tag, payload = reply
        if status_tag == "ok" and isinstance(payload, GradeResult):
            return payload

        logger.warning("Math worker returned error: %s", payload)
        return GradeResult(
            is_correct=False,
            score=Decimal("0"),
            max_score=get_item_max_score(item, mode),
            reason="evaluation_error",
            normalized_submitted=submitted,
        )


class MathEvaluatorPool:
    """Async pool of isolated SymPy worker processes with hard per-evaluation kill timeouts."""

    def __init__(
        self,
        *,
        pool_size: int = DEFAULT_POOL_SIZE,
        default_timeout_seconds: float = DEFAULT_EVAL_TIMEOUT_SECONDS,
        worker_target: Callable[[PipeChannel], None] = _worker_main,
        startup_timeout_seconds: float = DEFAULT_STARTUP_TIMEOUT_SECONDS,
    ) -> None:
        self._ctx = mp.get_context("spawn")
        self._pool_size = max(1, pool_size)
        self._default_timeout = default_timeout_seconds
        self._slots: list[_WorkerSlot] = [
            _WorkerSlot(
                self._ctx,
                worker_target=worker_target,
                startup_timeout_seconds=startup_timeout_seconds,
            )
            for _ in range(self._pool_size)
        ]
        self._queue: asyncio.Queue[_WorkerSlot] | None = None
        self._loop: asyncio.AbstractEventLoop | None = None

    def _get_queue(self) -> asyncio.Queue[_WorkerSlot]:
        loop = asyncio.get_running_loop()
        if self._queue is None or self._loop is not loop:
            q: asyncio.Queue[_WorkerSlot] = asyncio.Queue()
            for slot in self._slots:
                q.put_nowait(slot)
            self._queue = q
            self._loop = loop
        return self._queue

    async def grade(
        self,
        item: GradableItem,
        submitted: Any,
        *,
        mode: GradingMode = GradingMode.BINARY,
        enforce_final_form: bool = True,
        timeout_seconds: float | None = None,
    ) -> GradeResult:
        if not _requires_cas_isolation(item):
            return grade_answer(item, submitted, mode=mode, enforce_final_form=enforce_final_form)

        q = self._get_queue()
        slot = await q.get()
        try:
            return await slot.evaluate(
                item,
                submitted,
                mode=mode,
                enforce_final_form=enforce_final_form,
                timeout_seconds=timeout_seconds or self._default_timeout,
            )
        finally:
            q.put_nowait(slot)

    def shutdown(self) -> None:
        for slot in self._slots:
            slot.shutdown()
        self._queue = None
        self._loop = None


_default_pool: MathEvaluatorPool | None = None


def get_math_evaluator() -> MathEvaluatorPool:
    global _default_pool
    if _default_pool is None:
        _default_pool = MathEvaluatorPool()
    return _default_pool


def shutdown_math_evaluator() -> None:
    global _default_pool
    if _default_pool is not None:
        _default_pool.shutdown()
        _default_pool = None


async def grade_answer_async(
    item: GradableItem,
    submitted: Any,
    *,
    mode: GradingMode = GradingMode.BINARY,
    enforce_final_form: bool = True,
    timeout_seconds: float | None = None,
) -> GradeResult:
    """Grade an item without blocking the asyncio loop; SymPy runs in an isolated timeout-guarded process."""
    return await get_math_evaluator().grade(
        item,
        submitted,
        mode=mode,
        enforce_final_form=enforce_final_form,
        timeout_seconds=timeout_seconds,
    )

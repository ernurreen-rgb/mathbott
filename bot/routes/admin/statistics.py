"""
Admin statistics routes: one endpoint per tab of the statistics workspace.

Every endpoint takes the same period and the viewer's UTC offset, so "today" and the
daily series follow the admin's clock instead of the server's.
"""
from typing import Literal

from fastapi import HTTPException, Path, Request

from routes.quiz_game import quiz_manager
from utils.quiz import QuizError
from repositories.statistics_repository import (
    DEFAULT_TZ_OFFSET_MINUTES,
    MAX_TZ_OFFSET_MINUTES,
    MIN_TZ_OFFSET_MINUTES,
    StatsWindow,
    build_window,
)

from .common import (
    Database,
    Depends,
    FastAPI,
    Limiter,
    Query,
    get_db,
    require_admin_review_manage,
)


def statistics_window(
    period: Literal["7d", "30d", "90d", "all"] = Query("30d"),
    tz_offset: int = Query(DEFAULT_TZ_OFFSET_MINUTES, ge=MIN_TZ_OFFSET_MINUTES, le=MAX_TZ_OFFSET_MINUTES),
) -> StatsWindow:
    return build_window(period, tz_offset)


def register_statistics_routes(app: FastAPI, db: Database, limiter: Limiter):
    @app.get("/api/admin/statistics/overview")
    async def get_statistics_overview(
        admin_user: dict = Depends(require_admin_review_manage),
        db: Database = Depends(get_db),
        window: StatsWindow = Depends(statistics_window),
        exclude_admins: bool = Query(False),
    ):
        return await db.statistics.get_overview(window, exclude_admins=exclude_admins)

    @app.get("/api/admin/statistics/students")
    async def get_statistics_students(
        admin_user: dict = Depends(require_admin_review_manage),
        db: Database = Depends(get_db),
        window: StatsWindow = Depends(statistics_window),
        exclude_admins: bool = Query(False),
    ):
        # Other roles see nicknames only; email is personal data.
        return await db.statistics.get_students(
            window, exclude_admins=exclude_admins, include_email=bool(admin_user.get("is_super_admin")),
        )

    @app.get("/api/admin/statistics/tasks")
    async def get_statistics_tasks(
        admin_user: dict = Depends(require_admin_review_manage),
        db: Database = Depends(get_db),
        window: StatsWindow = Depends(statistics_window),
        exclude_admins: bool = Query(False),
    ):
        return await db.statistics.get_tasks(window, exclude_admins=exclude_admins)

    @app.get("/api/admin/statistics/modules")
    async def get_statistics_modules(
        admin_user: dict = Depends(require_admin_review_manage),
        db: Database = Depends(get_db),
        window: StatsWindow = Depends(statistics_window),
        exclude_admins: bool = Query(False),
    ):
        return await db.statistics.get_modules(window, exclude_admins=exclude_admins)

    @app.get("/api/admin/statistics/trial-tests")
    async def get_statistics_trial_tests(
        admin_user: dict = Depends(require_admin_review_manage),
        db: Database = Depends(get_db),
        window: StatsWindow = Depends(statistics_window),
        exclude_admins: bool = Query(False),
    ):
        # Other roles see nicknames only; email is personal data.
        return await db.statistics.get_trial_tests(
            window, exclude_admins=exclude_admins, include_email=bool(admin_user.get("is_super_admin")),
        )

    @app.get("/api/admin/statistics/quizzes")
    async def get_statistics_quizzes(
        admin_user: dict = Depends(require_admin_review_manage),
        db: Database = Depends(get_db),
        window: StatsWindow = Depends(statistics_window),
    ):
        # Other roles see the host's nickname only; email is personal data.
        return await db.statistics.get_quizzes(window, include_email=bool(admin_user.get("is_super_admin")))

    # "task-builder", like the page: a "constructor" key would read Object.prototype.constructor in the web app.
    @app.get("/api/admin/statistics/task-builder")
    async def get_statistics_constructor(
        admin_user: dict = Depends(require_admin_review_manage),
        db: Database = Depends(get_db),
        window: StatsWindow = Depends(statistics_window),
        exclude_admins: bool = Query(False),
    ):
        # Other roles see nicknames only; email is personal data.
        return await db.statistics.get_constructor(
            window, exclude_admins=exclude_admins, include_email=bool(admin_user.get("is_super_admin")),
        )

    @app.get("/api/admin/statistics/quiz-sessions/{session_id}")
    async def get_quiz_session_analysis(
        session_id: int = Path(..., gt=0),
        admin_user: dict = Depends(require_admin_review_manage),
        db: Database = Depends(get_db),
    ):
        # Players' emails are personal data: only super admins see them, as on the other tabs.
        analysis = await db.statistics.get_quiz_session_analysis(
            session_id, include_email=bool(admin_user.get("is_super_admin")),
        )
        if analysis is None:
            raise HTTPException(status_code=404, detail="Quiz session not found")
        return analysis

    @app.post("/api/admin/statistics/quiz-sessions/{session_id}/finish")
    @limiter.limit("30/minute")
    async def finish_quiz_session(
        request: Request,
        session_id: int = Path(..., gt=0),
        admin_user: dict = Depends(require_admin_review_manage),
        db: Database = Depends(get_db),
    ):
        """Closes a game its host left open, as the host's «Аяқтау» does; finishing twice is a no-op."""
        try:
            await db.quizzes.update_session_status(session_id, "finished")
        except QuizError as error:
            raise HTTPException(status_code=404 if error.kind == "not_found" else 409, detail=str(error))
        stats = await db.quizzes.get_session_stats(session_id)
        await quiz_manager.broadcast(session_id, {"type": "game_finished", "session_id": session_id, "stats": stats})
        await quiz_manager.close_session(session_id)
        return await db.statistics.get_quiz_session_analysis(
            session_id, include_email=bool(admin_user.get("is_super_admin")),
        )

    @app.get("/api/admin/statistics/students/{user_id}/activity")
    async def get_student_activity_detail(
        user_id: int = Path(..., gt=0),
        admin_user: dict = Depends(require_admin_review_manage),
        db: Database = Depends(get_db),
    ):
        activity = await db.statistics.get_student_activity(
            user_id, include_email=bool(admin_user.get("is_super_admin")),
        )
        if activity is None:
            raise HTTPException(status_code=404, detail="Student not found")
        return activity

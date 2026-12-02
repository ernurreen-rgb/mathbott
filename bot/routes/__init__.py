"""
Регистрация всех роутов приложения
"""
from fastapi import FastAPI
from slowapi import Limiter
from database import Database

from routes import core
from routes import modules
from routes import tasks
from routes import users
from routes import admin
from routes import trial_tests
from routes import questions
from routes import reports
from routes import export
from routes import presence
from routes import quizzes
from routes import quiz_game
from routes import module_review
from routes import push
from routes import client_timings
from routes import client_errors
from routes import constructor
from routes import announcements
from routes.maintenance import setup_maintenance_routes


def register_routes(app: FastAPI, db: Database, limiter: Limiter):
    """
    Зарегистрировать все роуты приложения
    
    Args:
        app: FastAPI приложение
        db: Экземпляр Database
        limiter: Экземпляр Limiter
    """
    # Базовые роуты
    core.setup_core_routes(app, db, limiter)
    setup_maintenance_routes(app)
    
    # Публичные роуты
    modules.setup_modules_routes(app, db, limiter)
    tasks.setup_tasks_routes(app, db, limiter)
    users.setup_users_routes(app, db, limiter)
    trial_tests.setup_trial_tests_routes(app, db, limiter)
    questions.setup_questions_routes(app, db, limiter)
    reports.setup_reports_routes(app, db, limiter)
    export.setup_export_routes(app, db, limiter)
    presence.setup_presence_routes(app, db, limiter)
    quizzes.setup_quizzes_routes(app, db, limiter)
    quiz_game.setup_quiz_game_routes(app, db, limiter)
    module_review.setup_module_review_routes(app, db, limiter)
    push.setup_push_routes(app, db, limiter)
    client_timings.setup_client_timings_routes(app, db, limiter)
    client_errors.setup_client_errors_routes(app, db, limiter)
    constructor.setup_constructor_routes(app, db, limiter)
    announcements.setup_announcements_routes(app, db, limiter)

    # Admin роуты (должны быть последними для правильного порядка)
    admin.setup_admin_routes(app, db, limiter)

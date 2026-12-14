"""FastAPI application entrypoint for QazMath V2."""

from __future__ import annotations

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request, Response, status

from qazmath.core.config import Settings, get_settings
from qazmath.core.redis import AsyncKVStore, InMemoryKVStore, RedisManager
from qazmath.core.security import SameOriginCsrfMiddleware
from qazmath.core.storage import ObjectStorage
from qazmath.core.telemetry import RequestIdMiddleware, configure_logging, init_sentry
from qazmath.db.session import DatabaseManager
from qazmath.domains.curriculum.router import router as curriculum_router
from qazmath.domains.exams.router import router as exams_router
from qazmath.domains.identity.router import router as identity_router
from qazmath.domains.identity.schemas import HealthResponse, ReadyResponse
from qazmath.domains.learning.router import router as learning_router
from qazmath.math_engine.runner import shutdown_math_evaluator

logger = logging.getLogger(__name__)


def create_app(
    *,
    settings: Settings | None = None,
    db_manager: DatabaseManager | None = None,
    kv_store: AsyncKVStore | None = None,
) -> FastAPI:
    """Create a configured QazMath V2 FastAPI application instance."""
    resolved_settings = settings or get_settings()

    @asynccontextmanager
    async def lifespan(application: FastAPI) -> AsyncIterator[None]:
        configure_logging(resolved_settings.log_level)
        resolved_settings.validate_for_startup()
        init_sentry(resolved_settings)

        owns_db = db_manager is None
        owns_redis = kv_store is None
        db = db_manager or DatabaseManager(resolved_settings)
        if kv_store is not None:
            redis_store: AsyncKVStore = kv_store
        elif resolved_settings.redis_url == "memory://" and not resolved_settings.is_production:
            logger.info("Using dev-only InMemoryKVStore (REDIS_URL=memory://)")
            redis_store = InMemoryKVStore()
        else:
            redis_store = RedisManager(resolved_settings)

        application.state.settings = resolved_settings
        application.state.db = db
        application.state.redis = redis_store
        application.state.storage = ObjectStorage(resolved_settings)
        logger.info("QazMath V2 API started (env=%s)", resolved_settings.environment)
        try:
            yield
        finally:
            shutdown_math_evaluator()
            if owns_redis:
                await redis_store.close()
            if owns_db:
                await db.close()
            logger.info("QazMath V2 API stopped")

    application = FastAPI(
        title="QazMath V2 API",
        version=resolved_settings.app_version,
        openapi_url="/api/v2/openapi.json" if not resolved_settings.is_production else None,
        docs_url="/api/v2/docs" if not resolved_settings.is_production else None,
        redoc_url=None,
        lifespan=lifespan,
    )

    # Pre-bind settings so unit tests or schema inspection always see settings on app.state
    application.state.settings = resolved_settings
    if db_manager is not None:
        application.state.db = db_manager
    if kv_store is not None:
        application.state.redis = kv_store
    application.state.storage = ObjectStorage(resolved_settings)

    application.add_middleware(SameOriginCsrfMiddleware, settings=resolved_settings)
    application.add_middleware(RequestIdMiddleware)

    @application.get("/api/v2/healthz", response_model=HealthResponse, tags=["system"])
    async def healthz(request: Request) -> HealthResponse:
        cfg: Settings = request.app.state.settings
        return HealthResponse(status="ok", version=cfg.app_version, environment=cfg.environment)

    @application.get("/api/v2/readyz", response_model=ReadyResponse, tags=["system"])
    async def readyz(request: Request, response: Response) -> ReadyResponse:
        cfg: Settings = request.app.state.settings
        db: DatabaseManager | None = getattr(request.app.state, "db", None)
        kv: AsyncKVStore | None = getattr(request.app.state, "redis", None)
        pg_ok = await db.ping() if db is not None else False
        redis_ok = await kv.ping() if kv is not None else False
        ready = pg_ok and redis_ok
        if not ready:
            response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
        return ReadyResponse(
            status="ready" if ready else "degraded",
            postgres=pg_ok,
            redis=redis_ok,
            version=cfg.app_version,
        )

    application.include_router(identity_router)
    application.include_router(learning_router)
    application.include_router(curriculum_router)
    application.include_router(exams_router)
    return application


app = create_app()

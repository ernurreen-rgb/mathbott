"""Async PostgreSQL 17 engine & Unit-of-Work session management (native asyncpg)."""

from __future__ import annotations

from collections.abc import AsyncIterator
from typing import Any
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from sqlalchemy import text
from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)

from qazmath.core.config import Settings


def normalize_asyncpg_url(raw_url: str) -> tuple[str, dict[str, Any]]:
    """Translate libpq/Neon PostgreSQL URLs into SQLAlchemy `asyncpg` URL + `connect_args`.

    asyncpg rejects libpq query parameters like `sslmode` and `channel_binding`; this helper
    preserves SSL semantics via `connect_args["ssl"]` so Neon/cloud Postgres URLs work out of the box.
    """
    url = raw_url.strip()
    if url.startswith("postgres://"):
        url = url.replace("postgres://", "postgresql+asyncpg://", 1)
    elif url.startswith("postgresql://"):
        url = url.replace("postgresql://", "postgresql+asyncpg://", 1)

    parsed = urlsplit(url)
    connect_args: dict[str, Any] = {}
    kept_params: list[tuple[str, str]] = []
    for k, v in parse_qsl(parsed.query, keep_blank_values=True):
        key_lower = k.lower()
        if key_lower == "sslmode":
            mode = v.strip().lower()
            if mode == "disable":
                connect_args["ssl"] = False
            elif mode in ("require", "verify-ca", "verify-full", "prefer", "allow"):
                connect_args["ssl"] = "require"
        elif key_lower == "channel_binding":
            # Libpq-only parameter; asyncpg handles SCRAM over TLS automatically
            continue
        else:
            kept_params.append((k, v))

    clean_url = urlunsplit(
        (
            parsed.scheme,
            parsed.netloc,
            parsed.path,
            urlencode(kept_params),
            parsed.fragment,
        )
    )
    return clean_url, connect_args


class DatabaseManager:
    """Owns the async SQLAlchemy engine and session factory for the app lifespan."""

    def __init__(self, settings: Settings) -> None:
        url, connect_args = normalize_asyncpg_url(settings.database_url)
        self.engine: AsyncEngine = create_async_engine(
            url,
            connect_args=connect_args,
            pool_size=settings.db_pool_size,
            max_overflow=settings.db_max_overflow,
            pool_pre_ping=True,
            pool_recycle=1800,
            echo=False,
        )
        self.session_factory: async_sessionmaker[AsyncSession] = async_sessionmaker(
            bind=self.engine,
            class_=AsyncSession,
            expire_on_commit=False,
            autoflush=False,
        )

    async def ping(self) -> bool:
        try:
            async with self.engine.connect() as conn:
                result = await conn.execute(text("SELECT 1"))
                return result.scalar() == 1
        except Exception:
            return False

    async def session(self) -> AsyncIterator[AsyncSession]:
        async with self.session_factory() as session:
            try:
                yield session
                if session.in_transaction():
                    await session.commit()
            except BaseException:
                if session.in_transaction():
                    await session.rollback()
                raise

    async def close(self) -> None:
        await self.engine.dispose()

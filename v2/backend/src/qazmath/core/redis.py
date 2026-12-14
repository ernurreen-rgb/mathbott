"""Async Redis client manager and atomic Lua sliding-window rate limiter."""

from __future__ import annotations

import builtins
import math
from dataclasses import dataclass
from typing import Protocol, runtime_checkable

import redis.asyncio as aioredis

from qazmath.core.config import Settings

# Atomic fixed-window counter with millisecond TTL (returns {count, pttl_ms})
_RATE_LIMIT_LUA = """
local current = redis.call('INCR', KEYS[1])
if current == 1 then
    redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
local pttl = redis.call('PTTL', KEYS[1])
return {current, pttl}
"""


@dataclass(frozen=True, slots=True)
class RateLimitDecision:
    allowed: bool
    remaining: int
    retry_after_seconds: int


@runtime_checkable
class AsyncKVStore(Protocol):
    """Minimal async key-value protocol for Redis-backed sessions, OAuth state, and rate limiting."""

    async def ping(self) -> bool: ...
    async def get(self, key: str) -> str | None: ...
    async def set(self, key: str, value: str, *, ex: int | None = None) -> None: ...
    async def getdel(self, key: str) -> str | None: ...
    async def delete(self, *keys: str) -> int: ...
    async def sadd(self, key: str, *members: str) -> int: ...
    async def srem(self, key: str, *members: str) -> int: ...
    async def smembers(self, key: str) -> builtins.set[str]: ...
    async def expire(self, key: str, seconds: int) -> None: ...
    async def check_rate_limit(self, key: str, limit: int, window_seconds: int) -> RateLimitDecision: ...
    async def close(self) -> None: ...


class RedisManager:
    """Owns the async Redis 7 connection pool for sessions, rate limits, and pub/sub."""

    def __init__(self, settings: Settings) -> None:
        self.client: aioredis.Redis = aioredis.from_url(  # type: ignore[no-untyped-call]
            settings.redis_url,
            encoding="utf-8",
            decode_responses=True,
            socket_connect_timeout=5.0,
            socket_timeout=5.0,
            health_check_interval=30,
        )

    async def ping(self) -> bool:
        try:
            res = await self.client.ping()
            return bool(res)
        except Exception:
            return False

    async def get(self, key: str) -> str | None:
        val = await self.client.get(key)
        return str(val) if val is not None else None

    async def set(self, key: str, value: str, *, ex: int | None = None) -> None:
        await self.client.set(key, value, ex=ex)

    async def getdel(self, key: str) -> str | None:
        val = await self.client.getdel(key)
        return str(val) if val is not None else None

    async def delete(self, *keys: str) -> int:
        if not keys:
            return 0
        return int(await self.client.delete(*keys))

    async def sadd(self, key: str, *members: str) -> int:
        if not members:
            return 0
        return int(await self.client.sadd(key, *members))  # type: ignore[misc]

    async def srem(self, key: str, *members: str) -> int:
        if not members:
            return 0
        return int(await self.client.srem(key, *members))  # type: ignore[misc]

    async def smembers(self, key: str) -> builtins.set[str]:
        raw = await self.client.smembers(key)  # type: ignore[misc]
        return {str(m) for m in raw}

    async def expire(self, key: str, seconds: int) -> None:
        await self.client.expire(key, seconds)

    async def check_rate_limit(self, key: str, limit: int, window_seconds: int) -> RateLimitDecision:
        window_ms = max(1000, window_seconds * 1000)
        res = await self.client.eval(_RATE_LIMIT_LUA, 1, key, str(window_ms))  # type: ignore[misc]
        count = int(res[0])
        pttl_ms = max(0, int(res[1]))
        allowed = count <= limit
        remaining = max(0, limit - count)
        retry_after = max(1, math.ceil(pttl_ms / 1000.0)) if not allowed else 0
        return RateLimitDecision(
            allowed=allowed,
            remaining=remaining,
            retry_after_seconds=retry_after,
        )

    async def close(self) -> None:
        await self.client.aclose()

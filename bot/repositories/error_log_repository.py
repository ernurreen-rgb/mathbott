"""
Errors from the API and from students' browsers, grouped (migration 0028_error_log).

record() is called on an error path: it never raises, so a broken database or a missing table
cannot turn one error into two.
"""
from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, Optional

from utils.error_scrub import fingerprint, normalize_path, one_line, scrub

from .base import BaseRepository

logger = logging.getLogger(__name__)

SERIES_DAYS = 14


def _now() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def _iso(value: Any) -> Optional[str]:
    text = str(value or "").strip()
    if not text:
        return None
    try:
        return datetime.fromisoformat(text).strftime("%Y-%m-%dT%H:%M:%SZ")
    except ValueError:
        return None


class ErrorLogRepository(BaseRepository):
    async def _has_table(self, db) -> bool:
        """True once migration 0028 is applied; the API runs safely before it."""
        if getattr(self, "_table_ready", False):
            return True
        async with db.execute("SELECT (to_regclass(current_schema() || '.error_log') IS NOT NULL)::int") as cursor:
            row = await cursor.fetchone()
        ready = bool(row and row[0])
        if ready:
            self._table_ready = True
        return ready

    async def record(
        self,
        *,
        source: str,
        name: str,
        message: str = "",
        path: str = "",
        method: str = "",
        stack: str = "",
        user_agent: str = "",
        release: str = "",
        user_id: Optional[int] = None,
        request_id: str = "",
        now: Optional[datetime] = None,
    ) -> Optional[str]:
        """Count one occurrence; returns its fingerprint, or None when it could not be stored."""
        try:
            moment = now or _now()
            clean_name = one_line(name, 120) or "Error"
            clean_message = one_line(message, 500)
            clean_path = normalize_path(path) if path else ""
            key = fingerprint(source, clean_name, clean_message, clean_path)
            stamp = moment.strftime("%Y-%m-%d %H:%M:%S")
            async with self._connection() as db:
                if not await self._has_table(db):
                    return None
                await db.execute(
                    """INSERT INTO error_log (fingerprint, source, name, message, path, method, stack, user_agent,
                                              release, last_user_id, last_request_id, count, first_seen_at, last_seen_at)
                       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
                       ON CONFLICT (fingerprint) DO UPDATE SET
                           count = error_log.count + 1, last_seen_at = EXCLUDED.last_seen_at,
                           message = EXCLUDED.message, method = EXCLUDED.method, stack = EXCLUDED.stack,
                           user_agent = EXCLUDED.user_agent, release = EXCLUDED.release,
                           last_user_id = EXCLUDED.last_user_id, last_request_id = EXCLUDED.last_request_id,
                           resolved_at = NULL""",
                    (key, source, clean_name, clean_message, clean_path, one_line(method, 8).upper(),
                     scrub(stack, 4000), one_line(user_agent, 300), one_line(release, 64), user_id,
                     one_line(request_id, 64), stamp, stamp),
                )
                await db.execute(
                    """INSERT INTO error_log_days (fingerprint, day, count) VALUES (?, ?, 1)
                       ON CONFLICT (fingerprint, day) DO UPDATE SET count = error_log_days.count + 1""",
                    (key, stamp[:10]),
                )
                await db.commit()
            return key
        except Exception:
            logger.warning("error_log_record_failed", exc_info=True)
            return None

    async def list_errors(
        self, *, source: Optional[str] = None, status: str = "open", limit: int = 200, now: Optional[datetime] = None,
    ) -> Dict[str, Any]:
        moment = now or _now()
        today = moment.date()
        days = [(today - timedelta(days=offset)).isoformat() for offset in range(SERIES_DAYS - 1, -1, -1)]
        where, params = [], []
        if source in ("server", "client"):
            where.append("e.source = ?")
            params.append(source)
        if status == "open":
            where.append("e.resolved_at IS NULL")
        elif status == "resolved":
            where.append("e.resolved_at IS NOT NULL")
        clause = f"WHERE {' AND '.join(where)}" if where else ""
        async with self._connection() as db:
            if not await self._has_table(db):
                return {"ready": False, "days": days, "errors": [], "totals": {"open": 0, "resolved": 0}}
            async with db.execute(
                f"""SELECT e.fingerprint, e.source, e.name, e.message, e.path, e.method, e.stack, e.user_agent,
                           e.release, e.last_request_id, e.count, e.first_seen_at, e.last_seen_at, e.resolved_at,
                           u.nickname
                    FROM error_log e LEFT JOIN users u ON u.id = e.last_user_id
                    {clause}
                    ORDER BY e.last_seen_at DESC, e.fingerprint
                    LIMIT ?""",
                (*params, max(1, min(int(limit), 500))),
            ) as cursor:
                rows = [tuple(row) for row in await cursor.fetchall()]
            keys = [row[0] for row in rows]
            series: Dict[str, Dict[str, int]] = {}
            if keys:
                marks = ", ".join(["?"] * len(keys))
                async with db.execute(
                    f"SELECT fingerprint, day, count FROM error_log_days WHERE fingerprint IN ({marks}) AND day >= ?",
                    (*keys, days[0]),
                ) as cursor:
                    for key, day, count in await cursor.fetchall():
                        series.setdefault(key, {})[day] = int(count)
            async with db.execute(
                "SELECT COUNT(*) FILTER (WHERE resolved_at IS NULL), "
                "COUNT(*) FILTER (WHERE resolved_at IS NOT NULL) FROM error_log"
            ) as cursor:
                open_total, resolved_total = await cursor.fetchone()
        week = set(days[-7:])
        errors = []
        for (key, source_, name, message, path, method, stack, user_agent, release, request_id, count,
             first_seen, last_seen, resolved_at, nickname) in rows:
            by_day = series.get(key, {})
            errors.append({
                "fingerprint": key, "source": source_, "name": name, "message": message, "path": path,
                "method": method, "stack": stack, "user_agent": user_agent, "release": release,
                "last_request_id": request_id, "last_user_nickname": nickname, "count": int(count),
                "today": by_day.get(days[-1], 0), "last_7_days": sum(v for d, v in by_day.items() if d in week),
                "series": [by_day.get(day, 0) for day in days],
                "first_seen_at": _iso(first_seen), "last_seen_at": _iso(last_seen), "resolved_at": _iso(resolved_at),
            })
        return {"ready": True, "days": days, "errors": errors,
                "totals": {"open": int(open_total or 0), "resolved": int(resolved_total or 0)}}

    async def set_resolved(self, key: str, resolved: bool, now: Optional[datetime] = None) -> bool:
        stamp = (now or _now()).strftime("%Y-%m-%d %H:%M:%S") if resolved else None
        async with self._connection() as db:
            if not await self._has_table(db):
                return False
            async with db.execute("UPDATE error_log SET resolved_at = ? WHERE fingerprint = ?", (stamp, key)) as cursor:
                changed = cursor.rowcount > 0
            await db.commit()
        return changed

    async def cleanup_old(self, retention_days: int) -> int:
        """Forget errors not seen for the retention period, and older daily counts."""
        async with self._connection() as db:
            if not await self._has_table(db):
                return 0
            days = max(1, int(retention_days))
            async with db.execute(
                "DELETE FROM error_log WHERE last_seen_at < mathbot_datetime('now', '-' || ? || ' days')", (days,)
            ) as cursor:
                deleted = max(cursor.rowcount, 0)
            await db.execute(
                "DELETE FROM error_log_days WHERE day < mathbot_date('now', '-' || ? || ' days')", (days,)
            )
            await db.commit()
        return deleted

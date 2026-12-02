"""
Announcements to students (migration 0029_announcements): the modules map banner, its dismissals
and the push delivery progress. The rules live in services/announcements.py.
"""
from typing import Any, Dict, List, Optional, Tuple

import storage as db_driver

from .base import BaseRepository

_NOW = "to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')"
_COLUMNS = (
    "a.id, a.title, a.body, a.link_path, a.created_at, a.ended_at, a.push_status, a.push_sent, a.push_failed, "
    "a.push_removed, a.push_started_at, a.push_updated_at, a.push_finished_at"
)
_LIST_COLUMNS = (
    f"{_COLUMNS}, creator.email AS created_by_email, ender.email AS ended_by_email, "
    "(SELECT COUNT(*) FROM announcement_dismissals d WHERE d.announcement_id = a.id) AS dismissed_count"
)
_LIST_FROM = (
    "announcements a LEFT JOIN users creator ON creator.id = a.created_by "
    "LEFT JOIN users ender ON ender.id = a.ended_by"
)
_DEVICE_COLUMNS = ("id", "endpoint", "p256dh", "auth")


class AnnouncementsUnavailableError(Exception):
    """Migration 0029_announcements has not been applied to this database yet."""


class AnnouncementRepository(BaseRepository):
    async def _ready(self, db) -> bool:
        """True once migration 0029 is applied. Production migrates by hand, so the API must run before it."""
        if getattr(self, "_tables_ready", False):
            return True
        async with db.execute(
            "SELECT (to_regclass(current_schema() || '.announcement_dismissals') IS NOT NULL)::int"
        ) as cursor:
            row = await cursor.fetchone()
        ready = bool(row and row[0])
        if ready:
            self._tables_ready = True
        return ready

    async def _require_ready(self, db) -> None:
        if not await self._ready(db):
            raise AnnouncementsUnavailableError()

    @staticmethod
    async def _fetch_one(db, sql: str, params: Tuple[Any, ...]) -> Optional[Dict[str, Any]]:
        db.row_factory = db_driver.Row
        async with db.execute(sql, params) as cursor:
            row = await cursor.fetchone()
        return dict(row) if row else None

    async def create(
        self,
        *,
        title: str,
        body: str,
        link_path: Optional[str],
        created_by: int,
        client_request_id: str,
        push_status: str,
    ) -> Tuple[Dict[str, Any], bool]:
        """Publish an announcement and end the previous ones. Returns (announcement, created);
        created is False when this client_request_id was already used (nothing new is published)."""
        async with self._write_transaction(lock_key="announcements") as db:
            await self._require_ready(db)
            async with db.execute(
                f"""INSERT INTO announcements (title, body, link_path, client_request_id, created_by, push_status,
                                                push_started_at, push_updated_at)
                    VALUES (?, ?, ?, ?, ?, ?,
                            CASE WHEN ? = 'sending' THEN {_NOW} END, CASE WHEN ? = 'sending' THEN {_NOW} END)
                    ON CONFLICT (client_request_id) DO NOTHING
                    RETURNING id""",
                (title, body, link_path, client_request_id, created_by, push_status, push_status, push_status),
            ) as cursor:
                inserted = await cursor.fetchone()
            created = inserted is not None
            if created:
                await db.execute(
                    f"UPDATE announcements SET ended_at = {_NOW}, ended_by = ? WHERE ended_at IS NULL AND id <> ?",
                    (created_by, int(inserted[0])),
                )
            row = await self._fetch_one(
                db, f"SELECT {_LIST_COLUMNS} FROM {_LIST_FROM} WHERE a.client_request_id = ?", (client_request_id,)
            )
        return row, created

    async def get(self, announcement_id: int) -> Optional[Dict[str, Any]]:
        async with self._connection() as db:
            await self._require_ready(db)
            return await self._fetch_one(db, f"SELECT {_LIST_COLUMNS} FROM {_LIST_FROM} WHERE a.id = ?", (announcement_id,))

    async def list_recent(self, limit: int = 50) -> List[Dict[str, Any]]:
        async with self._connection() as db:
            await self._require_ready(db)
            db.row_factory = db_driver.Row
            async with db.execute(
                f"SELECT {_LIST_COLUMNS} FROM {_LIST_FROM} ORDER BY a.id DESC LIMIT ?", (max(1, min(int(limit), 200)),)
            ) as cursor:
                rows = await cursor.fetchall()
        return [dict(row) for row in rows]

    async def get_active(self) -> Optional[Dict[str, Any]]:
        """The announcement students see, or None (also before migration 0029)."""
        async with self._connection() as db:
            if not await self._ready(db):
                return None
            return await self._fetch_one(
                db,
                "SELECT id, title, body, link_path, created_at FROM announcements "
                "WHERE ended_at IS NULL ORDER BY id DESC LIMIT 1",
                (),
            )

    async def end(self, announcement_id: int, ended_by: int) -> Optional[Dict[str, Any]]:
        """Hide the announcement from students. None when there is no such announcement."""
        async with self._write_transaction(lock_key="announcements") as db:
            await self._require_ready(db)
            await db.execute(
                f"UPDATE announcements SET ended_at = {_NOW}, ended_by = ? WHERE id = ? AND ended_at IS NULL",
                (ended_by, announcement_id),
            )
            return await self._fetch_one(db, f"SELECT {_LIST_COLUMNS} FROM {_LIST_FROM} WHERE a.id = ?", (announcement_id,))

    async def is_dismissed(self, announcement_id: int, user_id: int) -> bool:
        async with self._connection() as db:
            if not await self._ready(db):
                return False
            async with db.execute(
                "SELECT 1 FROM announcement_dismissals WHERE announcement_id = ? AND user_id = ?",
                (announcement_id, user_id),
            ) as cursor:
                return await cursor.fetchone() is not None

    async def dismiss(self, announcement_id: int, user_id: int) -> bool:
        """Remember that the student closed the banner. False when there is no such announcement.

        One insert that nothing reads before writing, so it skips the application write lock."""
        async with self._connection() as db:
            if not await self._ready(db):
                return False
            async with db.execute(
                """INSERT INTO announcement_dismissals (announcement_id, user_id)
                   SELECT id, ? FROM announcements WHERE id = ?
                   ON CONFLICT (announcement_id, user_id) DO NOTHING
                   RETURNING announcement_id""",
                (user_id, announcement_id),
            ) as cursor:
                inserted = await cursor.fetchone()
            await db.commit()
            if inserted:
                return True
            async with db.execute("SELECT 1 FROM announcements WHERE id = ?", (announcement_id,)) as cursor:
                return await cursor.fetchone() is not None

    async def push_audience(self) -> Dict[str, int]:
        """Devices (and their students) a push announcement would go to right now."""
        async with self._connection() as db:
            async with db.execute("SELECT COUNT(*), COUNT(DISTINCT user_id) FROM push_subscriptions") as cursor:
                row = await cursor.fetchone()
        return {"devices": int(row[0] or 0) if row else 0, "students": int(row[1] or 0) if row else 0}

    async def resume_push(self, announcement_id: int, *, stale_after_seconds: int) -> bool:
        """Set an unfinished delivery sending again: a partial one, or one whose sender stopped
        (no progress for stale_after_seconds). False when there is nothing to resume."""
        async with self._write_transaction(lock_key="announcements") as db:
            await self._require_ready(db)
            async with db.execute(
                f"""UPDATE announcements SET push_status = 'sending', push_updated_at = {_NOW}, push_finished_at = NULL
                    WHERE id = ? AND (
                        push_status = 'partial'
                        OR (push_status = 'sending'
                            AND (push_updated_at IS NULL
                                 OR push_updated_at < mathbot_datetime('now', '-' || ? || ' seconds')))
                    )
                    RETURNING id""",
                (announcement_id, max(1, int(stale_after_seconds))),
            ) as cursor:
                return await cursor.fetchone() is not None

    async def claim_push_batch(self, announcement_id: int, limit: int) -> List[Dict[str, Any]]:
        """Take the next `limit` devices of a delivery in progress and move its cursor past them.

        The cursor moves before anything is sent, so two senders (a resumed delivery running next
        to a stopped one that woke up) never get the same device."""
        async with self._write_transaction(lock_key=f"announcement_push:{int(announcement_id)}") as db:
            async with db.execute(
                "SELECT push_cursor, push_status FROM announcements WHERE id = ? FOR UPDATE", (announcement_id,)
            ) as cursor:
                state = await cursor.fetchone()
            if not state or state[1] != "sending":
                return []
            async with db.execute(
                "SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE id > ? ORDER BY id LIMIT ?",
                (int(state[0]), max(1, int(limit))),
            ) as cursor:
                rows = await cursor.fetchall()
            if rows:
                await db.execute(
                    f"UPDATE announcements SET push_cursor = ?, push_updated_at = {_NOW} WHERE id = ?",
                    (int(rows[-1][0]), announcement_id),
                )
        return [dict(zip(_DEVICE_COLUMNS, row)) for row in rows]

    async def record_push_results(self, announcement_id: int, *, sent: int, failed: int, removed: int) -> None:
        async with self._write_transaction(lock_key=f"announcement_push:{int(announcement_id)}") as db:
            await db.execute(
                f"""UPDATE announcements
                    SET push_sent = push_sent + ?, push_failed = push_failed + ?, push_removed = push_removed + ?,
                        push_updated_at = {_NOW}
                    WHERE id = ?""",
                (int(sent), int(failed), int(removed), announcement_id),
            )

    async def finish_push(self, announcement_id: int, status: str) -> None:
        """Close a delivery as done, or partial when the time budget ran out first."""
        if status not in ("done", "partial"):
            raise ValueError(f"Unexpected push status: {status!r}")
        async with self._write_transaction(lock_key=f"announcement_push:{int(announcement_id)}") as db:
            await db.execute(
                f"""UPDATE announcements
                    SET push_status = ?, push_updated_at = {_NOW},
                        push_finished_at = CASE WHEN ? = 'done' THEN {_NOW} ELSE push_finished_at END
                    WHERE id = ? AND push_status = 'sending'""",
                (status, status, announcement_id),
            )

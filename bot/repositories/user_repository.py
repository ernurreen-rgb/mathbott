"""
User repository for user-related database operations
"""
from datetime import datetime, timezone
import storage as db_driver
import json
import logging
import re
import secrets
from typing import Optional, Dict, Any, List
from .base import BaseRepository

logger = logging.getLogger(__name__)

ADMIN_ROLE_CONTENT_EDITOR = "content_editor"
ADMIN_ROLE_REVIEWER = "reviewer"
ADMIN_ROLE_SUPER_ADMIN = "super_admin"
ALLOWED_ADMIN_ROLES = {
    ADMIN_ROLE_CONTENT_EDITOR,
    ADMIN_ROLE_REVIEWER,
    ADMIN_ROLE_SUPER_ADMIN,
}
_WEB_USER_ID_ATTEMPTS = 5


def _new_web_telegram_id() -> int:
    """Keep synthetic IDs in the existing negative 32-bit namespace."""
    return -(secrets.randbelow(2**31 - 1) + 1)


class AdminRoleConflictError(Exception):
    """Raised when strict expected admin state does not match current state."""


class LastSuperAdminError(Exception):
    """Raised when operation would remove or demote the last super admin."""


def _normalize_email(email: Optional[str]) -> str:
    return (email or "").strip().lower()


def _normalize_admin_role(role: Optional[str]) -> Optional[str]:
    if role is None:
        return None
    normalized = str(role).strip().lower()
    if not normalized:
        return None
    if normalized not in ALLOWED_ADMIN_ROLES:
        raise ValueError(
            f"Invalid admin role '{role}'. Allowed: {', '.join(sorted(ALLOWED_ADMIN_ROLES))}"
        )
    return normalized


_VISIT_PATH_DEDUPE_SECONDS = 300


def normalize_visit_path(raw: Optional[str]) -> Optional[str]:
    """Normalize an in-app route path (no query/hash/origin), or None if invalid."""
    if not isinstance(raw, str) or "\x00" in raw:
        return None
    cleaned = raw.strip().split("?", 1)[0].split("#", 1)[0].strip()
    if not cleaned.startswith("/") or cleaned.startswith("//") or cleaned.startswith("/\\"):
        return None
    if not cleaned.isascii() or any(ch.isspace() or ord(ch) < 32 or ord(ch) == 127 for ch in cleaned):
        return None
    cleaned = re.sub(r"/{2,}", "/", cleaned)
    if len(cleaned) > 1 and cleaned.endswith("/"):
        cleaned = cleaned[:-1]
    if cleaned.startswith("/api/"):
        return None
    return cleaned[:160]


def _should_log_page_visit(
    last_path: Optional[str],
    last_visited_at: Optional[str],
    next_path: str,
    now_utc: Optional[datetime] = None,
) -> bool:
    if last_path != next_path:
        return True
    if not last_visited_at:
        return True
    try:
        previous = datetime.fromisoformat(str(last_visited_at).replace("Z", "+00:00"))
    except ValueError:
        return True
    if previous.tzinfo is not None:
        previous = previous.astimezone(timezone.utc).replace(tzinfo=None)
    current = (now_utc or datetime.now(timezone.utc))
    if current.tzinfo is not None:
        current = current.astimezone(timezone.utc).replace(tzinfo=None)
    return (current - previous).total_seconds() >= _VISIT_PATH_DEDUPE_SECONDS


class UserRepository(BaseRepository):
    """Repository for user operations"""

    async def _persist_presence_activity(self, db, user_id: int, clean_path: Optional[str]) -> None:
        # Every page of the site sends its path. A heartbeat without one (or with an unusable one)
        # comes from a tab still running the site from before page tracking (2026-11-18): such a
        # tab pings from the background for days and made a student who opens nothing look active
        # every day. It is not activity, so it changes nothing.
        if clean_path is None:
            return
        track_pages = await self._has_page_visit_tracking(db)
        if track_pages:
            # Single atomic round-trip: update last_active/last_seen_path and conditionally append
            # a deduplicated page visit using idx_user_page_visits_user_time (user_id, visited_at DESC, id DESC).
            await db.execute(
                f"""
                WITH updated_user AS (
                    UPDATE users
                    SET last_active = mathbot_datetime('now'), last_seen_path = ?
                    WHERE id = ?
                    RETURNING id
                ),
                last_visit AS (
                    SELECT path, visited_at
                    FROM user_page_visits
                    WHERE user_id = ?
                    ORDER BY visited_at DESC, id DESC
                    LIMIT 1
                )
                INSERT INTO user_page_visits (user_id, path)
                SELECT u.id, ?
                FROM updated_user u
                LEFT JOIN last_visit lv ON TRUE
                WHERE lv.path IS NULL
                   OR lv.path <> ?
                   OR mathbot_timestamp(lv.visited_at) IS NULL
                   OR mathbot_timestamp(lv.visited_at)
                      <= mathbot_timestamp('now') - interval '{int(_VISIT_PATH_DEDUPE_SECONDS)} seconds'
                """,
                (clean_path, user_id, user_id, clean_path, clean_path),
            )
        else:
            await db.execute("UPDATE users SET last_active = mathbot_datetime('now') WHERE id = ?", (user_id,))

    async def record_presence_activity(self, user_id: int, path: Optional[str] = None) -> None:
        """Persist last_active and deduplicated page visit telemetry for WebSocket presence (H-31)."""
        clean_path = normalize_visit_path(path)
        async with self._connection() as db:
            db.row_factory = db_driver.Row
            await self._persist_presence_activity(db, user_id, clean_path)
            await db.commit()

    async def heartbeat_presence(self, user_id: int, path: Optional[str] = None) -> List[Dict[str, Any]]:
        """Persist activity and a deduplicated page visit for hosted presence; return who is online.

        A heartbeat without a page path records nothing (see _persist_presence_activity)."""
        clean_path = normalize_visit_path(path)

        async def operation():
            async with self._connection() as db:
                db.row_factory = db_driver.Row
                await self._persist_presence_activity(db, user_id, clean_path)
                async with db.execute("""SELECT id, nickname FROM users
                    WHERE last_active >= mathbot_datetime('now', '-70 seconds')
                    ORDER BY id""") as cursor:
                    users = [dict(row) for row in await cursor.fetchall()]
                await db.commit()
                return users
        # Not behind the process write lock: every student sends this every 25 seconds, and it only
        # touches the student's own row and visit log, so it must not queue behind answer checks.
        return await operation()

    async def cleanup_old_page_visits(self, retention_days: int) -> int:
        """Delete page visits older than the retention period; users.last_seen_path stays."""
        async def operation() -> int:
            async with self._connection() as db:
                if not await self._has_page_visit_tracking(db):
                    return 0
                cursor = await db.execute(
                    "DELETE FROM user_page_visits WHERE visited_at < mathbot_datetime('now', '-' || ? || ' days')",
                    (max(1, int(retention_days)),),
                )
                await db.commit()
                return int(cursor.rowcount or 0)

        return await self._run_with_write_lock(operation)

    async def get_user_by_email(self, email: str) -> Optional[Dict[str, Any]]:
        """Get user by email"""
        normalized_email = _normalize_email(email)
        if not normalized_email:
            return None
        async with self._connection() as db:
            db.row_factory = db_driver.Row
            async with db.execute(
                "SELECT * FROM users WHERE LOWER(email) = ?", (normalized_email,)
            ) as cursor:
                row = await cursor.fetchone()
                return dict(row) if row else None

    async def get_user_by_id(self, user_id: int) -> Optional[Dict[str, Any]]:
        """Get user by ID"""
        async with self._connection() as db:
            db.row_factory = db_driver.Row
            async with db.execute(
                "SELECT * FROM users WHERE id = ?", (user_id,)
            ) as cursor:
                row = await cursor.fetchone()
                return dict(row) if row else None

    async def create_user_by_email(self, email: str, check_admin_email: Optional[str] = None) -> Dict[str, Any]:
        """Atomically get or create a web user without overwriting existing state."""
        normalized_email = _normalize_email(email)
        if not normalized_email:
            raise ValueError("email is required")
        async with self._write_transaction(lock_key=f"user_email:{normalized_email}") as db:
            db.row_factory = db_driver.Row
            # Check if user already exists
            async with db.execute(
                "SELECT * FROM users WHERE LOWER(email) = ?", (normalized_email,)
            ) as cursor:
                existing = await cursor.fetchone()
                if existing:
                    return dict(existing)
            
            # Check if this email should be admin
            is_admin = False
            admin_role = None
            if check_admin_email and normalized_email == _normalize_email(check_admin_email):
                is_admin = True
                admin_role = ADMIN_ROLE_SUPER_ADMIN
            
            for _ in range(_WEB_USER_ID_ATTEMPTS):
                dummy_telegram_id = _new_web_telegram_id()
                try:
                    await db.execute(
                        """INSERT INTO users (telegram_id, email, is_admin, admin_role)
                           VALUES (?, ?, ?, ?) ON CONFLICT(email) DO NOTHING""",
                        (dummy_telegram_id, normalized_email, 1 if is_admin else 0, admin_role),
                    )
                except db_driver.IntegrityError:
                    # An independent writer may have created the email, or the
                    # synthetic ID may already belong to a different user.
                    async with db.execute("SELECT * FROM users WHERE LOWER(email) = ?", (normalized_email,)) as cursor:
                        existing = await cursor.fetchone()
                    if existing:
                        return dict(existing)
                    async with db.execute("SELECT id FROM users WHERE telegram_id = ?", (dummy_telegram_id,)) as cursor:
                        collision = await cursor.fetchone()
                    if not collision:
                        raise
                    continue

                async with db.execute("SELECT * FROM users WHERE LOWER(email) = ?", (normalized_email,)) as cursor:
                    row = await cursor.fetchone()
                if row is None:
                    raise RuntimeError("User creation did not return a user")
                return dict(row)
            raise RuntimeError("Unable to allocate a unique web user ID")

    async def update_user_nickname(self, email: str, nickname: str):
        """Update user nickname"""
        normalized_email = _normalize_email(email)
        if not normalized_email:
            return
        async with self._connection() as db:
            await db.execute(
                "UPDATE users SET nickname = ? WHERE LOWER(email) = ?",
                (nickname, normalized_email)
            )
            await db.commit()

    async def update_user_language(self, email: str, language: str):
        """Store the student's interface language ('kk' or 'ru')."""
        normalized_email = _normalize_email(email)
        if not normalized_email:
            return
        async with self._connection() as db:
            await db.execute(
                "UPDATE users SET language = ? WHERE LOWER(email) = ?",
                (language, normalized_email)
            )
            await db.commit()

    async def get_recent_activity_timestamps(
        self,
        user_id: int,
        *,
        lookback_days: int = 10,
    ) -> List[str]:
        """Return recent solve/completion timestamps used by the profile week bar."""
        window_days = max(1, min(int(lookback_days), 30))
        window_expr = f"-{window_days} days"

        async with self._connection() as db:
            async with db.execute(
                """
                SELECT event_at
                FROM (
                    SELECT completed_at AS event_at
                    FROM user_progress
                    WHERE user_id = ?
                      AND status = 'completed'
                      AND completed_at IS NOT NULL
                      AND mathbot_datetime(completed_at) >= mathbot_datetime('now', ?)

                    UNION ALL

                    SELECT completed_at AS event_at
                    FROM trial_test_results
                    WHERE user_id = ?
                      AND completed_at IS NOT NULL
                      AND mathbot_datetime(completed_at) >= mathbot_datetime('now', ?)
                ) recent_activity
                ORDER BY mathbot_datetime(event_at) DESC
                LIMIT 100
                """,
                (user_id, window_expr, user_id, window_expr),
            ) as cursor:
                rows = await cursor.fetchall()

        return [str(row[0]) for row in rows if row and row[0]]

    async def list_admin_users(
        self,
        *,
        search: Optional[str] = None,
        role: Optional[str] = None,
        limit: int = 20,
        offset: int = 0,
    ) -> Dict[str, Any]:
        """List admin users with RBAC roles."""
        async with self._connection() as db:
            db.row_factory = db_driver.Row
            roles = sorted(ALLOWED_ADMIN_ROLES)
            where = [
                "is_admin = 1",
                "email IS NOT NULL",
                f"admin_role IN ({','.join(['?'] * len(roles))})",
            ]
            params: List[Any] = [*roles]

            cleaned_search = " ".join((search or "").strip().split()).lower()
            if cleaned_search:
                where.append("LOWER(email) LIKE ? ESCAPE '\\'")
                params.append(self._contains_like_pattern(cleaned_search))

            normalized_role = _normalize_admin_role(role) if role is not None else None
            if normalized_role:
                where.append("admin_role = ?")
                params.append(normalized_role)

            where_clause = " AND ".join(where)
            async with db.execute(
                f"SELECT COUNT(*) FROM users WHERE {where_clause}",
                params,
            ) as cursor:
                row = await cursor.fetchone()
                total = int(row[0]) if row else 0

            async with db.execute(
                f"""
                SELECT id, email, admin_role, created_at, last_active
                FROM users
                WHERE {where_clause}
                ORDER BY last_active DESC, id DESC
                LIMIT ? OFFSET ?
                """,
                [*params, limit, offset],
            ) as cursor:
                rows = await cursor.fetchall()

            items: List[Dict[str, Any]] = []
            for row in rows:
                item = dict(row)
                item["role"] = item.pop("admin_role")
                items.append(item)

            return {
                "items": items,
                "total": total,
                "limit": limit,
                "offset": offset,
                "has_more": (offset + limit) < total,
            }

    async def get_admin_audit_log_by_id(self, audit_id: int) -> Optional[Dict[str, Any]]:
        """Get one admin audit row by id."""
        async with self._connection() as db:
            db.row_factory = db_driver.Row
            async with db.execute(
                """
                SELECT id, domain, action, entity_type, entity_id, actor_user_id, actor_email,
                       summary, changed_fields_json, metadata_json, created_at
                FROM admin_audit_logs
                WHERE id = ?
                """,
                (audit_id,),
            ) as cursor:
                row = await cursor.fetchone()
            if not row:
                return None
            item = dict(row)
            try:
                item["changed_fields"] = json.loads(item.pop("changed_fields_json", "[]") or "[]")
            except Exception:
                item["changed_fields"] = []
            try:
                item["metadata"] = json.loads(item.pop("metadata_json", "{}") or "{}")
            except Exception:
                item["metadata"] = {}
            return item

    async def is_admin(self, user_id: Optional[int] = None, email: Optional[str] = None) -> bool:
        """Check if user is admin"""
        async with self._connection() as db:
            if user_id:
                async with db.execute(
                    "SELECT is_admin FROM users WHERE id = ?", (user_id,)
                ) as cursor:
                    row = await cursor.fetchone()
                    return bool(row[0]) if row else False
            elif email:
                normalized_email = _normalize_email(email)
                if not normalized_email:
                    return False
                async with db.execute(
                    "SELECT is_admin FROM users WHERE LOWER(email) = ?", (normalized_email,)
                ) as cursor:
                    row = await cursor.fetchone()
                    return bool(row[0]) if row else False
            return False

    @staticmethod
    async def _ensure_not_removing_last_super_admin(
        db: db_driver.Connection,
        *,
        target_where_sql: str,
        target_param: Any,
        new_is_admin: bool,
        new_role: Optional[str],
    ) -> None:
        if new_is_admin and new_role == ADMIN_ROLE_SUPER_ADMIN:
            return
        async with db.execute(
            f"SELECT id, is_admin, admin_role FROM users WHERE {target_where_sql}",
            (target_param,),
        ) as cursor:
            rows = await cursor.fetchall()
        demotes_super = False
        for row in rows:
            is_adm = bool(row["is_admin"] if hasattr(row, "keys") else row[1])
            raw_role = row["admin_role"] if hasattr(row, "keys") else row[2]
            try:
                norm_role = _normalize_admin_role(raw_role)
            except ValueError:
                norm_role = None
            if is_adm and norm_role == ADMIN_ROLE_SUPER_ADMIN:
                demotes_super = True
                break
        if not demotes_super:
            return
        async with db.execute(
            "SELECT COUNT(*) FROM users WHERE is_admin = 1 AND admin_role = ?",
            (ADMIN_ROLE_SUPER_ADMIN,),
        ) as count_cursor:
            count_row = await count_cursor.fetchone()
        super_admin_count = int(count_row[0]) if count_row else 0
        if super_admin_count <= 1:
            raise LastSuperAdminError("At least one super_admin must remain")

    async def set_admin(self, user_id: Optional[int] = None, email: Optional[str] = None, is_admin: bool = True):
        """Set admin status for user (protected against removing the last super_admin)."""
        if not user_id and not email:
            return
        normalized_email = _normalize_email(email) if email else ""
        if not user_id and not normalized_email:
            return
        async with self._write_transaction(lock_key="admin_roles") as db:
            if user_id:
                if not is_admin:
                    await self._ensure_not_removing_last_super_admin(
                        db,
                        target_where_sql="id = ?",
                        target_param=user_id,
                        new_is_admin=False,
                        new_role=None,
                    )
                    await db.execute(
                        "UPDATE users SET is_admin = 0, admin_role = NULL WHERE id = ?",
                        (user_id,),
                    )
                else:
                    await db.execute(
                        """
                        UPDATE users
                        SET is_admin = 1,
                            admin_role = COALESCE(NULLIF(TRIM(admin_role), ''), ?)
                        WHERE id = ?
                        """,
                        (ADMIN_ROLE_SUPER_ADMIN, user_id),
                    )
            else:
                if not is_admin:
                    await self._ensure_not_removing_last_super_admin(
                        db,
                        target_where_sql="LOWER(email) = ?",
                        target_param=normalized_email,
                        new_is_admin=False,
                        new_role=None,
                    )
                    await db.execute(
                        "UPDATE users SET is_admin = 0, admin_role = NULL WHERE LOWER(email) = ?",
                        (normalized_email,),
                    )
                else:
                    await db.execute(
                        """
                        UPDATE users
                        SET is_admin = 1,
                            admin_role = COALESCE(NULLIF(TRIM(admin_role), ''), ?)
                        WHERE LOWER(email) = ?
                        """,
                        (ADMIN_ROLE_SUPER_ADMIN, normalized_email),
                    )

    async def get_admin_role(self, user_id: Optional[int] = None, email: Optional[str] = None) -> Optional[str]:
        """Get normalized admin role for user."""
        async with self._connection() as db:
            row = None
            if user_id:
                async with db.execute(
                    "SELECT admin_role FROM users WHERE id = ?",
                    (user_id,),
                ) as cursor:
                    row = await cursor.fetchone()
            elif email:
                normalized_email = _normalize_email(email)
                if not normalized_email:
                    return None
                async with db.execute(
                    "SELECT admin_role FROM users WHERE LOWER(email) = ?",
                    (normalized_email,),
                ) as cursor:
                    row = await cursor.fetchone()
            if not row:
                return None
            try:
                return _normalize_admin_role(row[0])
            except ValueError:
                logger.warning("Invalid admin_role in DB for user_id=%s email=%s", user_id, email)
                return None

    async def set_admin_role(
        self,
        *,
        role: Optional[str],
        user_id: Optional[int] = None,
        email: Optional[str] = None,
    ) -> None:
        """Set admin role (and sync is_admin flag; protected against removing the last super_admin)."""
        normalized_role = _normalize_admin_role(role)
        is_admin_value = 1 if normalized_role else 0
        if not user_id and not email:
            return
        normalized_email = _normalize_email(email) if email else ""
        if not user_id and not normalized_email:
            return
        async with self._write_transaction(lock_key="admin_roles") as db:
            if user_id:
                await self._ensure_not_removing_last_super_admin(
                    db,
                    target_where_sql="id = ?",
                    target_param=user_id,
                    new_is_admin=bool(is_admin_value),
                    new_role=normalized_role,
                )
                await db.execute(
                    "UPDATE users SET is_admin = ?, admin_role = ? WHERE id = ?",
                    (is_admin_value, normalized_role, user_id),
                )
            else:
                await self._ensure_not_removing_last_super_admin(
                    db,
                    target_where_sql="LOWER(email) = ?",
                    target_param=normalized_email,
                    new_is_admin=bool(is_admin_value),
                    new_role=normalized_role,
                )
                await db.execute(
                    "UPDATE users SET is_admin = ?, admin_role = ? WHERE LOWER(email) = ?",
                    (is_admin_value, normalized_role, normalized_email),
                )

    async def set_admin_with_role(
        self,
        *,
        is_admin: bool,
        role: Optional[str] = None,
        user_id: Optional[int] = None,
        email: Optional[str] = None,
    ) -> None:
        """Set admin flag and role atomically."""
        normalized_role = _normalize_admin_role(role)
        effective_role = normalized_role
        if is_admin and effective_role is None:
            effective_role = ADMIN_ROLE_SUPER_ADMIN
        if not is_admin:
            effective_role = None
        await self.set_admin_role(role=effective_role, user_id=user_id, email=email)

    async def change_admin_role_with_audit(
        self,
        *,
        target_email: str,
        role: Optional[str],
        set_admin: bool,
        actor_user_id: Optional[int],
        actor_email: Optional[str],
        source: str,
        actor_verified: bool,
        expected_current_role: Optional[str] = None,
        expected_current_is_admin: Optional[bool] = None,
        restored_from_audit_id: Optional[int] = None,
    ) -> Dict[str, Any]:
        """Set admin role flag and persist role_change audit event on real changes."""
        normalized_role: Optional[str] = None
        if set_admin:
            normalized_role = _normalize_admin_role(role)
            if normalized_role is None:
                raise ValueError("role is required")
        else:
            normalized_role = None

        normalized_expected_role: Optional[str] = None
        if expected_current_role is not None:
            normalized_expected_role = _normalize_admin_role(expected_current_role)
        if expected_current_is_admin is not None and not isinstance(expected_current_is_admin, bool):
            raise ValueError("expected_current_is_admin must be boolean")

        normalized_target_email = " ".join((target_email or "").strip().split()).lower()
        if not normalized_target_email:
            raise ValueError("target_email is required")

        normalized_actor_email = " ".join((actor_email or "").strip().split()).lower() or "unknown"

        async with self._write_transaction(lock_key="admin_roles") as db:
            db.row_factory = db_driver.Row
            async with db.execute(
                "SELECT id, email, is_admin, admin_role FROM users WHERE LOWER(email) = ?",
                (normalized_target_email,),
            ) as cursor:
                row = await cursor.fetchone()

            if not row:
                raise ValueError("Target user not found")

            target_user_id = int(row["id"])
            target_user_email = row["email"] or normalized_target_email
            previous_is_admin = bool(row["is_admin"])

            try:
                previous_role = _normalize_admin_role(row["admin_role"])
            except ValueError:
                logger.warning(
                    "Invalid existing admin_role while changing role for user_id=%s email=%s",
                    target_user_id,
                    target_user_email,
                )
                previous_role = None

            if expected_current_is_admin is not None and previous_is_admin != expected_current_is_admin:
                raise AdminRoleConflictError("Expected current is_admin does not match target user state")
            if expected_current_role is not None and previous_role != normalized_expected_role:
                raise AdminRoleConflictError("Expected current role does not match target user state")

            new_is_admin = bool(set_admin)
            if previous_role == ADMIN_ROLE_SUPER_ADMIN and (not new_is_admin or normalized_role != ADMIN_ROLE_SUPER_ADMIN):
                async with db.execute(
                    """
                    SELECT COUNT(*)
                    FROM users
                    WHERE is_admin = 1
                      AND admin_role = ?
                    """,
                    (ADMIN_ROLE_SUPER_ADMIN,),
                ) as count_cursor:
                    count_row = await count_cursor.fetchone()
                super_admin_count = int(count_row[0]) if count_row else 0
                if super_admin_count <= 1:
                    raise LastSuperAdminError("At least one super_admin must remain")

            changed = (previous_is_admin != new_is_admin) or (previous_role != normalized_role)
            result: Dict[str, Any] = {
                "changed": changed,
                "previous_role": previous_role,
                "new_role": normalized_role,
                "previous_is_admin": previous_is_admin,
                "new_is_admin": new_is_admin,
                "target_user": {
                    "id": target_user_id,
                    "email": target_user_email,
                    "previous_role": previous_role,
                    "new_role": normalized_role,
                    "previous_is_admin": previous_is_admin,
                    "new_is_admin": new_is_admin,
                },
                "audit_id": None,
            }

            if not changed:
                return result

            if new_is_admin:
                await db.execute(
                    "UPDATE users SET is_admin = 1, admin_role = ? WHERE id = ?",
                    (normalized_role, target_user_id),
                )
            else:
                await db.execute(
                    "UPDATE users SET is_admin = 0, admin_role = NULL WHERE id = ?",
                    (target_user_id,),
                )

            from_display = previous_role if previous_role is not None else "null"
            to_display = normalized_role if normalized_role is not None else "null"
            if new_is_admin:
                summary = f"Role changed for {target_user_email}: {from_display} -> {to_display}"
            else:
                summary = f"Admin access removed for {target_user_email}: {from_display} -> null"

            changed_fields: List[str] = []
            if previous_is_admin != new_is_admin:
                changed_fields.append("is_admin")
            if previous_role != normalized_role:
                changed_fields.append("admin_role")

            metadata = {
                "target_user_id": target_user_id,
                "target_email": target_user_email,
                "from_role": previous_role,
                "to_role": normalized_role,
                "from_is_admin": previous_is_admin,
                "to_is_admin": new_is_admin,
                "source": source,
                "actor_verified": bool(actor_verified),
            }
            if restored_from_audit_id is not None:
                metadata["restored_from_audit_id"] = int(restored_from_audit_id)
            if expected_current_role is not None:
                metadata["restore_expected_to_role"] = normalized_expected_role
            if expected_current_is_admin is not None:
                metadata["restore_expected_to_is_admin"] = bool(expected_current_is_admin)
            audit_cursor = await db.execute(
                """
                INSERT INTO admin_audit_logs
                (
                    domain, action, entity_type, entity_id,
                    actor_user_id, actor_email, summary,
                    changed_fields_json, metadata_json
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    "bank",
                    "role_change",
                    "admin_user",
                    target_user_id,
                    actor_user_id,
                    normalized_actor_email,
                    summary,
                    json.dumps(changed_fields, ensure_ascii=False),
                    json.dumps(metadata, ensure_ascii=False),
                ),
            )
            result["audit_id"] = int(audit_cursor.lastrowid)
            return result

    async def record_task_completion_once(
        self,
        *,
        user_id: int,
        completion_key: str,
        bank_task_id: Optional[int],
        source: str,
        source_ref_id: Optional[int],
    ) -> Dict[str, Any]:
        """Increment solved count once per unique exercise, without awarding points."""
        from utils.learning_progress import insert_task_completion
        async with self._write_transaction() as db:
            recorded = await insert_task_completion(
                db, user_id=user_id, completion_key=completion_key, bank_task_id=bank_task_id,
                source=source, source_ref_id=source_ref_id,
            )
            if recorded:
                await db.execute(
                    "UPDATE users SET total_solved = total_solved + 1, last_active = mathbot_datetime('now') WHERE id = ?",
                    (user_id,),
                )
            return {"recorded": recorded}

    async def update_streak(self, user_id: int):
        """Update user streak - increment if solved today or yesterday, reset if longer gap"""
        from utils.learning_progress import calculate_next_streak
        try:
            async with self._write_transaction() as db:
                async with db.execute(
                    "SELECT streak, last_streak_date FROM users WHERE id = ?", (user_id,)
                ) as cursor:
                    row = await cursor.fetchone()
                    if not row:
                        return None

                current_streak = int(row[0] or 0)
                new_streak, streak_date = calculate_next_streak(current_streak, row[1])
                await db.execute(
                    "UPDATE users SET streak = ?, last_streak_date = ? WHERE id = ?",
                    (new_streak, streak_date, user_id),
                )
                return current_streak, new_streak
        except Exception as e:
            logger.error(f"Error updating streak for user {user_id}: {e}", exc_info=True)

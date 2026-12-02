"""Announcements from the admin panel to every student.

A super admin publishes a title, a short text and optionally a link to a page of the site. It is
shown as a banner on the modules map (riding on GET /api/modules/map?include=announcement, so the
banner costs no extra request) until a newer one replaces it or an admin ends it, and it can go
out as a Web Push notification to every device in push_subscriptions, with the sending code of
the streak reminder (services/streak_reminders.py).

The checks below are plain functions so they are tested without a database.
"""
from __future__ import annotations

import asyncio
import logging
import re
import time
import unicodedata
from typing import Any, Awaitable, Callable, Dict, List, Optional
from urllib.parse import urlsplit

from services.streak_reminders import _NoRedirectSession, _vapid_key, push_enabled, send_push
from utils.cache import cache

logger = logging.getLogger(__name__)

TITLE_MAX = 80
BODY_MAX = 300
LINK_MAX = 200
CLIENT_REQUEST_ID_RE = re.compile(r"^[A-Za-z0-9_-]{8,64}$")

# What the modules map shows is the same for everyone, so each API instance reads it at most
# once a minute; an admin's change shows on other instances within that minute.
ACTIVE_CACHE_KEY = "announcements:active"
ACTIVE_CACHE_TTL_SECONDS = 60
DISMISSED_CACHE_TTL_SECONDS = 120

DEFAULT_URL = "/modules"
# A push service may keep an undelivered announcement for a day (phone off, no network).
PUSH_TTL_SECONDS = 24 * 60 * 60
# Small batches: the time budget is checked between batches, and a batch of 40 at 20 at a time
# takes at most two send timeouts (2 x 10 s) even when every push service is slow.
BATCH_SIZE = 40
CONCURRENCY = 20
# The API function may run for 60 s and the site's proxy waits 55 s; stop claiming new batches
# well before that (30 s + at most 20 s for the last batch). What is left is sent with
# «Жіберуді жалғастыру» (resume) on the admin page.
TIME_BUDGET_SECONDS = 30
# A delivery with no progress for this long lost its sender (the function was stopped).
STALE_SENDING_SECONDS = 90

Sender = Callable[..., Awaitable[str]]


class AnnouncementValidationError(ValueError):
    """The admin's input cannot be published; the message is shown in the admin panel (Kazakh)."""


def _without_control_characters(value: str, *, keep_newlines: bool) -> str:
    out = []
    for ch in value:
        if ch == "\n" and keep_newlines:
            out.append(ch)
        elif ch in "\t\n\r\v\f":
            out.append(" ")
        elif unicodedata.category(ch) in ("Cc", "Cf", "Cs", "Co") and ch not in "‌‍":
            continue  # Control, invisible format (bidi overrides), surrogates and private-use characters.
        else:
            out.append(ch)
    return "".join(out)


def clean_title(value: Any) -> str:
    text = _without_control_characters(str(value or ""), keep_newlines=False)
    text = " ".join(text.split())
    if not text:
        raise AnnouncementValidationError("Тақырыпты жазыңыз.")
    if len(text) > TITLE_MAX:
        raise AnnouncementValidationError(f"Тақырып {TITLE_MAX} таңбадан аспауы керек.")
    return text


def clean_body(value: Any) -> str:
    text = str(value or "").replace("\r\n", "\n").replace("\r", "\n")
    text = _without_control_characters(text, keep_newlines=True)
    lines = [" ".join(line.split()) for line in text.split("\n")]
    text = re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip()
    if not text:
        raise AnnouncementValidationError("Мәтінді жазыңыз.")
    if len(text) > BODY_MAX:
        raise AnnouncementValidationError(f"Мәтін {BODY_MAX} таңбадан аспауы керек.")
    return text


_LINK_RE = re.compile(r"^/[A-Za-z0-9\-._~/?#\[\]@!$&'()*+,;=%]*$")


def clean_link_path(value: Any) -> Optional[str]:
    """A path inside the site ("/modules/3", "/trial-test?tab=history") or None.

    Never another site: no scheme, no "//host", no backslashes, no /api. The service worker and the
    banner check the same again (web/public/sw.js safeAppPath, web/lib/announcements.ts)."""
    text = str(value or "").strip()
    if not text:
        return None
    error = AnnouncementValidationError("Сілтеме сайттың ішіндегі бет болуы керек, мысалы /modules/1.")
    if len(text) > LINK_MAX:
        raise AnnouncementValidationError(f"Сілтеме {LINK_MAX} таңбадан аспауы керек.")
    if not _LINK_RE.fullmatch(text) or text.startswith("//"):
        raise error
    try:
        parts = urlsplit(text)
    except ValueError as exc:
        raise error from exc
    path = parts.path
    if parts.scheme or parts.netloc or not path.startswith("/") or path.startswith("//"):
        raise error
    segments = [segment for segment in path.split("/") if segment]
    if any(segment in (".", "..") for segment in segments) or (segments and segments[0] == "api"):
        raise error
    return text


def clean_client_request_id(value: Any) -> str:
    text = str(value or "").strip()
    if not CLIENT_REQUEST_ID_RE.fullmatch(text):
        raise AnnouncementValidationError("Сұрау идентификаторы қате.")
    return text


def push_payload(announcement: Dict[str, Any]) -> Dict[str, Any]:
    """What the service worker shows (web/public/sw.js). One tag per announcement: sending it again
    replaces the notification instead of adding a second one. A link opens in a new window, so a
    lesson open in another tab is not interrupted."""
    link = announcement.get("link_path")
    return {
        "title": announcement["title"],
        "body": announcement["body"],
        "url": link or DEFAULT_URL,
        "tag": f"announcement-{int(announcement['id'])}",
        "open": bool(link),
    }


def public_announcement(announcement: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    """The fields a student's page gets."""
    if not announcement:
        return None
    return {
        "id": int(announcement["id"]),
        "title": announcement["title"],
        "body": announcement["body"],
        "link_path": announcement.get("link_path") or None,
        "created_at": announcement.get("created_at"),
    }


def admin_announcement(row: Dict[str, Any]) -> Dict[str, Any]:
    """An announcement as the admin page lists it."""
    status = row.get("push_status") or "none"
    stale = False
    if status == "sending":
        stale = _older_than(row.get("push_updated_at"), STALE_SENDING_SECONDS)
    return {
        "id": int(row["id"]),
        "title": row["title"],
        "body": row["body"],
        "link_path": row.get("link_path") or None,
        "created_at": row.get("created_at"),
        "created_by_email": row.get("created_by_email"),
        "ended_at": row.get("ended_at"),
        "ended_by_email": row.get("ended_by_email"),
        "active": not row.get("ended_at"),
        "dismissed_count": int(row.get("dismissed_count") or 0),
        "push": {
            "status": status,
            "sent": int(row.get("push_sent") or 0),
            "failed": int(row.get("push_failed") or 0),
            "removed": int(row.get("push_removed") or 0),
            "started_at": row.get("push_started_at"),
            "finished_at": row.get("push_finished_at"),
            "can_resume": status == "partial" or stale,
        },
    }


def _older_than(timestamp: Any, seconds: float, *, now: Optional[float] = None) -> bool:
    """True when a "YYYY-MM-DD HH:MM:SS" UTC timestamp is more than `seconds` old (or missing)."""
    from datetime import datetime, timezone

    if not timestamp:
        return True
    try:
        moment = datetime.strptime(str(timestamp)[:19], "%Y-%m-%d %H:%M:%S").replace(tzinfo=timezone.utc)
    except ValueError:
        return True
    current = now if now is not None else time.time()
    return current - moment.timestamp() > seconds


def forget_active_announcement() -> None:
    """After a change on this instance; the others pick it up within ACTIVE_CACHE_TTL_SECONDS."""
    cache.delete(ACTIVE_CACHE_KEY)


async def active_announcement(db) -> Optional[Dict[str, Any]]:
    cached = cache.get(ACTIVE_CACHE_KEY)
    if cached is not None:
        return cached["value"]
    value = public_announcement(await db.announcements.get_active())
    cache.set(ACTIVE_CACHE_KEY, {"value": value}, ttl=ACTIVE_CACHE_TTL_SECONDS)
    return value


def _dismissed_key(announcement_id: int, user_id: int) -> str:
    return f"announcements:dismissed:{int(announcement_id)}:{int(user_id)}"


def remember_dismissal(announcement_id: int, user_id: int) -> None:
    cache.set(_dismissed_key(announcement_id, user_id), True, ttl=DISMISSED_CACHE_TTL_SECONDS)


async def announcement_for_user(db, user_id: Optional[int]) -> Optional[Dict[str, Any]]:
    """The banner for this student: the active announcement unless they closed it.

    Never fails the modules map: on any error the map is shown without a banner."""
    try:
        announcement = await active_announcement(db)
        if not announcement or not user_id:
            return announcement
        key = _dismissed_key(announcement["id"], user_id)
        dismissed = cache.get(key)
        if dismissed is None:
            dismissed = await db.announcements.is_dismissed(announcement["id"], int(user_id))
            cache.set(key, bool(dismissed), ttl=DISMISSED_CACHE_TTL_SECONDS)
        return None if dismissed else announcement
    except Exception:
        logger.exception("Announcement lookup failed; the modules map is shown without it")
        return None


async def deliver_push(
    db,
    announcement: Dict[str, Any],
    *,
    sender: Optional[Sender] = None,
    batch_size: int = BATCH_SIZE,
    time_budget_seconds: float = TIME_BUDGET_SECONDS,
    clock: Callable[[], float] = time.monotonic,
) -> Dict[str, Any]:
    """Send the announcement to every device not yet claimed by this delivery.

    Devices are claimed in batches (the cursor moves before sending), so a device never gets the
    same announcement twice. Expired subscriptions (404/410) are removed, as for streak reminders.
    Returns this run's counts and whether the delivery finished ("done") or ran out of time
    ("partial")."""
    sender = sender or send_push
    announcement_id = int(announcement["id"])
    payload = push_payload(announcement)
    counts = {"sent": 0, "failed": 0, "removed": 0}
    started = clock()
    limit = asyncio.Semaphore(CONCURRENCY)
    status = "done"
    vapid = _vapid_key()

    async with _NoRedirectSession() as session:
        while True:
            if clock() - started >= time_budget_seconds:
                status = "partial"
                break
            devices = await db.announcements.claim_push_batch(announcement_id, batch_size)
            if not devices:
                break
            batch = {"sent": 0, "failed": 0, "gone": 0}
            gone: List[str] = []

            async def deliver(device: Dict[str, Any]) -> None:
                async with limit:
                    outcome = await sender(device, payload, session=session, vapid=vapid, ttl=PUSH_TTL_SECONDS)
                outcome = outcome if outcome in batch else "failed"
                batch[outcome] += 1
                if outcome == "gone":
                    gone.append(device["endpoint"])

            await asyncio.gather(*(deliver(device) for device in devices))
            if gone:
                await db.push.delete_endpoints(gone)
            await db.announcements.record_push_results(
                announcement_id, sent=batch["sent"], failed=batch["failed"], removed=batch["gone"]
            )
            counts["sent"] += batch["sent"]
            counts["failed"] += batch["failed"]
            counts["removed"] += batch["gone"]
            if len(devices) < batch_size:
                break

    await db.announcements.finish_push(announcement_id, status)
    logger.info("Announcement %s push: %s (%s)", announcement_id, counts, status)
    return {"status": status, **counts}


def initial_push_status(send: bool) -> str:
    if not send:
        return "none"
    return "sending" if push_enabled() else "disabled"

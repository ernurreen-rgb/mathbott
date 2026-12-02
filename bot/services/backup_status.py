"""Status of the nightly database backup for the admin ops page.

The backup runs in GitHub Actions (.github/workflows/db-backup.yml, 21:30 UTC), so its history
lives on GitHub. The repository is public, so the API answers without a token; GITHUB_API_TOKEN
raises the limit when set. Unauthenticated calls are limited to 60 an hour per IP and Vercel's
IPs are shared, so the answer is kept in memory for CACHE_TTL_SECONDS and a refusal backs off.

`summarize_backup_runs` turns the API's JSON into what the page shows; it is pure, so it is
tested without the network.
"""
from __future__ import annotations

import json
import logging
import re
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Awaitable, Callable, Dict, List, Mapping, Optional

from settings import get_settings

logger = logging.getLogger(__name__)

REPOSITORY = "ernurreen-rgb/mathbott"
WORKFLOW_FILE = "db-backup.yml"
RUNS_URL = f"https://api.github.com/repos/{REPOSITORY}/actions/workflows/{WORKFLOW_FILE}/runs?per_page=10"
WORKFLOW_URL = f"https://github.com/{REPOSITORY}/actions/workflows/{WORKFLOW_FILE}"
# Run links must point at this repository's runs; anything else from the API is dropped.
RUN_URL_PREFIX = f"https://github.com/{REPOSITORY}/actions/runs/"

# A nightly backup that worked is at most ~24 h old; 36 h leaves room for a slow or late run.
STALE_AFTER_HOURS = 36
CACHE_TTL_SECONDS = 10 * 60
# After an error, wait this long before asking GitHub again (a rate limit says itself how long).
ERROR_BACKOFF_SECONDS = 2 * 60
MAX_RATE_LIMIT_BACKOFF_SECONDS = 60 * 60
# A failed fetch still shows the last answer GitHub gave, if it is not older than this.
MAX_STALE_PAYLOAD_SECONDS = 24 * 60 * 60
FETCH_TIMEOUT_SECONDS = 5
MAX_RESPONSE_BYTES = 1024 * 1024

CANCELLED_CONCLUSIONS = {"cancelled", "skipped", "stale", "neutral"}

# BACKUP_DRIVE_FOLDER_URL: the folder the backups are uploaded to. Only a Drive folder link passes.
DRIVE_FOLDER_URL_RE = re.compile(r"^https://drive\.google\.com/drive/(?:u/\d+/)?folders/[A-Za-z0-9_-]{10,100}(?:\?usp=[a-z_]+)?$")


def drive_folder_url() -> Optional[str]:
    """The Google Drive folder with the backups, for the card's button; None when unset or not a folder link."""
    value = (get_settings().backup_drive_folder_url or "").strip()
    return value if DRIVE_FOLDER_URL_RE.fullmatch(value) else None


class BackupStatusFetchError(Exception):
    """GitHub did not give a usable answer; `code` is shown to the admin."""

    def __init__(self, code: str, retry_after_seconds: Optional[float] = None):
        super().__init__(code)
        self.code = code
        self.retry_after_seconds = retry_after_seconds


@dataclass
class FetchResult:
    status: int
    headers: Mapping[str, str]
    body: bytes


Fetcher = Callable[[Dict[str, str]], Awaitable[FetchResult]]


def _parse_time(value: Any) -> Optional[datetime]:
    if not isinstance(value, str) or not value.strip():
        return None
    text = value.strip()
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    try:
        parsed = datetime.fromisoformat(text)
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def _iso(value: Optional[datetime]) -> Optional[str]:
    return value.isoformat().replace("+00:00", "Z") if value else None


def run_result(run: Mapping[str, Any]) -> str:
    """success, failure, running or cancelled, from the run's status and conclusion."""
    status = str(run.get("status") or "").strip().lower()
    conclusion = str(run.get("conclusion") or "").strip().lower()
    if status != "completed":
        # queued, in_progress, waiting, requested, pending: the run has not finished yet.
        return "running"
    if conclusion == "success":
        return "success"
    if conclusion in CANCELLED_CONCLUSIONS:
        return "cancelled"
    # failure, timed_out, startup_failure, action_required, or something new: no backup was made.
    return "failure"


def _run_summary(run: Mapping[str, Any], now: datetime) -> Dict[str, Any]:
    result = run_result(run)
    started = _parse_time(run.get("run_started_at")) or _parse_time(run.get("created_at"))
    finished = _parse_time(run.get("updated_at")) if result != "running" else None
    if started and finished and finished >= started:
        duration = (finished - started).total_seconds()
    elif started and result == "running" and now >= started:
        duration = (now - started).total_seconds()
    else:
        duration = None
    html_url = run.get("html_url")
    if not isinstance(html_url, str) or not html_url.startswith(RUN_URL_PREFIX):
        html_url = None
    run_id = run.get("id")
    run_number = run.get("run_number")
    return {
        "id": run_id if isinstance(run_id, int) else None,
        "run_number": run_number if isinstance(run_number, int) else None,
        "result": result,
        "status": str(run.get("status") or "") or None,
        "conclusion": str(run.get("conclusion") or "") or None,
        "event": str(run.get("event") or "") or None,
        "started_at": _iso(started),
        "finished_at": _iso(finished),
        "duration_seconds": int(round(duration)) if duration is not None else None,
        "html_url": html_url,
    }


def _runs_newest_first(payload: Any) -> List[Mapping[str, Any]]:
    if not isinstance(payload, Mapping):
        raise BackupStatusFetchError("bad_response")
    runs = payload.get("workflow_runs")
    if not isinstance(runs, list):
        raise BackupStatusFetchError("bad_response")
    runs = [run for run in runs if isinstance(run, Mapping)]
    epoch = datetime.min.replace(tzinfo=timezone.utc)
    return sorted(
        runs,
        key=lambda run: _parse_time(run.get("run_started_at")) or _parse_time(run.get("created_at")) or epoch,
        reverse=True,
    )


def summarize_backup_runs(
    payload: Any,
    *,
    now: Optional[datetime] = None,
    stale_after_hours: float = STALE_AFTER_HOURS,
) -> Dict[str, Any]:
    """What the ops page shows, from GitHub's "list workflow runs" JSON.

    `state` is "ok", or "warning" with `warnings` saying why:
    - latest_failed: the most recent finished run did not make a backup because it failed;
    - no_recent_success: the last successful backup finished more than `stale_after_hours` ago,
      or none of the runs on the page succeeded;
    - no_runs: the workflow has never run.
    """
    now = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    runs = _runs_newest_first(payload)
    latest = _run_summary(runs[0], now) if runs else None

    last_success: Optional[Dict[str, Any]] = None
    for run in runs:
        if run_result(run) == "success":
            last_success = _run_summary(run, now)
            break

    latest_finished = next((run for run in runs if run_result(run) != "running"), None)

    warnings: List[str] = []
    if not runs:
        warnings.append("no_runs")
    else:
        if latest_finished is not None and run_result(latest_finished) == "failure":
            warnings.append("latest_failed")
        success_at = _parse_time(last_success["finished_at"]) if last_success else None
        if success_at is None or (now - success_at).total_seconds() > stale_after_hours * 3600:
            warnings.append("no_recent_success")

    hours_since_success = None
    if last_success and last_success["finished_at"]:
        success_at = _parse_time(last_success["finished_at"])
        if success_at is not None:
            hours_since_success = round(max(0.0, (now - success_at).total_seconds()) / 3600, 1)

    return {
        "state": "warning" if warnings else "ok",
        "warnings": warnings,
        "latest_run": latest,
        "last_success": last_success,
        "hours_since_success": hours_since_success,
        "stale_after_hours": stale_after_hours,
        "runs_checked": len(runs),
        "workflow_url": WORKFLOW_URL,
    }


def classify_fetch_failure(status: int, headers: Mapping[str, str], body: bytes, *, now_epoch: float) -> BackupStatusFetchError:
    """Why GitHub refused, and how long to wait before asking again."""
    lowered = {str(key).lower(): str(value) for key, value in headers.items()}
    remaining = lowered.get("x-ratelimit-remaining")
    message = ""
    try:
        decoded = json.loads(body.decode("utf-8", errors="replace") or "{}")
        if isinstance(decoded, Mapping):
            message = str(decoded.get("message") or "")
    except ValueError:
        pass
    rate_limited = status == 429 or (status == 403 and (remaining == "0" or "rate limit" in message.lower()))
    if rate_limited:
        wait: Optional[float] = None
        retry_after = lowered.get("retry-after")
        reset = lowered.get("x-ratelimit-reset")
        try:
            if retry_after is not None:
                wait = float(retry_after)
            elif reset is not None:
                wait = float(reset) - now_epoch
        except ValueError:
            wait = None
        if wait is None or wait <= 0:
            wait = ERROR_BACKOFF_SECONDS
        return BackupStatusFetchError("rate_limited", min(max(wait, 60.0), MAX_RATE_LIMIT_BACKOFF_SECONDS))
    if status == 404:
        return BackupStatusFetchError("not_found", ERROR_BACKOFF_SECONDS)
    return BackupStatusFetchError("bad_response", ERROR_BACKOFF_SECONDS)


def request_headers(etag: Optional[str] = None) -> Dict[str, str]:
    headers = {
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "mathbot-backup-status",
    }
    token = get_settings().github_api_token
    if token:
        headers["Authorization"] = f"Bearer {token}"
    if etag:
        headers["If-None-Match"] = etag
    return headers


async def fetch_runs(headers: Dict[str, str]) -> FetchResult:
    """GET the runs list; raises BackupStatusFetchError("unreachable") when GitHub cannot be reached."""
    # Imported here: aiohttp costs ~0.1 s on every API cold start, and only the ops page asks.
    import asyncio

    import aiohttp

    try:
        timeout = aiohttp.ClientTimeout(total=FETCH_TIMEOUT_SECONDS)
        async with aiohttp.ClientSession(timeout=timeout) as session:
            async with session.get(RUNS_URL, headers=headers, allow_redirects=False) as response:
                body = await response.content.read(MAX_RESPONSE_BYTES + 1)
                if len(body) > MAX_RESPONSE_BYTES:
                    raise BackupStatusFetchError("bad_response", ERROR_BACKOFF_SECONDS)
                return FetchResult(status=response.status, headers=dict(response.headers), body=body)
    except BackupStatusFetchError:
        raise
    except (aiohttp.ClientError, asyncio.TimeoutError, OSError) as exc:
        logger.warning("Backup status: GitHub unreachable (%s)", type(exc).__name__)
        raise BackupStatusFetchError("unreachable", ERROR_BACKOFF_SECONDS) from exc


class BackupStatusCache:
    """The last runs list GitHub gave (with its ETag), and when to ask again."""

    def __init__(self) -> None:
        self.payload: Any = None
        self.etag: Optional[str] = None
        self.fetched_at: Optional[float] = None
        self.checked_at: Optional[datetime] = None
        self.next_fetch_at: float = 0.0
        self.error: Optional[str] = None

    def clear(self) -> None:
        self.payload = None
        self.etag = None
        self.fetched_at = None
        self.checked_at = None
        self.next_fetch_at = 0.0
        self.error = None


_cache = BackupStatusCache()


def _response(cache: BackupStatusCache, now: datetime, wall: float) -> Dict[str, Any]:
    usable = cache.payload is not None and cache.fetched_at is not None and wall - cache.fetched_at <= MAX_STALE_PAYLOAD_SECONDS
    if not usable:
        return {
            "state": "unknown",
            "warnings": [],
            "latest_run": None,
            "last_success": None,
            "hours_since_success": None,
            "stale_after_hours": STALE_AFTER_HOURS,
            "runs_checked": 0,
            "workflow_url": WORKFLOW_URL,
            "source_error": cache.error or "unreachable",
            "checked_at": None,
        }
    summary = summarize_backup_runs(cache.payload, now=now)
    summary["source_error"] = cache.error
    summary["checked_at"] = _iso(cache.checked_at)
    return summary


async def get_backup_status(
    *,
    now: Optional[datetime] = None,
    fetcher: Optional[Fetcher] = None,
    cache: Optional[BackupStatusCache] = None,
    clock: Callable[[], float] = time.time,
) -> Dict[str, Any]:
    """The summary for the ops page; asks GitHub at most once per CACHE_TTL_SECONDS per instance."""
    cache = cache or _cache
    fetcher = fetcher or fetch_runs
    now = now or datetime.now(timezone.utc)
    wall = clock()

    if wall >= cache.next_fetch_at:
        try:
            result = await fetcher(request_headers(cache.etag if cache.payload is not None else None))
            if result.status == 304 and cache.payload is not None:
                payload = cache.payload
            elif result.status == 200:
                try:
                    payload = json.loads(result.body.decode("utf-8"))
                except (UnicodeDecodeError, ValueError) as exc:
                    raise BackupStatusFetchError("bad_response", ERROR_BACKOFF_SECONDS) from exc
                _runs_newest_first(payload)  # Raises on a shape the page cannot use.
                cache.etag = {str(k).lower(): v for k, v in result.headers.items()}.get("etag")
            else:
                raise classify_fetch_failure(result.status, result.headers, result.body, now_epoch=wall)
            cache.payload = payload
            cache.fetched_at = wall
            cache.checked_at = now
            cache.error = None
            cache.next_fetch_at = wall + CACHE_TTL_SECONDS
        except BackupStatusFetchError as exc:
            if exc.code != "unreachable":
                logger.warning("Backup status: GitHub answered %s", exc.code)
            cache.error = exc.code
            cache.next_fetch_at = wall + (exc.retry_after_seconds or ERROR_BACKOFF_SECONDS)

    response = _response(cache, now, wall)
    response["drive_folder_url"] = drive_folder_url()
    return response

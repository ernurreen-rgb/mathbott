"""Identity & Single-Origin Google OAuth (PKCE) HTTP routes."""

from __future__ import annotations

import base64
import hashlib
import json
import secrets
from urllib.parse import urlencode

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from fastapi.responses import RedirectResponse
from sqlalchemy.ext.asyncio import AsyncSession

from qazmath.core.config import Settings
from qazmath.core.redis import AsyncKVStore
from qazmath.core.security import (
    SessionManager,
    clear_session_cookie,
    get_app_settings,
    get_current_user_optional,
    get_db_session,
    get_kv_store,
    get_session_manager,
    require_authenticated_user,
    set_session_cookie,
)
from qazmath.db.models.identity import User
from qazmath.domains.identity.schemas import (
    AuthMeResponse,
    DevLoginRequest,
    LogoutResponse,
    UpdateLocaleRequest,
    UpdateNicknameRequest,
    UserProfileResponse,
)
from qazmath.domains.identity.service import (
    sanitize_next_path,
    update_user_locale,
    update_user_nickname,
    upsert_user_by_email,
)

router = APIRouter(tags=["identity"])

_GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
_GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"  # noqa: S105
_GOOGLE_USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo"
_OAUTH_STATE_PREFIX = "qm:oauth_state:"
_OAUTH_STATE_TTL_SECONDS = 600


def _pkce_challenge(verifier: str) -> str:
    digest = hashlib.sha256(verifier.encode("ascii")).digest()
    return base64.urlsafe_b64encode(digest).decode("ascii").rstrip("=")


@router.get("/api/v2/auth/me", response_model=AuthMeResponse)
async def auth_me(user: User | None = Depends(get_current_user_optional)) -> AuthMeResponse:
    if user is None:
        return AuthMeResponse(authenticated=False, user=None)
    return AuthMeResponse(authenticated=True, user=UserProfileResponse.model_validate(user))


@router.get("/api/v2/auth/google/start")
async def google_oauth_start(
    request: Request,
    next_path: str | None = Query(default="/", alias="next"),
    settings: Settings = Depends(get_app_settings),
    store: AsyncKVStore = Depends(get_kv_store),
) -> RedirectResponse:
    if not settings.google_oauth_enabled:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Google OAuth is not configured on this instance",
        )

    client_ip = request.client.host if request.client else "unknown"
    rl = await store.check_rate_limit(f"qm:rl:oauth_start:{client_ip}", limit=30, window_seconds=60)
    if not rl.allowed:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many authentication attempts",
            headers={"Retry-After": str(rl.retry_after_seconds)},
        )

    state = secrets.token_urlsafe(32)
    code_verifier = secrets.token_urlsafe(48)
    safe_next = sanitize_next_path(next_path)

    await store.set(
        f"{_OAUTH_STATE_PREFIX}{state}",
        json.dumps({"code_verifier": code_verifier, "next": safe_next}),
        ex=_OAUTH_STATE_TTL_SECONDS,
    )

    params = urlencode(
        {
            "client_id": settings.google_client_id,
            "redirect_uri": settings.google_redirect_uri,
            "response_type": "code",
            "scope": "openid email profile",
            "state": state,
            "code_challenge": _pkce_challenge(code_verifier),
            "code_challenge_method": "S256",
            "prompt": "select_account",
        }
    )
    return RedirectResponse(url=f"{_GOOGLE_AUTH_URL}?{params}", status_code=status.HTTP_302_FOUND)


@router.get("/api/v2/auth/google/callback")
async def google_oauth_callback(
    code: str | None = Query(default=None),
    state: str | None = Query(default=None),
    error: str | None = Query(default=None),
    db: AsyncSession = Depends(get_db_session),
    settings: Settings = Depends(get_app_settings),
    store: AsyncKVStore = Depends(get_kv_store),
    sessions: SessionManager = Depends(get_session_manager),
) -> RedirectResponse:
    if error:
        return RedirectResponse(url="/?auth_error=oauth_denied", status_code=status.HTTP_302_FOUND)
    if not code or not state or not settings.google_oauth_enabled:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid OAuth callback parameters"
        )

    raw_state = await store.getdel(f"{_OAUTH_STATE_PREFIX}{state}")
    if not raw_state:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="OAuth state expired or invalid")

    state_data = json.loads(raw_state)
    code_verifier = str(state_data["code_verifier"])
    next_path = sanitize_next_path(state_data.get("next"))

    async with httpx.AsyncClient(timeout=15.0) as client:
        token_resp = await client.post(
            _GOOGLE_TOKEN_URL,
            data={
                "code": code,
                "client_id": settings.google_client_id,
                "client_secret": settings.google_client_secret,
                "redirect_uri": settings.google_redirect_uri,
                "grant_type": "authorization_code",
                "code_verifier": code_verifier,
            },
        )
        if token_resp.status_code != 200:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail="Failed to exchange Google OAuth code",
            )
        access_token = str(token_resp.json().get("access_token") or "")
        if not access_token:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail="Google OAuth did not return an access token",
            )

        info_resp = await client.get(
            _GOOGLE_USERINFO_URL,
            headers={"Authorization": f"Bearer {access_token}"},
        )
        if info_resp.status_code != 200:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail="Failed to fetch Google user profile",
            )
        profile = info_resp.json()

    email = str(profile.get("email") or "").strip().lower()
    email_verified = bool(profile.get("email_verified"))
    if not email or not email_verified:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Google account must have a verified email address",
        )

    display_name = str(profile.get("name") or "").strip() or None
    user = await upsert_user_by_email(db, email=email, nickname=display_name, settings=settings)
    session_token = await sessions.create_session(user)

    redirect = RedirectResponse(url=next_path, status_code=status.HTTP_302_FOUND)
    set_session_cookie(redirect, session_token, settings)
    return redirect


@router.post("/api/v2/auth/logout", response_model=LogoutResponse)
async def auth_logout(
    request: Request,
    response: Response,
    settings: Settings = Depends(get_app_settings),
    sessions: SessionManager = Depends(get_session_manager),
) -> LogoutResponse:
    token = request.cookies.get(settings.session_cookie_name)
    await sessions.revoke_session(token)
    clear_session_cookie(response, settings)
    return LogoutResponse(ok=True)


def _require_non_production(settings: Settings = Depends(get_app_settings)) -> None:
    if settings.is_production:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found")


@router.post(
    "/api/v2/auth/dev-login",
    response_model=AuthMeResponse,
    dependencies=[Depends(_require_non_production)],
)
async def auth_dev_login(
    body: DevLoginRequest,
    response: Response,
    db: AsyncSession = Depends(get_db_session),
    settings: Settings = Depends(get_app_settings),
    sessions: SessionManager = Depends(get_session_manager),
) -> AuthMeResponse:
    """Development/Test-only passwordless session endpoint — strictly 404 in production."""
    user = await upsert_user_by_email(
        db,
        email=str(body.email),
        nickname=body.nickname,
        settings=settings,
        explicit_role=body.admin_role,
    )
    token = await sessions.create_session(user)
    set_session_cookie(response, token, settings)
    return AuthMeResponse(authenticated=True, user=UserProfileResponse.model_validate(user))


@router.patch("/api/v2/users/me/nickname", response_model=UserProfileResponse)
async def patch_my_nickname(
    body: UpdateNicknameRequest,
    user: User = Depends(require_authenticated_user),
    db: AsyncSession = Depends(get_db_session),
) -> UserProfileResponse:
    try:
        updated = await update_user_nickname(db, user, body.nickname)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc
    return UserProfileResponse.model_validate(updated)


@router.patch("/api/v2/users/me/locale", response_model=UserProfileResponse)
async def patch_my_locale(
    body: UpdateLocaleRequest,
    user: User = Depends(require_authenticated_user),
    db: AsyncSession = Depends(get_db_session),
) -> UserProfileResponse:
    updated = await update_user_locale(db, user, body.locale)
    return UserProfileResponse.model_validate(updated)

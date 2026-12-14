"""Strict Pydantic v2 schemas for Identity, Auth, and System Health endpoints."""

from __future__ import annotations

from datetime import date, datetime

from pydantic import BaseModel, ConfigDict, EmailStr, Field

from qazmath.db.models.enums import AdminRole, UiLocale


class UserProfileResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    email: str
    nickname: str | None = None
    admin_role: AdminRole | None = None
    locale: UiLocale | None = None
    streak: int
    last_streak_on: date | None = None
    total_solved: int
    last_active_at: datetime | None = None
    created_at: datetime


class AuthMeResponse(BaseModel):
    authenticated: bool
    user: UserProfileResponse | None = None


class LogoutResponse(BaseModel):
    ok: bool = True


class UpdateNicknameRequest(BaseModel):
    nickname: str = Field(min_length=1, max_length=40)


class UpdateLocaleRequest(BaseModel):
    locale: UiLocale


class DevLoginRequest(BaseModel):
    email: EmailStr
    nickname: str | None = Field(default=None, min_length=1, max_length=40)
    admin_role: AdminRole | None = None


class HealthResponse(BaseModel):
    status: str = "ok"
    version: str
    environment: str


class ReadyResponse(BaseModel):
    status: str
    postgres: bool
    redis: bool
    version: str

"""Fail-closed application settings for QazMath V2."""

from __future__ import annotations

from functools import lru_cache
from urllib.parse import urlsplit

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

NON_PRODUCTION_ENVIRONMENTS = frozenset({"development", "dev", "test", "local"})
KNOWN_PLACEHOLDER_SECRETS = frozenset(
    {
        "change-me",
        "dev-only-change-me-to-a-random-64-char-hex-secret-in-production",
        "replace-with-a-random-32-char-secret",
        "dev-secret-key-change-in-production",
    }
)


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(".env", ".env.local"),
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    # Fail-closed default: local dev must explicitly set ENVIRONMENT=development
    environment: str = "production"
    app_version: str = "2.0.0"
    log_level: str = "INFO"

    # Single-origin public URL served by Caddy (e.g. https://qazmath.duckdns.org)
    app_base_url: str = "http://localhost:3000"

    # Persistence
    database_url: str = ""
    db_pool_size: int = Field(default=10, ge=1, le=100)
    db_max_overflow: int = Field(default=10, ge=0, le=100)
    redis_url: str = "redis://127.0.0.1:6379/0"

    # Authentication & HostOnly Session Cookie (served on single origin via Caddy)
    session_secret: str = ""
    session_cookie_name: str = "qm_session"
    session_ttl_seconds: int = Field(default=30 * 24 * 3600, ge=300, le=90 * 24 * 3600)
    google_client_id: str = ""
    google_client_secret: str = ""
    admin_email: str | None = None

    # Object Storage (Cloudflare R2 / MinIO)
    s3_endpoint_url: str = ""
    s3_region: str = "auto"
    s3_bucket: str = ""
    s3_access_key_id: str = ""
    s3_secret_access_key: str = ""
    media_public_base_url: str = ""

    # External Observability
    sentry_dsn: str = ""
    sentry_traces_sample_rate: float = Field(default=0.1, ge=0.0, le=1.0)

    # Optional AI Twin Drafts (OpenAI-compatible)
    ai_twin_base_url: str = ""
    ai_twin_api_key: str = ""
    ai_twin_model: str = ""
    ai_twin_timeout_seconds: int = Field(default=45, ge=5, le=120)

    # Optional Web Push
    vapid_public_key: str = ""
    vapid_private_key: str = ""
    vapid_subject: str = ""

    @field_validator("environment", mode="before")
    @classmethod
    def _normalize_env(cls, value: object) -> str:
        cleaned = str(value or "").strip().lower()
        return cleaned or "production"

    @field_validator("admin_email", mode="before")
    @classmethod
    def _normalize_optional_email(cls, value: object) -> str | None:
        if value is None:
            return None
        cleaned = str(value).strip().lower()
        return cleaned or None

    @field_validator("app_base_url", "media_public_base_url", mode="before")
    @classmethod
    def _strip_trailing_slash(cls, value: object) -> str:
        return str(value or "").strip().rstrip("/")

    @property
    def is_production(self) -> bool:
        return self.environment not in NON_PRODUCTION_ENVIRONMENTS

    @property
    def cookie_secure(self) -> bool:
        return self.app_base_url.startswith("https://") or self.is_production

    @property
    def app_origin(self) -> str:
        parsed = urlsplit(self.app_base_url)
        if not parsed.scheme or not parsed.netloc:
            return ""
        return f"{parsed.scheme}://{parsed.netloc}"

    @property
    def google_redirect_uri(self) -> str:
        return f"{self.app_base_url}/api/v2/auth/google/callback"

    @property
    def google_oauth_enabled(self) -> bool:
        return bool(self.google_client_id and self.google_client_secret)

    @property
    def ai_twins_enabled(self) -> bool:
        return bool(self.ai_twin_base_url and self.ai_twin_api_key and self.ai_twin_model)

    def validate_for_startup(self) -> None:
        """Fail fast at boot if critical configuration is invalid."""
        errors: list[str] = []
        if not self.database_url:
            errors.append("DATABASE_URL is required")
        elif not self.database_url.startswith(("postgresql+asyncpg://", "postgresql://", "postgres://")):
            errors.append("DATABASE_URL must be a PostgreSQL URL (postgresql+asyncpg://...)")

        if self.redis_url == "memory://":
            if self.is_production:
                errors.append("REDIS_URL=memory:// is strictly forbidden in production")
        elif not self.redis_url.startswith(("redis://", "rediss://")):
            errors.append("REDIS_URL must be a redis:// or rediss:// URL")

        if self.is_production:
            if len(self.session_secret) < 32 or self.session_secret in KNOWN_PLACEHOLDER_SECRETS:
                errors.append("SESSION_SECRET must be a random secret >= 32 characters in production")
            if not self.app_base_url.startswith("https://"):
                errors.append("APP_BASE_URL must use https:// in production")
            if not self.google_oauth_enabled:
                errors.append("GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are required in production")
        elif not self.session_secret:
            errors.append("SESSION_SECRET must be set (even in development)")

        if errors:
            raise ValueError("Invalid QazMath V2 configuration:\n  - " + "\n  - ".join(errors))


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()


def clear_settings_cache() -> None:
    get_settings.cache_clear()

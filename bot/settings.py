"""
Central application settings backed by pydantic-settings.

All environment access for business code goes through `get_settings()`.
`.env` files are loaded into os.environ by `config.load_environment()`
(called from instrument.py at process start), so Settings only reads
the process environment.

Settings are intentionally re-read on every `get_settings()` call:
construction is cheap and tests rely on monkeypatching env vars at runtime.
"""
from __future__ import annotations

from typing import Optional

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

_TRUTHY = {"1", "true", "yes", "y", "on"}
NON_PRODUCTION_ENVIRONMENTS = {"development", "dev", "test", "local"}

DEFAULT_ADMIN_SECRET = "change-me-in-production"
DEFAULT_MAX_IMAGE_UPLOAD_BYTES = 5 * 1024 * 1024


class Settings(BaseSettings):
    model_config = SettingsConfigDict(extra="ignore", case_sensitive=False)

    # Runtime (fail-closed: local dev must explicitly set ENVIRONMENT=development)
    environment: str = "production"
    log_level: str = "INFO"
    app_version: str = "1.0.0"
    port: int = 8000
    # PostgreSQL is the only supported database (Neon in production).
    database_url: str = ""
    database_migration_url: str = ""
    database_auto_migrate: Optional[bool] = None
    database_pool_max_size: Optional[int] = None
    background_tasks_enabled: Optional[bool] = None
    cron_secret: str = ""
    image_storage_backend: str = "local"
    s3_bucket: str = ""
    s3_endpoint_url: str = ""
    s3_region: str = "auto"
    s3_access_key_id: str = ""
    s3_secret_access_key: str = ""

    # CORS / CSRF
    allowed_origins: str = ""
    cors_allow_all: bool = False
    csrf_enabled: bool = False

    # Auth / admin
    internal_proxy_shared_secret: str = ""
    admin_secret: str = DEFAULT_ADMIN_SECRET
    admin_email: Optional[str] = None
    allow_legacy_admin_bootstrap: bool = False
    import_preview_token_secret: Optional[str] = None

    # Content
    bank_trash_retention_days: int = 30
    image_upload_max_bytes: Optional[int] = None

    # AI twin drafts: any OpenAI-compatible Chat Completions provider; off until all three are set.
    ai_twin_base_url: str = ""
    ai_twin_api_key: str = ""
    ai_twin_model: str = ""
    # Stays under the 60 s Vercel function limit of the API and the web proxy.
    ai_twin_timeout_seconds: int = Field(default=45, ge=5, le=55)

    # Public quiz entry quotas are shared by all workers through the database.
    quiz_entry_requests_per_minute: int = Field(default=1200, ge=1, le=100000)
    quiz_entry_distinct_pins_per_minute: int = Field(default=30, ge=1, le=1000)
    quiz_entry_new_participants_per_minute: int = Field(default=300, ge=1, le=10000)
    quiz_max_participants: int = Field(default=500, ge=1, le=10000)

    # Web Push for the daily streak reminder: off until both keys are set
    # (python scripts/generate_vapid_keys.py). The subject identifies the sender to push services.
    vapid_public_key: str = ""
    vapid_private_key: str = ""
    vapid_subject: str = "https://qazmath.vercel.app"

    # Optional token for the GitHub API (backup status on /admin/ops). The repository is public,
    # so it is not needed; with it the limit is 5000 calls an hour instead of 60 per IP.
    github_api_token: str = ""
    # The Google Drive folder the nightly backup uploads to (db-backup.yml, "QazMath backups"),
    # linked from the backup card on /admin/ops. Kept out of the public repository; only a
    # https://drive.google.com/drive/folders/... link is shown.
    backup_drive_folder_url: str = ""

    # Ops monitor retention
    ops_health_sample_retention_days: int = 30
    ops_incident_retention_days: int = 365

    # Student page visits (admin statistics) are kept for the longest statistics period.
    page_visit_retention_days: int = 90
    # Request timings reported by students' devices (client_request_timings).
    client_timing_retention_days: int = 30
    # Grouped API and browser errors (error_log), kept while they keep happening.
    error_log_retention_days: int = 30

    @field_validator("environment", mode="before")
    @classmethod
    def _normalize_environment(cls, value: object) -> str:
        normalized = str(value or "").strip().lower()
        return normalized or "production"

    @field_validator(
        "cors_allow_all",
        "csrf_enabled",
        "allow_legacy_admin_bootstrap",
        mode="before",
    )
    @classmethod
    def _lenient_bool(cls, value: object) -> bool:
        # Preserve legacy behaviour: unknown strings mean False, never a crash.
        if isinstance(value, bool):
            return value
        return str(value or "").strip().lower() in _TRUTHY

    @field_validator(
        "port",
        "bank_trash_retention_days",
        "ops_health_sample_retention_days",
        "ops_incident_retention_days",
        "page_visit_retention_days",
        "client_timing_retention_days",
        "error_log_retention_days",
        mode="before",
    )
    @classmethod
    def _lenient_int(cls, value: object, info) -> int:
        defaults = {
            "port": 8000,
            "bank_trash_retention_days": 30,
            "ops_health_sample_retention_days": 30,
            "ops_incident_retention_days": 365,
            "page_visit_retention_days": 90,
            "client_timing_retention_days": 30,
            "error_log_retention_days": 30,
        }
        try:
            return int(str(value).strip())
        except (TypeError, ValueError):
            return defaults[info.field_name]

    @field_validator("image_upload_max_bytes", "database_pool_max_size", mode="before")
    @classmethod
    def _lenient_optional_int(cls, value: object) -> Optional[int]:
        if value is None or str(value).strip() == "":
            return None
        try:
            return int(str(value).strip())
        except (TypeError, ValueError):
            return None

    @field_validator(
        "cron_secret",
        "admin_secret",
        "s3_bucket",
        "s3_endpoint_url",
        "s3_region",
        "s3_access_key_id",
        "s3_secret_access_key",
        "internal_proxy_shared_secret",
        "ai_twin_base_url",
        "ai_twin_api_key",
        "ai_twin_model",
        "vapid_public_key",
        "vapid_private_key",
        "vapid_subject",
        "github_api_token",
        "backup_drive_folder_url",
        "database_url",
        "database_migration_url",
        mode="before",
    )
    @classmethod
    def _strip_str(cls, value: object) -> str:
        return str(value or "").strip()

    @field_validator("admin_email", "import_preview_token_secret", mode="before")
    @classmethod
    def _strip_optional_str(cls, value: object) -> Optional[str]:
        if value is None:
            return None
        cleaned = str(value).strip()
        return cleaned or None

    @property
    def is_production(self) -> bool:
        import os
        vercel_env = (os.environ.get("VERCEL_ENV") or "").strip().lower()
        if os.environ.get("VERCEL") == "1" or vercel_env in {"production", "preview"}:
            return True
        return self.environment not in NON_PRODUCTION_ENVIRONMENTS

    @property
    def run_background_tasks(self) -> bool:
        import os
        if self.background_tasks_enabled is not None:
            return self.background_tasks_enabled
        return os.environ.get("VERCEL") != "1"

    @property
    def migrate_on_startup(self) -> bool:
        import os
        if self.database_auto_migrate is not None:
            return self.database_auto_migrate
        return os.environ.get("VERCEL") != "1"

    @property
    def effective_database_pool_max_size(self) -> int:
        import os
        if self.database_pool_max_size is not None:
            return max(1, min(50, self.database_pool_max_size))
        return 4 if os.environ.get("VERCEL") == "1" else 8

    @property
    def ai_twins_enabled(self) -> bool:
        return bool(self.ai_twin_base_url and self.ai_twin_api_key and self.ai_twin_model)

    @property
    def image_upload_limit_bytes(self) -> int:
        if self.image_upload_max_bytes is None:
            return DEFAULT_MAX_IMAGE_UPLOAD_BYTES
        return max(1, self.image_upload_max_bytes)

    def cors_origins(self) -> list[str]:
        origins = [o.strip() for o in self.allowed_origins.split(",") if o.strip()]
        if not self.is_production and self.cors_allow_all:
            return ["*"]
        if not origins:
            return ["http://localhost:3000", "http://127.0.0.1:3000"]
        return origins


def get_settings() -> Settings:
    """Build settings from the current process environment."""
    return Settings()

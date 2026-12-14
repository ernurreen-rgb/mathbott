"""Cloudflare R2 / S3-compatible presigned upload and public URL helpers."""

from __future__ import annotations

import re
import uuid
from dataclasses import dataclass
from typing import Any

import boto3
from botocore.config import Config as BotoConfig

from qazmath.core.config import Settings

ALLOWED_IMAGE_CONTENT_TYPES: dict[str, str] = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
}
DEFAULT_MAX_IMAGE_BYTES = 10 * 1024 * 1024  # 10 MiB
_SAFE_KEY_RE = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9/_\-.]{1,254}$")


@dataclass(frozen=True, slots=True)
class PresignedUpload:
    key: str
    upload_url: str
    public_url: str
    content_type: str
    max_bytes: int
    expires_in: int


def validate_media_key(key: str) -> str:
    """Validate an R2 object key against path traversal and malformed characters."""
    cleaned = key.strip()
    if not cleaned or ".." in cleaned or cleaned.startswith("/") or not _SAFE_KEY_RE.match(cleaned):
        raise ValueError(f"Invalid media object key: {key!r}")
    return cleaned


class ObjectStorage:
    """Direct browser-to-R2 presigned upload generator and public URL builder."""

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self._client: Any | None = None

    @property
    def configured(self) -> bool:
        return bool(
            self.settings.s3_endpoint_url
            and self.settings.s3_bucket
            and self.settings.s3_access_key_id
            and self.settings.s3_secret_access_key
        )

    def _get_client(self) -> Any:
        if not self.configured:
            raise RuntimeError("Object storage (R2/S3) credentials are not configured")
        if self._client is None:
            self._client = boto3.client(
                "s3",
                endpoint_url=self.settings.s3_endpoint_url,
                region_name=self.settings.s3_region or "auto",
                aws_access_key_id=self.settings.s3_access_key_id,
                aws_secret_access_key=self.settings.s3_secret_access_key,
                config=BotoConfig(signature_version="s3v4"),
            )
        return self._client

    def build_public_url(self, key: str | None) -> str | None:
        if not key:
            return None
        safe_key = validate_media_key(key)
        base = self.settings.media_public_base_url.rstrip("/")
        if not base:
            return f"/{safe_key}"
        return f"{base}/{safe_key}"

    def create_presigned_image_upload(
        self,
        *,
        prefix: str,
        content_type: str,
        content_length: int,
        max_bytes: int = DEFAULT_MAX_IMAGE_BYTES,
        expires_in: int = 300,
    ) -> PresignedUpload:
        ext = ALLOWED_IMAGE_CONTENT_TYPES.get(content_type.strip().lower())
        if ext is None:
            raise ValueError(f"Unsupported image content type: {content_type!r}")
        if content_length <= 0 or content_length > max_bytes:
            raise ValueError(f"Image size must be between 1 and {max_bytes} bytes")

        safe_prefix = prefix.strip().strip("/")
        key = validate_media_key(f"{safe_prefix}/{uuid.uuid4().hex}.{ext}")
        client = self._get_client()
        upload_url: str = client.generate_presigned_url(
            ClientMethod="put_object",
            Params={
                "Bucket": self.settings.s3_bucket,
                "Key": key,
                "ContentType": content_type.strip().lower(),
                "ContentLength": content_length,
            },
            ExpiresIn=expires_in,
        )
        public_url = self.build_public_url(key) or key
        return PresignedUpload(
            key=key,
            upload_url=upload_url,
            public_url=public_url,
            content_type=content_type.strip().lower(),
            max_bytes=max_bytes,
            expires_in=expires_in,
        )

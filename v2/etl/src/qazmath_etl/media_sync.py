"""Idempotent S3 -> Cloudflare R2 media sync with Pillow validation and WebP transcoding."""

from __future__ import annotations

import io
import logging
from dataclasses import dataclass
from typing import Any

import boto3
import psycopg
from botocore.config import Config as BotoConfig
from botocore.exceptions import ClientError
from PIL import Image, UnidentifiedImageError
from psycopg import sql

from qazmath_etl.transforms import extract_v1_source_media_key, normalize_media_key

logger = logging.getLogger(__name__)


@dataclass(frozen=True, slots=True)
class S3BucketConfig:
    endpoint_url: str
    region: str
    bucket: str
    access_key_id: str
    secret_access_key: str


@dataclass(slots=True)
class MediaSyncReport:
    total_keys: int = 0
    already_present: int = 0
    copied: int = 0
    webp_generated: int = 0
    missing_in_source: int = 0
    corrupt_images: int = 0
    errors: list[str] | None = None


def collect_referenced_media_keys(v2_dsn: str) -> list[str]:
    """Query V2 PostgreSQL for every active image key referenced across all tables."""
    sql = """
        SELECT DISTINCT k FROM (
            SELECT image_key AS k FROM items WHERE image_key IS NOT NULL
            UNION
            SELECT solution_image_key AS k FROM items WHERE solution_image_key IS NOT NULL
            UNION
            SELECT image_key AS k FROM item_variants WHERE image_key IS NOT NULL
            UNION
            SELECT solution_image_key AS k FROM item_variants WHERE solution_image_key IS NOT NULL
            UNION
            SELECT cover_image_key AS k FROM quizzes WHERE cover_image_key IS NOT NULL
            UNION
            SELECT title_image_key AS k FROM collections WHERE title_image_key IS NOT NULL
            UNION
            SELECT background_image_key AS k FROM collections WHERE background_image_key IS NOT NULL
        ) all_keys
        WHERE k <> ''
        ORDER BY k
    """
    with psycopg.connect(v2_dsn) as conn, conn.cursor() as cur:
        cur.execute(sql)
        return [str(row[0]) for row in cur.fetchall()]


def validate_and_convert_webp(raw_bytes: bytes) -> tuple[bool, bytes | None]:
    """Verify bytes are a valid image using Pillow and return an optimized WebP encoding."""
    try:
        with Image.open(io.BytesIO(raw_bytes)) as img:
            img.verify()
        with Image.open(io.BytesIO(raw_bytes)) as img2:
            if img2.mode not in ("RGB", "RGBA"):
                img2 = img2.convert("RGBA" if "A" in img2.getbands() else "RGB")
            buf = io.BytesIO()
            img2.save(buf, format="WEBP", quality=85, method=4)
            return True, buf.getvalue()
    except (UnidentifiedImageError, OSError, ValueError):
        return False, None


def _make_client(cfg: S3BucketConfig) -> Any:
    return boto3.client(
        "s3",
        endpoint_url=cfg.endpoint_url,
        region_name=cfg.region or "auto",
        aws_access_key_id=cfg.access_key_id,
        aws_secret_access_key=cfg.secret_access_key,
        config=BotoConfig(signature_version="s3v4"),
    )


def _object_exists(client: Any, bucket: str, key: str) -> bool:
    try:
        client.head_object(Bucket=bucket, Key=key)
        return True
    except ClientError as exc:
        code = str(exc.response.get("Error", {}).get("Code", ""))
        if code in ("404", "NoSuchKey", "NotFound"):
            return False
        raise


def collect_v1_to_v2_media_key_map(v1_dsn: str) -> dict[str, str]:
    """Map sanitized V2 target keys back to exact V1 S3 source keys for legacy filenames."""
    table_specs: list[tuple[str, str, str]] = [
        ("bank_tasks", "image_filename", "bank"),
        ("bank_tasks", "solution_filename", "solutions"),
        ("bank_tasks", "solution_image_filename", "solutions"),
        ("tasks", "image_filename", "legacy"),
        ("tasks", "solution_filename", "solutions"),
        ("tasks", "solution_image_filename", "solutions"),
        ("trial_test_tasks", "image_filename", "legacy"),
        ("trial_test_tasks", "solution_filename", "solutions"),
        ("trial_test_tasks", "solution_image_filename", "solutions"),
        ("quizzes", "cover_image", "quiz"),
        ("quizzes", "cover_image_url", "quiz"),
        ("quiz_questions", "image_filename", "quiz"),
        ("quiz_questions", "image_url", "quiz"),
        ("task_collections", "title_image", "collections"),
        ("task_collections", "title_image_filename", "collections"),
        ("task_collections", "background_image", "collections"),
        ("task_collections", "background_image_filename", "collections"),
    ]
    mapping: dict[str, str] = {}
    with psycopg.connect(v1_dsn) as conn, conn.cursor() as cur:
        for table, col, prefix in table_specs:
            cur.execute("SELECT to_regclass(%s) IS NOT NULL", (f"public.{table}",))
            exists_row = cur.fetchone()
            if not exists_row or not exists_row[0]:
                continue
            cur.execute(
                """
                SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = %s AND column_name = %s
                """,
                (table, col),
            )
            if cur.fetchone() is None:
                continue
            query = sql.SQL("SELECT DISTINCT {col} FROM {tbl} WHERE {col} IS NOT NULL").format(
                col=sql.Identifier(col),
                tbl=sql.Identifier(table),
            )
            cur.execute(query)
            for (raw_val,) in cur.fetchall():
                src_key = extract_v1_source_media_key(raw_val, default_prefix=prefix)
                dst_key = normalize_media_key(raw_val, default_prefix=prefix)
                if src_key and dst_key:
                    mapping[dst_key] = src_key
    return mapping


def sync_media_v1_to_r2(
    *,
    v2_dsn: str,
    source_cfg: S3BucketConfig,
    target_cfg: S3BucketConfig,
    v1_dsn: str | None = None,
    dry_run: bool = True,
    generate_webp: bool = True,
) -> MediaSyncReport:
    """Idempotently sync every media key referenced in V2 from V1 S3 to V2 Cloudflare R2."""
    keys = collect_referenced_media_keys(v2_dsn)
    source_map = collect_v1_to_v2_media_key_map(v1_dsn) if v1_dsn else {}
    report = MediaSyncReport(total_keys=len(keys), errors=[])
    src = _make_client(source_cfg)
    dst = _make_client(target_cfg)

    for key in keys:
        src_key = source_map.get(key, key)
        try:
            if _object_exists(dst, target_cfg.bucket, key):
                report.already_present += 1
                continue

            if not _object_exists(src, source_cfg.bucket, src_key):
                report.missing_in_source += 1
                logger.warning("Missing V1 media object: %s (target=%s)", src_key, key)
                continue

            if dry_run:
                report.copied += 1
                continue

            obj = src.get_object(Bucket=source_cfg.bucket, Key=src_key)
            raw_bytes: bytes = obj["Body"].read()
            content_type = str(obj.get("ContentType") or "application/octet-stream")

            valid, webp_bytes = validate_and_convert_webp(raw_bytes)
            if not valid:
                report.corrupt_images += 1
                logger.warning("Corrupt image skipped: %s", key)
                continue

            dst.put_object(
                Bucket=target_cfg.bucket,
                Key=key,
                Body=raw_bytes,
                ContentType=content_type,
                CacheControl="public, max-age=31536000, immutable",
            )
            report.copied += 1

            if generate_webp and webp_bytes and not key.lower().endswith(".webp"):
                webp_key = key.rsplit(".", 1)[0] + ".webp" if "." in key else f"{key}.webp"
                if not _object_exists(dst, target_cfg.bucket, webp_key):
                    dst.put_object(
                        Bucket=target_cfg.bucket,
                        Key=webp_key,
                        Body=webp_bytes,
                        ContentType="image/webp",
                        CacheControl="public, max-age=31536000, immutable",
                    )
                    report.webp_generated += 1
        except Exception as exc:
            if report.errors is not None:
                report.errors.append(f"{key}: {exc}")
            logger.exception("Error syncing media key %s", key)

    return report

"""CLI entrypoint for QazMath V1 -> V2 ETL (`qazmath-etl run|verify|media-sync`)."""

from __future__ import annotations

import argparse
import json
import logging
import os
import sys

from qazmath_etl.media_sync import S3BucketConfig, sync_media_v1_to_r2
from qazmath_etl.pipeline import run_migration
from qazmath_etl.verify import verify_migration


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="qazmath-etl",
        description="Deterministic, idempotent V1 -> V2 QazMath database & media migration CLI.",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    p_run = sub.add_parser("run", help="Migrate all active V1 tables into V2 PostgreSQL 17.")
    p_run.add_argument(
        "--v1-dsn", default=os.getenv("V1_DATABASE_URL", ""), help="Read-only V1 PostgreSQL DSN"
    )
    p_run.add_argument(
        "--v2-dsn", default=os.getenv("V2_DATABASE_URL", ""), help="Target V2 PostgreSQL 17 DSN"
    )
    mode = p_run.add_mutually_exclusive_group()
    mode.add_argument(
        "--dry-run", action="store_true", help="Transform & report counts without writing to V2"
    )
    mode.add_argument("--apply", action="store_true", help="Execute idempotent transactional load into V2")

    p_ver = sub.add_parser("verify", help="Verify V1 vs V2 migration integrity and parity.")
    p_ver.add_argument("--v1-dsn", default=os.getenv("V1_DATABASE_URL", ""))
    p_ver.add_argument("--v2-dsn", default=os.getenv("V2_DATABASE_URL", ""))
    p_ver.add_argument("--sample-limit", type=int, default=200)

    p_med = sub.add_parser("media-sync", help="Idempotently sync V1 S3 images to V2 Cloudflare R2 (+WebP).")
    p_med.add_argument(
        "--v1-dsn",
        default=os.getenv("V1_DATABASE_URL", ""),
        help="Optional V1 DSN for sanitized-key source lookup",
    )
    p_med.add_argument("--v2-dsn", default=os.getenv("V2_DATABASE_URL", ""))
    p_med.add_argument("--apply", action="store_true", help="Actually copy objects (default is dry-run)")
    p_med.add_argument("--no-webp", action="store_true", help="Skip WebP sibling generation")
    return parser


def main(argv: list[str] | None = None) -> int:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    args = _build_parser().parse_args(argv)

    if args.command == "run":
        if not args.v1_dsn or not args.v2_dsn:
            print(
                "Error: --v1-dsn and --v2-dsn (or V1_DATABASE_URL / V2_DATABASE_URL) are required.",
                file=sys.stderr,
            )
            return 2
        apply_changes = bool(args.apply) and not bool(args.dry_run)
        report = run_migration(v1_dsn=args.v1_dsn, v2_dsn=args.v2_dsn, apply=apply_changes)
        print(json.dumps(report.to_dict(), indent=2, default=str))
        return 0

    if args.command == "verify":
        if not args.v1_dsn or not args.v2_dsn:
            print("Error: --v1-dsn and --v2-dsn are required.", file=sys.stderr)
            return 2
        v_report = verify_migration(
            v1_dsn=args.v1_dsn,
            v2_dsn=args.v2_dsn,
            sample_regrade_limit=args.sample_limit,
        )
        print(json.dumps(v_report.to_dict(), indent=2))
        return 0 if v_report.ok else 1

    if args.command == "media-sync":
        if not args.v2_dsn:
            print("Error: --v2-dsn (or V2_DATABASE_URL) is required.", file=sys.stderr)
            return 2
        src = S3BucketConfig(
            endpoint_url=os.environ["V1_S3_ENDPOINT_URL"],
            region=os.getenv("V1_S3_REGION", "auto"),
            bucket=os.environ["V1_S3_BUCKET"],
            access_key_id=os.environ["V1_S3_ACCESS_KEY_ID"],
            secret_access_key=os.environ["V1_S3_SECRET_ACCESS_KEY"],
        )
        dst = S3BucketConfig(
            endpoint_url=os.environ["S3_ENDPOINT_URL"],
            region=os.getenv("S3_REGION", "auto"),
            bucket=os.environ["S3_BUCKET"],
            access_key_id=os.environ["S3_ACCESS_KEY_ID"],
            secret_access_key=os.environ["S3_SECRET_ACCESS_KEY"],
        )
        m_report = sync_media_v1_to_r2(
            v2_dsn=args.v2_dsn,
            source_cfg=src,
            target_cfg=dst,
            v1_dsn=args.v1_dsn or None,
            dry_run=not bool(args.apply),
            generate_webp=not bool(args.no_webp),
        )
        print(json.dumps(m_report.__dict__, indent=2))
        return 0 if not m_report.errors else 1

    return 2


if __name__ == "__main__":
    raise SystemExit(main())

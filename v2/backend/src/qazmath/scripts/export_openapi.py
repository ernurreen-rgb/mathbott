"""Deterministic OpenAPI JSON exporter for TypeScript client generation (`openapi-typescript`)."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

from qazmath.core.config import Settings
from qazmath.main import create_app


def export_openapi_schema(output_path: Path) -> dict[str, object]:
    """Build the FastAPI OpenAPI 3.1 schema without touching live DB/Redis and write sorted JSON."""
    schema_settings = Settings(
        environment="test",
        database_url="postgresql+asyncpg://localhost:5432/qazmath_schema",
        redis_url="redis://127.0.0.1:6379/0",
        session_secret="openapi-schema-export-placeholder-secret-0123456789",  # noqa: S106
        app_base_url="http://localhost:3000",
    )
    app = create_app(settings=schema_settings)
    schema: dict[str, object] = app.openapi()
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(
        json.dumps(schema, indent=2, sort_keys=True, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    return schema


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Export QazMath V2 OpenAPI schema to JSON.")
    parser.add_argument(
        "--output",
        type=Path,
        default=Path("openapi.json"),
        help="Destination path for exported OpenAPI JSON file.",
    )
    args = parser.parse_args(argv)
    export_openapi_schema(args.output)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

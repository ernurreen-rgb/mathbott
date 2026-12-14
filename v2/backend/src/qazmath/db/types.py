"""Custom PostgreSQL SQLAlchemy column types (CITEXT, LTREE)."""

from __future__ import annotations

from typing import Any

from sqlalchemy.types import UserDefinedType


class CITEXT(UserDefinedType[str]):
    """PostgreSQL case-insensitive text extension type."""

    cache_ok = True

    def get_col_spec(self, **kw: Any) -> str:
        return "CITEXT"


class LTREE(UserDefinedType[str]):
    """PostgreSQL hierarchical label tree extension type."""

    cache_ok = True

    def get_col_spec(self, **kw: Any) -> str:
        return "LTREE"

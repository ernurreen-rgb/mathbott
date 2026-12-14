"""Store FSRS-4.5 difficulty per review-queue card.

Revision ID: 0002_review_queue_difficulty
Revises: 0001_v2_initial
Create Date: 2026-12-14 12:00:00.000000
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0002_review_queue_difficulty"
down_revision: str | Sequence[str] | None = "0001_v2_initial"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# FSRS-4.5 difficulty of a card whose first rating was Again (w4 + 2 * w5).
_INITIAL_DIFFICULTY = "7.6214"


def upgrade() -> None:
    op.add_column(
        "review_queue",
        sa.Column("difficulty", sa.Float(), server_default=_INITIAL_DIFFICULTY, nullable=False),
    )


def downgrade() -> None:
    op.drop_column("review_queue", "difficulty")

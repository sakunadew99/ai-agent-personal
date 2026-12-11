"""self-control: if-then plans per trigger and daily missions

Revision ID: 0048_discipline_plans_missions
Revises: 0047_habit_if_then_plan
Create Date: 2026-12-11 09:00:00.000000

Expand-only: two nullable JSON columns on discipline_goals. plans = {trigger: "If …, then I …"}, missions = the local
dates (ISO) a daily mission was done. Older code ignores them, so a rollback is safe.
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql


revision: str = '0048_discipline_plans_missions'
down_revision: Union[str, None] = '0047_habit_if_then_plan'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

JSON = sa.JSON().with_variant(postgresql.JSONB(), "postgresql")


def upgrade() -> None:
    op.add_column('discipline_goals', sa.Column('plans', JSON, nullable=True))
    op.add_column('discipline_goals', sa.Column('missions', JSON, nullable=True))


def downgrade() -> None:
    op.drop_column('discipline_goals', 'missions')
    op.drop_column('discipline_goals', 'plans')

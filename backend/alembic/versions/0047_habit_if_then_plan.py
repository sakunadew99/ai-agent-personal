"""habit if-then plan

Revision ID: 0047_habit_if_then_plan
Revises: 0046_login_limit_shared_cache
Create Date: 2026-12-11 01:00:00.000000

Expand-only: one nullable column, habits.plan ("When I ___, I will ___"). Existing habits keep working without it.
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = '0047_habit_if_then_plan'
down_revision: Union[str, None] = '0046_login_limit_shared_cache'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('habits', sa.Column('plan', sa.String(length=200), nullable=True))


def downgrade() -> None:
    op.drop_column('habits', 'plan')

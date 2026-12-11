"""bullet journal: events, notes and future-log items (tasks on a day stay in tasks)

Revision ID: 0049_bullet_journal
Revises: 0048_discipline_plans_missions
Create Date: 2026-12-11 12:00:00.000000

Expand-only: one new table, nothing else changes.
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = '0049_bullet_journal'
down_revision: Union[str, None] = '0048_discipline_plans_missions'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table('bujo_entries',
    sa.Column('id', sa.Uuid(), nullable=False),
    sa.Column('user_id', sa.Uuid(), nullable=False),
    sa.Column('month', sa.Date(), nullable=False),
    sa.Column('day', sa.Date(), nullable=True),
    sa.Column('at', sa.Time(), nullable=True),
    sa.Column('kind', sa.String(length=8), nullable=False),
    sa.Column('text', sa.String(length=300), nullable=False),
    sa.Column('signifier', sa.String(length=8), server_default='none', nullable=False),
    sa.Column('status', sa.String(length=12), server_default='open', nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
    sa.CheckConstraint("kind IN ('task','event','note')", name='ck_bujo_entries_kind'),
    sa.CheckConstraint("signifier IN ('none','priority','idea')", name='ck_bujo_entries_signifier'),
    sa.CheckConstraint("status IN ('open','done','cancelled')", name='ck_bujo_entries_status'),
    sa.CheckConstraint("kind <> 'task' OR day IS NULL", name='ck_bujo_entries_task_month'),
    sa.ForeignKeyConstraint(['user_id'], ['users.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id'))
    op.create_index(op.f('ix_bujo_entries_user_id'), 'bujo_entries', ['user_id'], unique=False)
    op.create_index('ix_bujo_entries_user_month', 'bujo_entries', ['user_id', 'month'], unique=False)


def downgrade() -> None:
    op.drop_index('ix_bujo_entries_user_month', table_name='bujo_entries')
    op.drop_index(op.f('ix_bujo_entries_user_id'), table_name='bujo_entries')
    op.drop_table('bujo_entries')

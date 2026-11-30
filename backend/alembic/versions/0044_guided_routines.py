"""guided routines: step type, timer seconds, zones (sides), how-to text, count target and options on routine steps; step time log

Revision ID: 0044_guided_routines
Revises: 0043_life_roadmap
Create Date: 2026-11-30 10:00:00.000000

Expand-only: six columns on routine_steps (step_type has a server default, the rest are nullable) and one new table.
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql


revision: str = '0044_guided_routines'
down_revision: Union[str, None] = '0043_life_roadmap'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

JSON = sa.JSON().with_variant(postgresql.JSONB(), "postgresql")


def upgrade() -> None:
    op.add_column('routine_steps', sa.Column('step_type', sa.String(length=8), server_default='check', nullable=False))
    op.add_column('routine_steps', sa.Column('seconds', sa.Integer(), nullable=True))
    op.add_column('routine_steps', sa.Column('zones', JSON, nullable=True))
    op.add_column('routine_steps', sa.Column('howto', JSON, nullable=True))
    op.add_column('routine_steps', sa.Column('count_target', sa.Integer(), nullable=True))
    op.add_column('routine_steps', sa.Column('options', JSON, nullable=True))
    op.create_check_constraint('ck_routine_steps_step_type', 'routine_steps', "step_type IN ('check','timer','sides','howto','count')")
    op.create_check_constraint('ck_routine_steps_seconds', 'routine_steps', 'seconds IS NULL OR (seconds BETWEEN 1 AND 14400)')

    op.create_table('routine_step_logs',
    sa.Column('id', sa.Uuid(), nullable=False),
    sa.Column('user_id', sa.Uuid(), nullable=False),
    sa.Column('step_id', sa.Uuid(), nullable=False),
    sa.Column('local_date', sa.Date(), nullable=False),
    sa.Column('seconds', sa.Integer(), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    sa.CheckConstraint('seconds BETWEEN 1 AND 14400', name='ck_routine_step_logs_seconds'),
    sa.ForeignKeyConstraint(['user_id'], ['users.id'], ondelete='CASCADE'),
    sa.ForeignKeyConstraint(['step_id'], ['routine_steps.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id'))
    op.create_index(op.f('ix_routine_step_logs_user_id'), 'routine_step_logs', ['user_id'], unique=False)
    op.create_index(op.f('ix_routine_step_logs_step_id'), 'routine_step_logs', ['step_id'], unique=False)


def downgrade() -> None:
    op.drop_index(op.f('ix_routine_step_logs_step_id'), table_name='routine_step_logs')
    op.drop_index(op.f('ix_routine_step_logs_user_id'), table_name='routine_step_logs')
    op.drop_table('routine_step_logs')
    op.drop_constraint('ck_routine_steps_seconds', 'routine_steps', type_='check')
    op.drop_constraint('ck_routine_steps_step_type', 'routine_steps', type_='check')
    for col in ('options', 'count_target', 'howto', 'zones', 'seconds', 'step_type'):
        op.drop_column('routine_steps', col)

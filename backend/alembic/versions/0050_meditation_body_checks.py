"""meditation timer sessions and on-phone body checks (blink rate, screen distance, finger pulse)

Revision ID: 0050_meditation_body_checks
Revises: 0049_bullet_journal
Create Date: 2026-12-12 12:00:00.000000

Expand-only: two new tables, nothing else changes.
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql


revision: str = '0050_meditation_body_checks'
down_revision: Union[str, None] = '0049_bullet_journal'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

JSON = sa.JSON().with_variant(postgresql.JSONB(), "postgresql")


def upgrade() -> None:
    op.create_table('meditation_sessions',
    sa.Column('id', sa.Uuid(), nullable=False),
    sa.Column('user_id', sa.Uuid(), nullable=False),
    sa.Column('practice', sa.String(length=10), nullable=False),
    sa.Column('pace', sa.String(length=10), nullable=True),
    sa.Column('started_at', sa.DateTime(timezone=True), nullable=False),
    sa.Column('ended_at', sa.DateTime(timezone=True), nullable=False),
    sa.Column('local_date', sa.Date(), nullable=False),
    sa.Column('planned_s', sa.Integer(), nullable=True),
    sa.Column('seconds', sa.Integer(), nullable=False),
    sa.Column('completed', sa.Boolean(), nullable=False),
    sa.Column('mood_before', sa.Integer(), nullable=True),
    sa.Column('mood_after', sa.Integer(), nullable=True),
    sa.Column('stress_before', sa.Integer(), nullable=True),
    sa.Column('stress_after', sa.Integer(), nullable=True),
    sa.Column('hr_before', sa.Integer(), nullable=True),
    sa.Column('hr_after', sa.Integer(), nullable=True),
    sa.Column('hr_source', sa.String(length=8), nullable=True),
    sa.Column('hrv_before', sa.Integer(), nullable=True),
    sa.Column('hrv_after', sa.Integer(), nullable=True),
    sa.Column('breaths', sa.Integer(), nullable=True),
    sa.Column('resets', sa.Integer(), nullable=True),
    sa.Column('miscounts', sa.Integer(), nullable=True),
    sa.Column('eyes_closed_pct', sa.Integer(), nullable=True),
    sa.Column('nods', sa.Integer(), nullable=True),
    sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
    sa.CheckConstraint("practice IN ('silent','pacer','counting','body_scan','kindness')", name='ck_meditation_sessions_practice'),
    sa.CheckConstraint("pace IS NULL OR pace IN ('resonance','box','478','sigh')", name='ck_meditation_sessions_pace'),
    sa.CheckConstraint('seconds BETWEEN 0 AND 21600', name='ck_meditation_sessions_seconds'),
    sa.CheckConstraint('planned_s IS NULL OR planned_s BETWEEN 60 AND 21600', name='ck_meditation_sessions_planned'),
    sa.CheckConstraint('ended_at >= started_at', name='ck_meditation_sessions_order'),
    sa.CheckConstraint('(mood_before IS NULL OR mood_before BETWEEN 1 AND 5) AND (mood_after IS NULL OR mood_after BETWEEN 1 AND 5)'
                       ' AND (stress_before IS NULL OR stress_before BETWEEN 1 AND 5) AND (stress_after IS NULL OR stress_after BETWEEN 1 AND 5)',
                       name='ck_meditation_sessions_scales'),
    sa.CheckConstraint('(hr_before IS NULL OR hr_before BETWEEN 30 AND 220) AND (hr_after IS NULL OR hr_after BETWEEN 30 AND 220)',
                       name='ck_meditation_sessions_hr'),
    sa.CheckConstraint("hr_source IS NULL OR hr_source IN ('band','finger')", name='ck_meditation_sessions_hr_source'),
    sa.CheckConstraint('(hrv_before IS NULL OR hrv_before BETWEEN 1 AND 300) AND (hrv_after IS NULL OR hrv_after BETWEEN 1 AND 300)',
                       name='ck_meditation_sessions_hrv'),
    sa.CheckConstraint('(breaths IS NULL OR breaths >= 0) AND (resets IS NULL OR resets >= 0) AND (miscounts IS NULL OR miscounts >= 0)',
                       name='ck_meditation_sessions_counts'),
    sa.CheckConstraint('eyes_closed_pct IS NULL OR eyes_closed_pct BETWEEN 0 AND 100', name='ck_meditation_sessions_eyes'),
    sa.CheckConstraint('nods IS NULL OR nods >= 0', name='ck_meditation_sessions_nods'),
    sa.ForeignKeyConstraint(['user_id'], ['users.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('user_id', 'started_at', name='uq_meditation_sessions_user_start'))
    op.create_index(op.f('ix_meditation_sessions_user_id'), 'meditation_sessions', ['user_id'], unique=False)
    op.create_index('ix_meditation_sessions_user_day', 'meditation_sessions', ['user_id', 'local_date'], unique=False)

    op.create_table('body_checks',
    sa.Column('id', sa.Uuid(), nullable=False),
    sa.Column('user_id', sa.Uuid(), nullable=False),
    sa.Column('kind', sa.String(length=10), nullable=False),
    sa.Column('value', sa.Numeric(precision=8, scale=2), nullable=False),
    sa.Column('unit', sa.String(length=8), nullable=False),
    sa.Column('details', JSON, nullable=True),
    sa.Column('measured_at', sa.DateTime(timezone=True), nullable=False),
    sa.Column('local_date', sa.Date(), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    sa.CheckConstraint("kind IN ('blink','distance','pulse')", name='ck_body_checks_kind'),
    sa.CheckConstraint('value >= 0', name='ck_body_checks_value'),
    sa.ForeignKeyConstraint(['user_id'], ['users.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('user_id', 'kind', 'measured_at', name='uq_body_checks_user_kind_at'))
    op.create_index(op.f('ix_body_checks_user_id'), 'body_checks', ['user_id'], unique=False)
    op.create_index('ix_body_checks_user_kind_at', 'body_checks', ['user_id', 'kind', 'measured_at'], unique=False)


def downgrade() -> None:
    op.drop_index('ix_body_checks_user_kind_at', table_name='body_checks')
    op.drop_index(op.f('ix_body_checks_user_id'), table_name='body_checks')
    op.drop_table('body_checks')
    op.drop_index('ix_meditation_sessions_user_day', table_name='meditation_sessions')
    op.drop_index(op.f('ix_meditation_sessions_user_id'), table_name='meditation_sessions')
    op.drop_table('meditation_sessions')

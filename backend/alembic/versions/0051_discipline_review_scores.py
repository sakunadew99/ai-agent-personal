"""discipline lapse review (where / what came just before) and the monthly self-check (PPCS-6)

Revision ID: 0051_discipline_review_scores
Revises: 0050_meditation_body_checks
Create Date: 2026-12-12 18:00:00.000000

Expand-only: two nullable columns on discipline_events and one new table. Old app versions keep working.
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql


revision: str = '0051_discipline_review_scores'
down_revision: Union[str, None] = '0050_meditation_body_checks'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

JSON = sa.JSON().with_variant(postgresql.JSONB(), "postgresql")


def upgrade() -> None:
    with op.batch_alter_table('discipline_events') as b:
        b.add_column(sa.Column('place', sa.String(length=12), nullable=True))
        b.add_column(sa.Column('cue', sa.String(length=16), nullable=True))

    op.create_table('discipline_scores',
    sa.Column('id', sa.Uuid(), nullable=False),
    sa.Column('user_id', sa.Uuid(), nullable=False),
    sa.Column('goal_id', sa.Uuid(), nullable=False),
    sa.Column('taken_on', sa.Date(), nullable=False),
    sa.Column('answers', JSON, nullable=False),
    sa.Column('total', sa.Integer(), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
    sa.CheckConstraint('total BETWEEN 6 AND 42', name='ck_discipline_scores_total'),
    sa.ForeignKeyConstraint(['goal_id'], ['discipline_goals.id'], ondelete='CASCADE'),
    sa.ForeignKeyConstraint(['user_id'], ['users.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('goal_id', 'taken_on', name='uq_discipline_scores_goal_day'))
    op.create_index(op.f('ix_discipline_scores_user_id'), 'discipline_scores', ['user_id'], unique=False)
    op.create_index('ix_discipline_scores_user_goal', 'discipline_scores', ['user_id', 'goal_id', 'taken_on'], unique=False)


def downgrade() -> None:
    op.drop_index('ix_discipline_scores_user_goal', table_name='discipline_scores')
    op.drop_index(op.f('ix_discipline_scores_user_id'), table_name='discipline_scores')
    op.drop_table('discipline_scores')
    with op.batch_alter_table('discipline_events') as b:
        b.drop_column('cue')
        b.drop_column('place')

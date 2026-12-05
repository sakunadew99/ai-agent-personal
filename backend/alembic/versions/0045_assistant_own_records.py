"""Assistant + money fixes (data only, no schema change).

1. Adding your own task or logging money you already spent runs at once (Undo in the chat), like water and lists.
   Existing accounts had create_task / create_expense on "approval", so every "spent 650 on lunch" waited for a tap.
2. Your profile currency follows your money plan's currency. The plan was saved in LKR while the profile stayed on the
   default USD, so the Finance summary (and other screens that use the profile currency) showed 0.

Downgrade puts the two tools back on "approval"; the currency sync is kept (the earlier value isn't known).

Revision ID: 0045_assistant_own_records
Revises: 0044_guided_routines
"""
from typing import Sequence, Union

from alembic import op

revision: str = "0045_assistant_own_records"
down_revision: Union[str, None] = "0044_guided_routines"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("UPDATE user_permissions SET mode = 'allow' WHERE tool_name IN ('create_task', 'create_expense') AND mode = 'approval'")
    if op.get_bind().dialect.name == "postgresql":
        op.execute(
            "UPDATE user_profiles SET currency = upper(app_prefs->'money'->>'currency') "
            "WHERE app_prefs->'money'->>'currency' ~ '^[A-Za-z]{3}$' AND currency IS DISTINCT FROM upper(app_prefs->'money'->>'currency')"
        )


def downgrade() -> None:
    op.execute("UPDATE user_permissions SET mode = 'approval' WHERE tool_name IN ('create_task', 'create_expense') AND mode = 'allow'")

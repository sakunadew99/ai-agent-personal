"""Wind-down: bedtime plan, tonight's sleep music and Sinhala affirmation, tomorrow's first task. Plain code."""
import re
import uuid

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.clock import now_utc, zone
from app.core.database import get_db
from app.core.deps import get_current_user
from app.models.entities import User, UserProfile

router = APIRouter()
HHMM = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")


class FirstTaskIn(BaseModel):
    task_id: uuid.UUID | None = None


def _now(db: Session, user: User):
    p = db.scalar(select(UserProfile).where(UserProfile.user_id == user.id))
    return now_utc().astimezone(zone(p.timezone if p and p.timezone else "Asia/Colombo"))


@router.get("/winddown")
def winddown_view(wake: str | None = Query(default=None, description="Tomorrow's alarm, HH:MM"), db: Session = Depends(get_db),
                  user: User = Depends(get_current_user)):
    """Tonight's plan: bedtime and wind-down start, sleep music, a Sinhala sleep affirmation, tomorrow's tasks and your first one."""
    from app.services import winddown
    if wake is not None and not HHMM.match(wake):
        raise HTTPException(422, "wake must be HH:MM")
    return winddown.view(db, user.id, _now(db, user), wake)


@router.put("/winddown/first")
def winddown_first(data: FirstTaskIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Pick tomorrow's first task (or clear it with null). It shows first on the alarm's morning screen."""
    from app.services import winddown
    out = winddown.set_first(db, user.id, data.task_id, winddown.tomorrow_of(_now(db, user)))
    db.commit()
    return out

"""Smart wake alarm extras (the alarm itself rings on the phone, offline)."""
from datetime import date

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.deps import get_current_user
from app.models.entities import User
from app.schemas import dto

router = APIRouter()


@router.get("/wake/prepare")
def wake_prepare(day: date, wake: str | None = Query(default=None, pattern=r"^\d{2}:\d{2}$"), lang: str = Query(default="en", pattern="^(en|si)$"),
                 streak: int = Query(default=0, ge=0, le=10000), db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Tomorrow's wake-up message + briefing for the phone to save (AI wording with a plain fallback; Sinhala voice if available)."""
    from app.services import wake as svc
    out = svc.prepare(db, user, day, wake, lang, streak); db.commit(); return out


@router.post("/wake/events")
def wake_events(data: dto.WakeEventsIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """The phone's wake log: streak points for on-time wake-ups (once per day) and the weekly coach."""
    from app.services import wake as svc
    out = svc.save_events(db, user, [e.model_dump() for e in data.events]); db.commit(); return out


@router.get("/wake/stats")
def wake_stats(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    from app.services import wake as svc
    return svc.stats(db, user)

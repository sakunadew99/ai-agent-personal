"""Meditation timer sessions, a daily program, and on-phone body checks (blink rate, screen distance, finger pulse).
Plain code, private: never sent to AI. Camera frames never reach the server, only the numbers."""
import uuid
from typing import Literal

from fastapi import APIRouter, Depends, Header, Query
from fastapi.encoders import jsonable_encoder
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.deps import get_current_user
from app.models.entities import User
from app.schemas import dto
from app.services import idempotency, meditation

router = APIRouter()


def _once(db: Session, user: User, key: str | None, data, make):
    """A retried request with the same Idempotency-Key returns the first answer instead of saving twice."""
    payload_hash = idempotency.canonical_hash(data.model_dump(mode="json"))
    previous = idempotency.replay(db, user.id, key, payload_hash)
    if previous is not None:
        return previous.response_json
    out = make()
    idempotency.remember(db, user.id, key, payload_hash, jsonable_encoder(out), 201)
    db.commit()
    return out


@router.get("/meditation/summary")
def meditation_summary(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Today, this week, streaks, the last 7 days, your own before/after averages and the program's progress."""
    return meditation.summary(db, user.id)


@router.get("/meditation/sessions")
def meditation_sessions(limit: int = Query(default=30, ge=1, le=200), db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    return meditation.list_sessions(db, user.id, limit)


@router.post("/meditation/sessions", status_code=201)
def meditation_create(data: dto.MeditationSessionIn, idempotency_key: str | None = Header(default=None, max_length=100),
                      db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Save a finished sit. Sending the same start time again returns the saved sit instead of a second one."""
    return _once(db, user, idempotency_key, data, lambda: meditation.create_session(db, user.id, data))


@router.patch("/meditation/sessions/{session_id}")
def meditation_after(session_id: uuid.UUID, data: dto.MeditationAfterIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    out = meditation.update_after(db, user.id, session_id, data); db.commit(); return out


@router.delete("/meditation/sessions/{session_id}", status_code=204)
def meditation_delete(session_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    meditation.delete_session(db, user.id, session_id); db.commit()


@router.put("/meditation/program")
def meditation_program(data: dto.MeditationProgramIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Start (or change) a daily-minutes program, e.g. 13 minutes a day for 8 weeks; an empty start ends it."""
    meditation.set_program(db, user.id, data.start, data.target_minutes, data.weeks); db.commit()
    return meditation.summary(db, user.id)["program"]


@router.get("/body-checks/summary")
def body_checks_summary(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    return meditation.checks_summary(db, user.id)


@router.get("/body-checks")
def body_checks(kind: Literal["blink", "distance", "pulse"] | None = None, limit: int = Query(default=30, ge=1, le=200),
                db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    return meditation.list_checks(db, user.id, kind, limit)


@router.post("/body-checks", status_code=201)
def body_check_create(data: dto.BodyCheckIn, idempotency_key: str | None = Header(default=None, max_length=100),
                      db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Save a blink-rate, screen-distance or pulse reading measured on the phone (numbers only)."""
    return _once(db, user, idempotency_key, data, lambda: meditation.create_check(db, user.id, data))


@router.delete("/body-checks/{check_id}", status_code=204)
def body_check_delete(check_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    meditation.delete_check(db, user.id, check_id); db.commit()

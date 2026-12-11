"""Bullet journal: daily, monthly and future logs, rapid logging and migration. Plain code, private (never sent to AI)."""
import re
import uuid
from datetime import date

from fastapi import APIRouter, Depends, Header, HTTPException, Query
from fastapi.encoders import jsonable_encoder
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.deps import get_current_user, owned
from app.models.entities import BujoEntry, User
from app.schemas import dto
from app.services import bujo, idempotency

router = APIRouter()
MONTH = re.compile(r"^\d{4}-(0[1-9]|1[0-2])$")


def _month(value: str | None) -> date | None:
    if value is None:
        return None
    if not MONTH.match(value):
        raise HTTPException(422, "Month must look like 2026-12")
    return bujo.parse_month(value)


@router.get("/bujo/day")
def bujo_day(day: date | None = Query(default=None, alias="date"), db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """One day's page: your tasks for that day (•/×), events (○) and notes (–) in the order you logged them."""
    return bujo.day_view(db, user.id, day)


@router.get("/bujo/month")
def bujo_month(month: str | None = Query(default=None, max_length=7), db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """The month: each day's events, notes, tasks done and mood, the month's own tasks, and a habit grid."""
    return bujo.month_view(db, user.id, _month(month))


@router.get("/bujo/future")
def bujo_future(start: str | None = Query(default=None, alias="from", max_length=7), db: Session = Depends(get_db),
                user: User = Depends(get_current_user)):
    """The next six months: dated tasks and things you parked for a month."""
    return bujo.future_view(db, user.id, _month(start))


@router.get("/bujo/migrate")
def bujo_migrate(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Everything still open from before today: decide done, today, a later month, or strike it out."""
    return bujo.migrate_view(db, user.id)


@router.post("/bujo/entries", status_code=201)
def bujo_create(data: dto.BujoEntryIn, idempotency_key: str | None = Header(default=None, max_length=100),
                db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Rapid log. A task on a day becomes one of your normal tasks; events, notes and month items stay in the journal.
    A retried request with the same Idempotency-Key returns the first answer instead of logging twice."""
    payload_hash = idempotency.canonical_hash(data.model_dump(mode="json"))
    previous = idempotency.replay(db, user.id, idempotency_key, payload_hash)
    if previous is not None:
        return previous.response_json
    out = bujo.create(db, user.id, data.text, data.day, data.month, data.kind, data.signifier)
    idempotency.remember(db, user.id, idempotency_key, payload_hash, jsonable_encoder(out), 201)
    db.commit()
    return out


@router.patch("/bujo/entries/{entry_id}")
def bujo_update(entry_id: uuid.UUID, data: dto.BujoEntryUpdate, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    out = bujo.update(db, user.id, entry_id, data.text, data.signifier); db.commit(); return out


@router.delete("/bujo/entries/{entry_id}", status_code=204)
def bujo_delete(entry_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    db.delete(owned(db, BujoEntry, user.id, entry_id)); db.commit()


@router.post("/bujo/act")
def bujo_act(data: dto.BujoActIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """× done, reopen, strike out, > move to a day or < schedule to a month, for one or many bullets."""
    out = bujo.act(db, user.id, data.refs, data.action, data.to); db.commit(); return out

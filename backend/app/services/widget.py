"""Home-screen widget taps made while Sakuna was closed: 💧 water, ⚡ exercise snack, 🧪 today's experiment.

The widget can't call the API itself (the sign-in token lives inside the app), so each tap is saved on the phone with its
own id and time, then sent here as a batch the next time the app opens. Each id is applied once (idempotency_keys, per
user) and at the tap's own time, so a tap from last night still lands on last night. Taps older than 2 days or from the
future are dropped. Plain code, no AI.
"""
from __future__ import annotations

from datetime import datetime, time, timedelta, timezone

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.clock import now_utc, zone
from app.models.entities import IdempotencyKey, UserProfile
from app.services.idempotency import canonical_hash

WATER_ML = 250
MAX_AGE = timedelta(days=2)
EARLY = timedelta(minutes=5)          # phone clocks drift a little


def _tz(db: Session, user_id):
    p = db.scalar(select(UserProfile).where(UserProfile.user_id == user_id))
    return zone(p.timezone if p else None)


def apply(db: Session, user_id, ticks: list[dict]) -> dict:
    """ticks: [{id, what, at}]. Returns the ids the phone can forget (applied, repeated or too old) and what was added."""
    from app.services import experiments, mindset, snacks

    tz = _tz(db, user_id)
    now = now_utc()
    today = now.astimezone(tz).date()
    keys = {t["id"]: f"widget:{t['id']}" for t in ticks}
    seen = set(db.scalars(select(IdempotencyKey.key).where(IdempotencyKey.user_id == user_id,
                                                           IdempotencyKey.key.in_(list(keys.values())))).all())
    added = {"water": 0, "snack": 0, "experiment": 0}
    done: list[str] = []
    skipped = 0
    for t in sorted(ticks, key=lambda x: x["at"] if x["at"].tzinfo else x["at"].replace(tzinfo=timezone.utc)):
        key = keys[t["id"]]
        done.append(t["id"])
        if key in seen:
            continue
        seen.add(key)
        at = t["at"] if t["at"].tzinfo else t["at"].replace(tzinfo=timezone.utc)
        ok = now - MAX_AGE <= at <= now + EARLY
        if ok:
            at = min(at, now)
            day = at.astimezone(tz).date()
            if t["what"] == "water":
                mindset.add_water(db, user_id, day, WATER_ML, datetime.combine(day, time.min, tz))
            elif t["what"] == "snack":
                snacks.log(db, user_id, at)
            else:
                try:
                    experiments.check(db, user_id, today, day, True)
                except HTTPException:            # no experiment running, or that day isn't part of it
                    ok = False
        if ok:
            added[t["what"]] += 1
        else:
            skipped += 1
        db.add(IdempotencyKey(user_id=user_id, key=key, request_hash=canonical_hash({"what": t["what"], "at": at.isoformat()}),
                              response_json={"what": t["what"], "applied": ok}, status_code=200))
    db.flush()
    return {"done": done, "added": added, "skipped": skipped}

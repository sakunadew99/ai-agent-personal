"""Exercise snacks: three 1-2 minute bursts of vigorous everyday activity a day (stairs, fast walk, squats...).

Why: in 25,241 adults who didn't exercise, about three such bursts a day went with 38-40% lower all-cause mortality
(Stamatakis et al. 2022, Nature Medicine, UK Biobank, observational). Each burst is one health record you log with a
tap; three in a day earns habit points once. Plain code, no AI.
"""
from __future__ import annotations

from datetime import date, datetime, time, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.clock import now_utc, zone
from app.models.entities import HealthRecord, UserProfile

TARGET = 3
METRIC = "exercise_snack"
IDEAS = ["🏃 1 minute up and down the stairs", "🚶 2 minutes of fast walking", "🦵 20 squats", "🤸 30 jumping jacks (or quiet march)",
         "💪 10 push-ups (or wall push-ups)", "🧗 1 minute of mountain climbers", "🚲 cycle uphill for 1 minute"]


def _tz(db: Session, user_id):
    p = db.scalar(select(UserProfile).where(UserProfile.user_id == user_id))
    return zone(p.timezone if p else None)


def _counts(db: Session, user_id, start_day: date, days: int, tz) -> list[int]:
    start = datetime.combine(start_day, time.min, tzinfo=tz)
    rows = db.scalars(select(HealthRecord.recorded_at).where(HealthRecord.user_id == user_id, HealthRecord.metric == METRIC,
                                                             HealthRecord.recorded_at >= start, HealthRecord.recorded_at < start + timedelta(days=days))).all()
    out = [0] * days
    for at in rows:
        k = (at.astimezone(tz).date() - start_day).days
        if 0 <= k < days:
            out[k] += 1
    return out


def today(db: Session, user_id) -> dict:
    tz = _tz(db, user_id)
    day = now_utc().astimezone(tz).date()
    week = _counts(db, user_id, day - timedelta(days=6), 7, tz)
    n = week[-1]
    return {"count": n, "target": TARGET, "done": n >= TARGET, "week": week, "days_met_week": sum(1 for c in week if c >= TARGET),
            "idea": IDEAS[(day.toordinal() + n) % len(IDEAS)], "ideas": IDEAS,
            "why": "Three 1-2 minute bursts a day (stairs, fast walk, squats) went with much lower mortality in people who don't exercise."}


def log(db: Session, user_id, at: datetime | None = None) -> dict:
    """One burst, now or at `at` (a home-screen widget tap synced later lands on its own day)."""
    from app.services import game
    at = at or now_utc()
    tz = _tz(db, user_id)
    db.add(HealthRecord(user_id=user_id, metric=METRIC, value=1, unit="burst", recorded_at=at, source="manual"))
    db.flush()
    day = at.astimezone(tz).date()
    out = today(db, user_id)
    if _counts(db, user_id, day, 1, tz)[0] == TARGET:            # once a day, when that day's third burst is logged
        out["points"] = game.award_safely(db, user_id, "habit", f"snacks:{day}", "3 exercise snacks today", 10, "health")
    return out

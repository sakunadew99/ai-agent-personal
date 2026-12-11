"""Meditation timer sessions, a daily-minutes program, and on-phone body checks. Plain code, no AI, private.

- Sessions come from the phone's timer: practice, length, before/after mood and stress, heart rate from the band or a
  finger on the camera, breath counting (rounds, self-caught resets, miscounts) and the optional eyes-closed check.
- The summary is arithmetic only: minutes per day, streaks, and your own average change before vs after.
- Program: a daily target for some weeks (by default 13 minutes a day for 8 weeks: Basso et al. 2019 found benefits
  at 8 weeks but not at 4), kept in the profile's app_prefs under "meditation".
- Body checks: blink rate, screen distance and finger pulse, measured on the phone. Only the numbers arrive here.
"""
from __future__ import annotations

import uuid
from datetime import date, timedelta
from decimal import Decimal

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.clock import as_utc, now_utc, zone
from app.core.deps import owned
from app.models.entities import BodyCheck, MeditationSession, UserProfile
from app.schemas.dto import BodyCheckIn, MeditationAfterIn, MeditationSessionIn

MIN_SIT_S = 60                       # a sit shorter than a minute doesn't count towards streaks or the program
UNITS = {"blink": "per_min", "distance": "cm", "pulse": "bpm"}
LIMITS = {"blink": (0, 80), "distance": (5, 150), "pulse": (30, 220)}
FIELDS = ("practice", "pace", "planned_s", "seconds", "completed", "mood_before", "mood_after", "stress_before", "stress_after",
          "hr_before", "hr_after", "hr_source", "hrv_before", "hrv_after", "breaths", "resets", "miscounts", "eyes_closed_pct", "nods")


def _profile(db: Session, user_id) -> UserProfile:
    p = db.scalar(select(UserProfile).where(UserProfile.user_id == user_id))
    if p is None:
        p = UserProfile(user_id=user_id)
        db.add(p); db.flush()
    return p


def _tz(db: Session, user_id):
    p = db.scalar(select(UserProfile).where(UserProfile.user_id == user_id))
    return zone(p.timezone if p and p.timezone else "Asia/Colombo")


def _avg(values: list[float]) -> float | None:
    return round(sum(values) / len(values), 1) if values else None


# ------------------------------------------------------------------ sessions

def session_out(s: MeditationSession) -> dict:
    out = {k: getattr(s, k) for k in FIELDS}
    out.update(id=s.id, started_at=as_utc(s.started_at), ended_at=as_utc(s.ended_at), local_date=s.local_date,
               minutes=round(s.seconds / 60, 1))
    return out


def create_session(db: Session, user_id, data: MeditationSessionIn) -> dict:
    start, end = as_utc(data.started_at), as_utc(data.ended_at)
    if end < start:
        raise HTTPException(422, "The session must end after it starts")
    if start > now_utc() + timedelta(minutes=5):
        raise HTTPException(422, "The session can't start in the future")
    if data.seconds > (end - start).total_seconds() + 60:
        raise HTTPException(422, "Practised time is longer than the session")
    if data.pace and data.practice != "pacer":
        raise HTTPException(422, "A breathing pattern goes with the breath pacer only")
    # The phone resends a session it couldn't confirm: the same start time means the same sit.
    same = db.scalar(select(MeditationSession).where(MeditationSession.user_id == user_id, MeditationSession.started_at == start))
    if same is not None:
        return session_out(same)
    row = MeditationSession(user_id=user_id, started_at=start, ended_at=end, local_date=start.astimezone(_tz(db, user_id)).date(),
                            **{k: getattr(data, k) for k in FIELDS})
    db.add(row); db.flush()
    return session_out(row)


def update_after(db: Session, user_id, session_id: uuid.UUID, data: MeditationAfterIn) -> dict:
    row = owned(db, MeditationSession, user_id, session_id)
    for k, v in data.model_dump(exclude_unset=True).items():
        setattr(row, k, v)
    row.updated_at = now_utc()
    db.flush()
    return session_out(row)


def delete_session(db: Session, user_id, session_id: uuid.UUID) -> None:
    db.delete(owned(db, MeditationSession, user_id, session_id)); db.flush()


def list_sessions(db: Session, user_id, limit: int = 30) -> list[dict]:
    rows = db.scalars(select(MeditationSession).where(MeditationSession.user_id == user_id)
                      .order_by(MeditationSession.started_at.desc()).limit(limit)).all()
    return [session_out(s) for s in rows]


# ------------------------------------------------------------------ program (kept in app_prefs)

def program_settings(db: Session, user_id) -> dict | None:
    p = db.scalar(select(UserProfile).where(UserProfile.user_id == user_id))
    raw = ((p.app_prefs or {}).get("meditation") or {}) if p else {}
    try:
        start = date.fromisoformat(str(raw["start"]))
    except (KeyError, ValueError):
        return None
    return {"start": start, "target_minutes": int(raw.get("target_minutes", 13)), "weeks": int(raw.get("weeks", 8))}


def set_program(db: Session, user_id, start: date | None, target_minutes: int, weeks: int) -> None:
    p = _profile(db, user_id)
    prefs = dict(p.app_prefs or {})
    if start is None:
        prefs.pop("meditation", None)
    else:
        prefs["meditation"] = {"start": start.isoformat(), "target_minutes": target_minutes, "weeks": weeks}
    p.app_prefs = prefs
    db.flush()


def _program(cfg: dict | None, minutes_by_day: dict[date, float], today: date) -> dict | None:
    if not cfg:
        return None
    start, target, weeks = cfg["start"], cfg["target_minutes"], cfg["weeks"]
    total = weeks * 7
    end = start + timedelta(days=total - 1)
    today_min = minutes_by_day.get(today, 0)
    done_today = today_min >= target
    day = (today - start).days + 1                      # 1 = the first day; 0 or less = not started yet
    if day < 1:
        left = total
    elif today > end:
        left = 0
    else:
        left = (end - today).days + (0 if done_today else 1)
    return {"start": start, "end": end, "target_minutes": target, "weeks": weeks, "total_days": total,
            "day": max(0, min(day, total)), "week": (min(day, total) - 1) // 7 + 1 if day >= 1 else 0,
            "days_done": sum(1 for d, m in minutes_by_day.items() if start <= d <= min(today, end) and m >= target),
            "today_minutes": round(today_min, 1), "today_done": done_today, "started": day >= 1, "finished": today > end,
            "days_left": left}


# ------------------------------------------------------------------ summary

def _streaks(days: set[date], today: date) -> tuple[int, int]:
    """Current streak (today, or up to yesterday if you haven't sat yet today) and the best one."""
    cur, d = 0, today if today in days else today - timedelta(days=1)
    while d in days:
        cur += 1; d -= timedelta(days=1)
    best = run = 0
    prev = None
    for d in sorted(days):
        run = run + 1 if prev is not None and d == prev + timedelta(days=1) else 1
        best, prev = max(best, run), d
    return cur, best


def summary(db: Session, user_id, today: date | None = None) -> dict:
    tz = _tz(db, user_id)
    today = today or now_utc().astimezone(tz).date()
    rows = db.scalars(select(MeditationSession).where(MeditationSession.user_id == user_id)
                      .order_by(MeditationSession.started_at)).all()
    minutes: dict[date, float] = {}
    for s in rows:
        minutes[s.local_date] = minutes.get(s.local_date, 0) + s.seconds / 60
    sat = {s.local_date for s in rows if s.seconds >= MIN_SIT_S}
    cur, best = _streaks(sat, today)
    week_start = today - timedelta(days=today.weekday())
    recent = [s for s in rows if s.local_date >= today - timedelta(days=29)]

    both = lambda a, b: [(getattr(s, a), getattr(s, b)) for s in recent if getattr(s, a) is not None and getattr(s, b) is not None]  # noqa: E731
    mood, stress, hr, hrv = both("mood_before", "mood_after"), both("stress_before", "stress_after"), both("hr_before", "hr_after"), \
        both("hrv_before", "hrv_after")
    counting = [s for s in recent if s.practice == "counting" and s.seconds >= MIN_SIT_S]
    eyes = [s for s in recent if s.eyes_closed_pct is not None]
    return {
        "today_minutes": round(minutes.get(today, 0), 1),
        "week_minutes": round(sum(m for d, m in minutes.items() if week_start <= d <= today), 1),
        "streak": cur, "best_streak": best, "sessions": len(rows), "total_minutes": round(sum(minutes.values())),
        "days": [{"day": d, "minutes": round(minutes.get(d, 0), 1)} for d in (today - timedelta(days=i) for i in range(6, -1, -1))],
        # Your own average change, last 30 days (after minus before). Lower stress and heart rate are the hoped-for direction.
        "mood": {"n": len(mood), "change": _avg([b - a for a, b in mood])} if mood else None,
        "stress": {"n": len(stress), "change": _avg([b - a for a, b in stress])} if stress else None,
        "heart": {"n": len(hr), "change": _avg([b - a for a, b in hr])} if hr else None,
        "hrv": {"n": len(hrv), "change": _avg([b - a for a, b in hrv])} if hrv else None,
        # Breath counting: self-caught resets per 10 minutes, oldest to newest (feedback for practice, not a score).
        "counting": {"n": len(counting), "resets_per_10": _avg([(s.resets or 0) * 600 / s.seconds for s in counting]),
                     "rounds": sum(s.breaths or 0 for s in counting),
                     "trend": [round((s.resets or 0) * 600 / s.seconds, 1) for s in counting[-10:]]} if counting else None,
        "eyes": {"n": len(eyes), "closed_pct": _avg([float(s.eyes_closed_pct) for s in eyes]),
                 "nods": _avg([float(s.nods or 0) for s in eyes])} if eyes else None,
        "program": _program(program_settings(db, user_id), minutes, today),
    }


def meditated_days(db: Session, user_id, start: date, end: date) -> set[date]:
    """Days you sat for at least a minute (used by the Life compass "Reflection" signal)."""
    return set(db.scalars(select(MeditationSession.local_date).where(
        MeditationSession.user_id == user_id, MeditationSession.local_date >= start, MeditationSession.local_date <= end,
        MeditationSession.seconds >= MIN_SIT_S)).all())


# ------------------------------------------------------------------ body checks

def check_out(c: BodyCheck) -> dict:
    return {"id": c.id, "kind": c.kind, "value": float(c.value), "unit": c.unit, "details": c.details or {},
            "measured_at": as_utc(c.measured_at), "local_date": c.local_date}


def create_check(db: Session, user_id, data: BodyCheckIn) -> dict:
    lo, hi = LIMITS[data.kind]
    if not lo <= data.value <= hi:
        raise HTTPException(422, f"A {data.kind} reading should be between {lo} and {hi}")
    at = as_utc(data.measured_at)
    if at > now_utc() + timedelta(minutes=5):
        raise HTTPException(422, "The check can't be in the future")
    same = db.scalar(select(BodyCheck).where(BodyCheck.user_id == user_id, BodyCheck.kind == data.kind, BodyCheck.measured_at == at))
    if same is not None:
        return check_out(same)
    row = BodyCheck(user_id=user_id, kind=data.kind, value=data.value.quantize(Decimal("0.01")), unit=UNITS[data.kind],
                    details=data.details or None, measured_at=at, local_date=at.astimezone(_tz(db, user_id)).date())
    db.add(row); db.flush()
    return check_out(row)


def delete_check(db: Session, user_id, check_id: uuid.UUID) -> None:
    db.delete(owned(db, BodyCheck, user_id, check_id)); db.flush()


def list_checks(db: Session, user_id, kind: str | None = None, limit: int = 30) -> list[dict]:
    q = select(BodyCheck).where(BodyCheck.user_id == user_id)
    if kind:
        q = q.where(BodyCheck.kind == kind)
    return [check_out(c) for c in db.scalars(q.order_by(BodyCheck.measured_at.desc()).limit(limit)).all()]


def checks_summary(db: Session, user_id) -> dict:
    """Latest reading per check and the 30-day average, with up to 14 recent values for a small chart."""
    since = now_utc() - timedelta(days=30)
    out: dict[str, dict | None] = {}
    for kind in UNITS:
        rows = db.scalars(select(BodyCheck).where(BodyCheck.user_id == user_id, BodyCheck.kind == kind)
                          .order_by(BodyCheck.measured_at.desc()).limit(60)).all()
        month = [float(r.value) for r in rows if as_utc(r.measured_at) >= since]
        out[kind] = {"latest": check_out(rows[0]), "avg30": _avg(month), "n30": len(month),
                     "series": [{"at": as_utc(r.measured_at), "value": float(r.value)} for r in reversed(rows[:14])]} if rows else None
    return out


"""Wind-down: the 30 minutes before bed, planned. Plain code.

- Bedtime: 7 h 45 min before tomorrow's alarm when the phone sends it, else the sleep time in your profile.
- Tonight: today's sleep-music pick and a Sinhala sleep affirmation (the same rotation as Today's sounds, no network).
- Tomorrow's first task: you pick it here; the alarm's morning screen shows it first.
- The phone turns Shield's "Wind-down" schedule on or off itself (pause or block distracting apps until wake-up).
"""
from __future__ import annotations

import copy
import uuid
from datetime import date, datetime, time, timedelta

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.clock import zone
from app.models.entities import Task, UserProfile
from app.services import music, nudges, wake

LEAD_MIN = 30
STEPS = ["Lights low and screens dimmer", "Phone on charge away from the bed", "Tomorrow's first task picked (below)",
         "Warm shower or wash your face", "Sleep music on low, screen off", "Same bedtime as last night"]


def _hhmm(t: time) -> str:
    return t.strftime("%H:%M")


def _mins(hhmm: str) -> int:
    h, m = (int(x) for x in hhmm.split(":")[:2])
    return (h % 24) * 60 + m % 60


def _fmt(mins: int) -> str:
    mins %= 1440
    return f"{mins // 60:02d}:{mins % 60:02d}"


def _state(p: UserProfile | None) -> dict:
    return copy.deepcopy(((p.app_prefs if p else None) or {}).get("winddown") or {})


def _profile(db: Session, user_id) -> UserProfile:
    p = db.scalar(select(UserProfile).where(UserProfile.user_id == user_id))
    if p is None:
        raise HTTPException(404, "Profile not found")
    return p


def tomorrow_of(now_local: datetime) -> date:
    """After 04:00 'tomorrow' is the next day; in the small hours it's the day that's starting."""
    return now_local.date() + timedelta(days=0 if now_local.hour < 4 else 1)


def first_choice(p: UserProfile | None, day: date) -> str | None:
    s = _state(p).get("first") or {}
    return s.get("task_id") if s.get("date") == day.isoformat() else None


def view(db: Session, user_id, now_local: datetime, alarm_wake: str | None = None) -> dict:
    p = db.scalar(select(UserProfile).where(UserProfile.user_id == user_id))
    tz = zone(p.timezone if p and p.timezone else "Asia/Colombo")
    wake_at = alarm_wake or _hhmm(p.wake_time if p and p.wake_time else time(6, 30))
    bed = (wake.bedtime(alarm_wake) if alarm_wake else None) or _hhmm(p.sleep_time if p and p.sleep_time else time(23, 0))
    start = _fmt(_mins(bed) - LEAD_MIN)
    now_m = now_local.hour * 60 + now_local.minute
    to_start = (_mins(start) - now_m) % 1440
    in_window = (now_m - _mins(start)) % 1440 < (_mins(wake_at) - _mins(start)) % 1440
    day = tomorrow_of(now_local)
    try:
        tasks = nudges.today_tasks(db, user_id, day, tz)["open"]
    except Exception:  # noqa: BLE001 - the task list is a nice-to-have here
        db.rollback()
        tasks = []
    first = _first_task(db, user_id, first_choice(p, day))
    hidden = set(music._prefs(p).get("hidden") or [])
    tonight_day = now_local.date() if now_local.hour >= 4 else now_local.date() - timedelta(days=1)
    si, en = music.AFFIRMATIONS[tonight_day.toordinal() % len(music.AFFIRMATIONS)]
    sleep = _pick([b for b in music.BEST["sleep"] if b[0] not in hidden], "sleep", tonight_day, 0)
    affirm = _pick([b for b in music.BEST["si_affirm"] if b[4] == "sleep" and b[0] not in hidden], "si_affirm", tonight_day, 15)
    return {"bedtime": bed, "start": start, "wake": wake_at, "lead_minutes": LEAD_MIN,
            "bed_from": "your next alarm (7 h 45 min before it)" if alarm_wake else "your profile's sleep time",
            "minutes_to_start": to_start, "in_window": in_window, "evening": now_local.hour >= 17 or now_local.hour < 4,
            "tomorrow": day.isoformat(), "first": first, "tasks": [{k: t[k] for k in ("id", "title", "due", "priority")} for t in tasks[:6]],
            "tonight": {"music": sleep, "affirmation": affirm, "text": {"si": si, "en": en}},
            "steps": STEPS}


def _pick(pool: list, cat: str, day: date, salt: int) -> dict | None:
    r = (music._rotate(pool, day, salt) or [None])[0]
    return music._item(r[0], r[1], r[2], cat, r[3], r[4]) if r else None


def _first_task(db: Session, user_id, task_id: str | None) -> dict | None:
    if not task_id:
        return None
    t = db.scalar(select(Task).where(Task.id == uuid.UUID(task_id), Task.user_id == user_id, Task.status.in_(nudges.OPEN)))
    return {"id": t.id, "title": t.title, "priority": t.priority} if t else None


def morning_line(db: Session, user_id, day: date) -> str | None:
    """'🎯 First: …' for the alarm's morning screen, when you picked tomorrow's first task during wind-down."""
    p = db.scalar(select(UserProfile).where(UserProfile.user_id == user_id))
    t = _first_task(db, user_id, first_choice(p, day))
    return f"🎯 First: {t['title'][:60]}" if t else None


def set_first(db: Session, user_id, task_id, day: date) -> dict:
    """Tomorrow's first task (yours, still open), or None to clear it. The alarm's morning screen shows it."""
    p = _profile(db, user_id)
    s = _state(p)
    if task_id is None:
        s.pop("first", None)
    else:
        t = db.scalar(select(Task).where(Task.id == task_id, Task.user_id == user_id))
        if t is None:
            raise HTTPException(404, "Task not found")
        if t.status not in nudges.OPEN:
            raise HTTPException(409, "That task is already finished")
        s["first"] = {"date": day.isoformat(), "task_id": str(t.id), "title": t.title[:80]}
    prefs = dict(p.app_prefs or {})
    prefs["winddown"] = s
    p.app_prefs = prefs
    db.flush()
    return {"first": s.get("first")}

"""Weekly experiment coach: one small change for 7 days, ticked daily, then reviewed with before/during numbers.

Ideas come from your own patterns (life_coach.patterns) and a small fixed library, so it works with no AI key.
The review compares the experiment week with the week before (mood, sleep, distracting phone minutes): a nudge to
look, not proof. "Keep" can turn the experiment into a habit, only when you tap it.
Stored in profile prefs (one active experiment + the last 12 results), so there is nothing to migrate.
"""
from __future__ import annotations

import copy
from datetime import date, timedelta
from statistics import mean

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.entities import Habit, UserProfile

DAYS = 7
LIBRARY = [  # icon, experiment, what it should move
    ("😴", "In bed by 22:30 on 5 nights", "sleep"),
    ("📵", "Phone charges outside the bedroom for 5 nights", "screen"),
    ("🚶", "A 10-minute walk after lunch on 5 days", "mood"),
    ("🙏", "Write 3 good things before sleep on 5 nights", "mood"),
    ("🎯", "One 50-minute focus block before noon on 5 days", "focus"),
    ("⚡", "3 exercise snacks (1-2 min stairs or squats) on 5 days", "mood"),
]
NOTE = "One small change for a week, then look at the numbers. A before/after on your own week is a hint, not proof."


def _profile(db: Session, user_id) -> UserProfile:
    p = db.scalar(select(UserProfile).where(UserProfile.user_id == user_id))
    if p is None:
        raise HTTPException(404, "Profile not found")
    return p


def _state(p: UserProfile) -> dict:
    """A deep copy: editing nested parts in place would also change SQLAlchemy's saved copy, and nothing would be written."""
    return copy.deepcopy((p.app_prefs or {}).get("experiment") or {"active": None, "history": []})


def _save(p: UserProfile, state: dict) -> None:
    prefs = dict(p.app_prefs or {})
    prefs["experiment"] = state
    p.app_prefs = prefs


def _avg(values) -> float | None:
    values = [v for v in values if v is not None]
    return round(mean(values), 1) if values else None


def numbers(db: Session, user_id, start: date, end: date) -> list[dict]:
    """Mood, sleep and distracting phone minutes: the experiment days vs the 7 days before."""
    from app.services import mood_patterns as mp
    tz = mp._tz(db, user_id)
    b0, b1 = start - timedelta(days=DAYS), start - timedelta(days=1)
    moods, sleep, screen = mp.daily_moods(db, user_id, b0, end), mp._sleep_hours(db, user_id, tz, b0, end), mp._screen(db, user_id, b0, end)
    out = []
    for key, label, unit, src, better in (("mood", "Mood", "/5", moods, "up"), ("sleep", "Sleep", " h", sleep, "up"),
                                          ("screen", "Distracting apps", " min/day", screen, "down")):
        before = _avg(v for d, v in src.items() if b0 <= d <= b1)
        during = _avg(v for d, v in src.items() if start <= d <= end)
        if before is None or during is None:
            continue
        moved = "same" if abs(during - before) < (0.2 if key == "mood" else 0.3 if key == "sleep" else 10) else \
            ("better" if (during > before) == (better == "up") else "worse")
        out.append({"key": key, "label": label, "unit": unit, "before": before, "during": during, "moved": moved})
    return out


def suggestions(db: Session, user_id, today: date) -> list[dict]:
    from app.services import life_coach
    out, seen = [], set()
    try:
        for x in life_coach.patterns(db, user_id, today):
            out.append({"icon": x["icon"], "title": x["experiment"][:120], "why": x["text"][:200], "source": "your patterns"})
            seen.add(x["experiment"])
    except Exception:  # noqa: BLE001 - suggestions must not break the page
        pass
    for icon, title, _k in LIBRARY:
        if title not in seen:
            out.append({"icon": icon, "title": title, "why": None, "source": "library"})
    return out[:6]


def view(db: Session, user_id, today: date) -> dict:
    p = _profile(db, user_id)
    st = _state(p)
    a = st.get("active")
    active = None
    if a:
        start, end = date.fromisoformat(a["start"]), date.fromisoformat(a["start"]) + timedelta(days=DAYS - 1)
        checks: dict = a.get("checks") or {}
        done = sum(1 for v in checks.values() if v)
        over = today > end
        active = {**a, "end": end, "day": min(DAYS, (today - start).days + 1), "done_days": done, "over": over,
                  "checked_today": checks.get(today.isoformat()), "week": [{"date": start + timedelta(days=i),
                  "done": checks.get((start + timedelta(days=i)).isoformat())} for i in range(DAYS)],
                  "numbers": numbers(db, user_id, start, min(end, today)) if (today - start).days >= 2 else []}
    return {"active": active, "suggestions": [] if active else suggestions(db, user_id, today), "history": st.get("history", [])[:12], "note": NOTE}


def start(db: Session, user_id, today: date, title: str, why: str | None, target_days: int) -> dict:
    p = _profile(db, user_id)
    st = _state(p)
    if st.get("active"):
        raise HTTPException(409, "Finish or stop the current experiment first")
    st["active"] = {"title": title.strip()[:120], "why": (why or "").strip()[:200] or None, "target_days": int(target_days),
                    "start": today.isoformat(), "checks": {}}
    _save(p, st)
    db.flush()
    return view(db, user_id, today)


def check(db: Session, user_id, today: date, day: date | None, done: bool) -> dict:
    p = _profile(db, user_id)
    st = _state(p)
    a = st.get("active")
    if not a:
        raise HTTPException(404, "No experiment running")
    day = day or today
    first = date.fromisoformat(a["start"])
    if not (first <= day <= min(today, first + timedelta(days=DAYS - 1))):
        raise HTTPException(422, "That day isn't part of this experiment")
    a["checks"] = {**(a.get("checks") or {}), day.isoformat(): bool(done)}
    _save(p, st)
    db.flush()
    return view(db, user_id, today)


def finish(db: Session, user_id, today: date, verdict: str, note: str | None, make_habit: bool) -> dict:
    p = _profile(db, user_id)
    st = _state(p)
    a = st.get("active")
    if not a:
        raise HTTPException(404, "No experiment running")
    first = date.fromisoformat(a["start"])
    result = {"title": a["title"], "start": a["start"], "end": (first + timedelta(days=DAYS - 1)).isoformat(), "target_days": a["target_days"],
              "done_days": sum(1 for v in (a.get("checks") or {}).values() if v), "verdict": verdict, "note": (note or "").strip()[:300] or None,
              "numbers": numbers(db, user_id, first, min(today, first + timedelta(days=DAYS - 1)))}
    st["active"] = None
    st["history"] = [result, *st.get("history", [])][:12]
    _save(p, st)
    habit_id = None
    if verdict == "keep" and make_habit:
        h = Habit(user_id=user_id, name=a["title"][:200], kind="build", icon="🧪", target_per_week=min(7, max(1, int(a["target_days"]))))
        db.add(h); db.flush()
        habit_id = h.id
    db.flush()
    return {**view(db, user_id, today), "finished": result, "habit_id": habit_id}

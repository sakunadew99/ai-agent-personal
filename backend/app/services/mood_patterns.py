"""Mood patterns (Daylio-style, plain statistics, no AI).

Mood per day comes from the journal (1-5) and the daily check-in (1-5); when both exist, their average.
Each factor splits your mood days into two groups (slept 7 h or more vs less, ...) and compares the average mood.
A factor is shown only with at least MIN_DAYS days in each group and a gap of MIN_GAP points or more.
These are patterns in your own records, not proof of cause (self-monitoring: Harkin et al. 2016).
"""
from __future__ import annotations

from collections import defaultdict
from collections.abc import Callable
from datetime import date, datetime, time, timedelta
from statistics import mean

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.clock import as_utc
from app.models.entities import DailyCheckin, DeviceUsage, FocusSession, HealthRecord, JournalEntry, SleepRecord

WINDOW = 60          # days of history
MIN_DAYS = 3         # days needed in each group
MIN_GAP = 0.3        # mood points (1-5 scale)
NEED_DAYS = 7        # mood days before any pattern is shown
DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
NOTE = ("Patterns in your own records, not proof of cause, and not medical advice. If low mood lasts two weeks or more, "
        "talk to a doctor or call the 1926 mental health helpline (Sri Lanka, free, 24 hours).")


def _tz(db: Session, user_id):
    from app.services.life_coach import _tz as tz
    return tz(db, user_id)


def _today(db: Session, user_id) -> date:
    from app.services.wellbeing import _today as today
    return today(db, user_id)


def daily_moods(db: Session, user_id, since: date, until: date) -> dict[date, float]:
    found: dict[date, list[int]] = defaultdict(list)
    for d, m in db.execute(select(JournalEntry.local_date, JournalEntry.mood).where(
            JournalEntry.user_id == user_id, JournalEntry.local_date >= since, JournalEntry.local_date <= until, JournalEntry.mood.is_not(None))).all():
        found[d].append(int(m))
    for d, m in db.execute(select(DailyCheckin.local_date, DailyCheckin.mood).where(
            DailyCheckin.user_id == user_id, DailyCheckin.local_date >= since, DailyCheckin.local_date <= until)).all():
        found[d].append(int(m))
    return {d: round(mean(v), 2) for d, v in found.items() if v}


def _bounds(tz, since: date, until: date) -> tuple[datetime, datetime]:
    return datetime.combine(since, time.min, tz), datetime.combine(until + timedelta(days=1), time.min, tz)


def _sleep_hours(db: Session, user_id, tz, since: date, until: date) -> dict[date, float]:
    """Longest sleep that ended on each morning (the night before that day's mood)."""
    lo, hi = _bounds(tz, since, until)
    out: dict[date, float] = {}
    for end, mins in db.execute(select(SleepRecord.end_at, SleepRecord.duration_minutes).where(
            SleepRecord.user_id == user_id, SleepRecord.end_at >= lo, SleepRecord.end_at < hi)).all():
        d = as_utc(end).astimezone(tz).date()
        out[d] = max(out.get(d, 0.0), (mins or 0) / 60)
    return out


def _steps(db: Session, user_id, tz, since: date, until: date) -> dict[date, float]:
    lo, hi = _bounds(tz, since, until)
    out: dict[date, float] = {}
    for at, value in db.execute(select(HealthRecord.recorded_at, HealthRecord.value).where(
            HealthRecord.user_id == user_id, HealthRecord.metric == "steps", HealthRecord.recorded_at >= lo, HealthRecord.recorded_at < hi)).all():
        d = as_utc(at).astimezone(tz).date()
        out[d] = max(out.get(d, 0.0), float(value or 0))
    return out


def _screen(db: Session, user_id, since: date, until: date) -> dict[date, int]:
    return {d: int(m or 0) for d, m in db.execute(select(DeviceUsage.local_date, DeviceUsage.distracting_minutes).where(
        DeviceUsage.user_id == user_id, DeviceUsage.local_date >= since, DeviceUsage.local_date <= until)).all()}


def _focus(db: Session, user_id, tz, since: date, until: date) -> dict[date, int]:
    lo, hi = _bounds(tz, since, until)
    out: dict[date, int] = defaultdict(int)
    for start, end in db.execute(select(FocusSession.started_at, FocusSession.ended_at).where(
            FocusSession.user_id == user_id, FocusSession.started_at >= lo, FocusSession.started_at < hi, FocusSession.ended_at.is_not(None))).all():
        out[as_utc(start).astimezone(tz).date()] += max(0, round((as_utc(end) - as_utc(start)).total_seconds() / 60))
    return dict(out)


def _gratitude_days(db: Session, user_id, since: date, until: date) -> set[date]:
    rows = db.execute(select(JournalEntry.local_date, JournalEntry.gratitude).where(
        JournalEntry.user_id == user_id, JournalEntry.local_date >= since, JournalEntry.local_date <= until)).all()
    return {d for d, g in rows if g}


def compare(moods: dict[date, float], test: Callable[[date], bool | None]) -> dict | None:
    """Average mood on days where test() is True vs False (None = no data that day, left out)."""
    yes = [m for d, m in moods.items() if test(d) is True]
    no = [m for d, m in moods.items() if test(d) is False]
    if len(yes) < MIN_DAYS or len(no) < MIN_DAYS:
        return None
    a, b = mean(yes), mean(no)
    return {"with": round(a, 1), "without": round(b, 1), "gap": round(a - b, 2), "days_with": len(yes), "days_without": len(no)}


def patterns(db: Session, user_id, today: date | None = None) -> dict:
    from app.services.life_coach import _workout_days
    today = today or _today(db, user_id)
    tz = _tz(db, user_id)
    since = today - timedelta(days=WINDOW - 1)
    moods = daily_moods(db, user_id, since, today)
    trend = [{"date": since + timedelta(days=i), "mood": moods.get(since + timedelta(days=i))} for i in range(WINDOW - 30, WINDOW)]
    out = {"days": len(moods), "window_days": WINDOW, "average": round(mean(moods.values()), 1) if moods else None,
           "trend": trend, "by_weekday": [], "best_weekday": None, "low_weekday": None, "factors": [], "lifts": [], "lowers": [],
           "need": None, "support": None, "note": NOTE}
    if len(moods) < NEED_DAYS:
        out["need"] = (f"{len(moods)}/{NEED_DAYS} days of mood so far. Rate your mood in the journal or the morning check-in "
                       "and patterns appear after a week.")
        return out
    week: dict[int, list[float]] = defaultdict(list)
    for d, m in moods.items():
        week[d.weekday()].append(m)
    out["by_weekday"] = [{"day": DAY_NAMES[i], "average": round(mean(week[i]), 1) if week[i] else None, "days": len(week[i])} for i in range(7)]
    rated = [w for w in out["by_weekday"] if w["days"] >= 2]
    if len(rated) >= 3:
        best, low = max(rated, key=lambda w: w["average"]), min(rated, key=lambda w: w["average"])
        if best["average"] - low["average"] >= MIN_GAP:
            out["best_weekday"], out["low_weekday"] = best["day"], low["day"]

    sleep, steps = _sleep_hours(db, user_id, tz, since, today), _steps(db, user_id, tz, since, today)
    screen, focus = _screen(db, user_id, since, today), _focus(db, user_id, tz, since, today)
    gym, grateful = _workout_days(db, user_id, since, tz), _gratitude_days(db, user_id, since, today)
    factors = [  # key, icon, "on days you ...", "other days", test
        ("sleep", "😴", "slept 7 h or more", "slept less", lambda d: (sleep[d] >= 7) if d in sleep else None),
        ("steps", "🚶", "walked 7,000+ steps", "walked less", lambda d: (steps[d] >= 7000) if d in steps else None),
        ("screen", "📱", "kept distracting apps under 2 h", "spent 2 h+ on them", lambda d: (screen[d] < 120) if d in screen else None),
        ("focus", "🎯", "focused 50+ minutes", "focused less", lambda d: focus.get(d, 0) >= 50),
        ("workout", "💪", "worked out", "didn't", lambda d: d in gym),
        ("gratitude", "🙏", "wrote gratitude", "didn't", lambda d: d in grateful),
    ]
    for key, icon, yes, no, test in factors:
        c = compare(moods, test)
        if c and abs(c["gap"]) >= MIN_GAP:
            out["factors"].append({"key": key, "icon": icon, "label_with": yes, "label_without": no, **c})
    out["factors"].sort(key=lambda f: -abs(f["gap"]))
    for f in out["factors"]:
        line = (f"{f['icon']} Mood {abs(f['gap']):.1f} {'higher' if f['gap'] > 0 else 'lower'} on days you {f['label_with']} "
                f"({f['with']} vs {f['without']}, {f['days_with']} vs {f['days_without']} days).")
        (out["lifts"] if f["gap"] > 0 else out["lowers"]).append(line)
    recent = [m for d, m in moods.items() if d >= today - timedelta(days=13)]
    if len(recent) >= 7 and mean(recent) <= 2.0:
        out["support"] = ("Your mood has been low for two weeks. That is worth talking about: a friend, a doctor, "
                          "or the free 1926 helpline (24 hours).")
    return out

"""Bullet journal (Ryder Carroll's method) on top of your own data. Plain code, no AI, private.

- Daily log, rapid logging: • task, ○ event, – note; signifiers * priority and ! idea; × done, > moved to a day,
  < scheduled to a month, struck out = no longer worth doing. Tasks are your normal tasks (they show in Plan, Today and
  the widget too); events, notes and month-level items live in bujo_entries.
- Monthly log: every day of the month (events, notes, tasks done, mood), the month's own tasks, a habit grid and moods.
- Future log: the coming months' dated tasks and undated items.
- Migration: every open task from before today gets a decision (done, today, a later month, or drop it).
"""
from __future__ import annotations

import calendar
import re
import uuid
from datetime import date, datetime, time, timedelta

from fastapi import HTTPException
from sqlalchemy import and_, or_, select
from sqlalchemy.orm import Session

from app.core.clock import as_utc, now_utc, zone
from app.core.deps import owned
from app.models.entities import BujoEntry, Habit, HabitLog, JournalEntry, Task, UserProfile
from app.schemas.dto import TaskIn, TaskUpdate

SYMBOL = {"task": "•", "event": "○", "note": "–"}
OPEN = ("inbox", "todo", "in_progress")
PREFIX = re.compile(r"^\s*(?:(?P<task>[.•·])|(?P<event>[o○◦])(?=\s)|(?P<note>[-–—])|(?P<prio>\*)|(?P<idea>!))\s*")
TIME = re.compile(r"^(?P<h>\d{1,2})(?:[:.](?P<m>\d{2})\s*(?P<ap>am|pm)?|\s*(?P<ap2>am|pm))(?=\s|$)\s*", re.I)
FUTURE_MONTHS = 6


def _tz(db: Session, user_id):
    p = db.scalar(select(UserProfile).where(UserProfile.user_id == user_id))
    return zone(p.timezone if p and p.timezone else "Asia/Colombo")


def first_of(d: date) -> date:
    return d.replace(day=1)


def add_months(m: date, n: int) -> date:
    y, mo = divmod(m.year * 12 + (m.month - 1) + n, 12)
    return date(y, mo + 1, 1)


def month_key(m: date) -> str:
    return f"{m.year:04d}-{m.month:02d}"


def parse_month(s: str) -> date:
    y, m = s.split("-")[:2]
    return date(int(y), int(m), 1)


def parse(text: str) -> dict:
    """Rapid-log line -> kind (None = not said), signifier, event time and the clean text."""
    s = text.strip()
    kind, sig = None, "none"
    for _ in range(4):
        m = PREFIX.match(s)
        if not m or m.end() == 0:
            break
        if m["task"] and not kind:
            kind = "task"
        elif m["event"] and not kind:
            kind = "event"
        elif m["note"] and not kind:
            kind = "note"
        elif m["prio"]:
            sig = "priority"
        elif m["idea"]:
            sig = "idea"
        else:
            break
        s = s[m.end():]
    at = None
    if kind == "event":
        t = TIME.match(s)
        if t:
            h, mi, ap = int(t["h"]), int(t["m"] or 0), (t["ap"] or t["ap2"] or "").lower()
            if ap == "pm" and h < 12:
                h += 12
            if ap == "am" and h == 12:
                h = 0
            if h < 24 and mi < 60:
                at, s = time(h, mi), s[t.end():]
    if kind is None and sig == "idea":
        kind = "note"                     # "! learn Rust" is an idea, not a to-do
    return {"kind": kind, "signifier": sig, "at": at, "text": s.strip()[:300]}


# ------------------------------------------------------------------ bullets out
def _task_bullet(t: Task, tz, today: date) -> dict:
    due = as_utc(t.due_at).astimezone(tz) if t.due_at else None
    status = "done" if t.status == "done" else "cancelled" if t.status == "cancelled" else "open"
    return {"ref": f"task:{t.id}", "id": str(t.id), "kind": "task", "symbol": "×" if status == "done" else "•", "text": t.title,
            "status": status, "signifier": "priority" if t.priority == "high" else "none",
            "time": due.strftime("%H:%M") if due else None, "day": due.date().isoformat() if due else None,
            "late": bool(status == "open" and due and due.date() < today), "source": "task"}


def _entry_bullet(e: BujoEntry, today: date) -> dict:
    sym = "×" if e.kind == "task" and e.status == "done" else SYMBOL[e.kind]
    return {"ref": f"entry:{e.id}", "id": str(e.id), "kind": e.kind, "symbol": sym, "text": e.text, "status": e.status,
            "signifier": e.signifier, "time": e.at.strftime("%H:%M") if e.at else None, "day": e.day.isoformat() if e.day else None,
            "month": month_key(e.month), "late": bool(e.kind == "task" and e.status == "open" and e.month < first_of(today)), "source": "entry"}


def _bounds(d: date, tz, days: int = 1):
    start = as_utc(datetime.combine(d, time.min, tzinfo=tz))
    return start, start + timedelta(days=days)


# ------------------------------------------------------------------ views
def day_view(db: Session, user_id, day: date | None = None) -> dict:
    tz = _tz(db, user_id)
    today = now_utc().astimezone(tz).date()
    day = day or today
    start, end = _bounds(day, tz)
    tasks = db.scalars(select(Task).where(Task.user_id == user_id, or_(and_(Task.due_at >= start, Task.due_at < end),
                                                                       and_(Task.due_at.is_(None), Task.created_at >= start, Task.created_at < end)))
                       .order_by(Task.created_at)).all()
    entries = db.scalars(select(BujoEntry).where(BujoEntry.user_id == user_id, BujoEntry.month == first_of(day), BujoEntry.day == day)
                         .order_by(BujoEntry.created_at)).all()
    rows = [(as_utc(t.created_at), _task_bullet(t, tz, today)) for t in tasks] + [(as_utc(e.created_at), _entry_bullet(e, today)) for e in entries]
    bullets = [b for _, b in sorted(rows, key=lambda r: r[0])]
    out = {"date": day.isoformat(), "today": today.isoformat(), "is_today": day == today, "weekday": day.strftime("%A"),
           "label": f"{day.day} {day.strftime('%B %Y')}", "bullets": bullets,
           "counts": {"open": sum(1 for b in bullets if b["kind"] == "task" and b["status"] == "open"),
                      "done": sum(1 for b in bullets if b["status"] == "done" and b["kind"] == "task")},
           "prev": (day - timedelta(days=1)).isoformat(), "next": (day + timedelta(days=1)).isoformat(), "month": month_key(day)}
    if day == today:
        t0, _ = _bounds(today, tz)
        out["to_migrate"] = len(db.scalars(select(Task.id).where(Task.user_id == user_id, Task.status.in_(OPEN), Task.due_at < t0)).all()) + \
            len(db.scalars(select(BujoEntry.id).where(BujoEntry.user_id == user_id, BujoEntry.kind == "task", BujoEntry.status == "open",
                                                      BujoEntry.month < first_of(today), BujoEntry.day.is_(None))).all())
    return out


def month_view(db: Session, user_id, month: date | None = None) -> dict:
    tz = _tz(db, user_id)
    today = now_utc().astimezone(tz).date()
    m = first_of(month or today)
    n = calendar.monthrange(m.year, m.month)[1]
    start, end = _bounds(m, tz, n)
    tasks = db.scalars(select(Task).where(Task.user_id == user_id, Task.due_at >= start, Task.due_at < end)).all()
    entries = db.scalars(select(BujoEntry).where(BujoEntry.user_id == user_id, BujoEntry.month == m).order_by(BujoEntry.at, BujoEntry.created_at)).all()
    moods = {j.local_date: j.mood for j in db.scalars(select(JournalEntry).where(JournalEntry.user_id == user_id, JournalEntry.local_date >= m,
                                                                                 JournalEntry.local_date <= m.replace(day=n))).all() if j.mood}
    days = []
    for i in range(n):
        d = m + timedelta(days=i)
        dt = [t for t in tasks if as_utc(t.due_at).astimezone(tz).date() == d]
        de = [e for e in entries if e.day == d]
        days.append({"date": d.isoformat(), "d": d.day, "wd": d.strftime("%a")[:2], "is_today": d == today,
                     "events": [{"text": e.text, "time": e.at.strftime("%H:%M") if e.at else None} for e in de if e.kind == "event"][:3],
                     "notes": sum(1 for e in de if e.kind == "note"), "done": sum(1 for t in dt if t.status == "done"),
                     "open": sum(1 for t in dt if t.status in OPEN), "mood": moods.get(d)})
    habits = db.scalars(select(Habit).where(Habit.user_id == user_id, Habit.active.is_(True)).order_by(Habit.created_at).limit(12)).all()
    logs = db.scalars(select(HabitLog).where(HabitLog.user_id == user_id, HabitLog.logged_on >= m, HabitLog.logged_on <= m.replace(day=n))).all()
    done = {(lg.habit_id, lg.logged_on): lg.completed for lg in logs}
    grid = [{"id": str(h.id), "name": h.name, "icon": h.icon, "kind": h.kind,
             "cells": [None if m + timedelta(days=i) > today else (1 if done.get((h.id, m + timedelta(days=i))) else 0) for i in range(n)]} for h in habits]
    return {"month": month_key(m), "label": m.strftime("%B %Y"), "days": days,
            "tasks": [_entry_bullet(e, today) for e in entries if e.day is None],
            "habits": grid, "mood_days": len(moods), "is_current": m == first_of(today),
            "prev": month_key(add_months(m, -1)), "next": month_key(add_months(m, 1))}


def future_view(db: Session, user_id, start: date | None = None, months: int = FUTURE_MONTHS) -> dict:
    tz = _tz(db, user_id)
    today = now_utc().astimezone(tz).date()
    first = first_of(start) if start else add_months(first_of(today), 1)
    last = add_months(first, months)
    s, _ = _bounds(first, tz)
    e, _ = _bounds(last, tz)
    tasks = db.scalars(select(Task).where(Task.user_id == user_id, Task.status.in_(OPEN), Task.due_at >= s, Task.due_at < e).order_by(Task.due_at)).all()
    entries = db.scalars(select(BujoEntry).where(BujoEntry.user_id == user_id, BujoEntry.month >= first, BujoEntry.month < last,
                                                 BujoEntry.status != "cancelled").order_by(BujoEntry.day.nullsfirst(), BujoEntry.created_at)).all()
    out = []
    for i in range(months):
        mm = add_months(first, i)
        items = [_entry_bullet(x, today) for x in entries if x.month == mm]
        items += [_task_bullet(t, tz, today) for t in tasks if first_of(as_utc(t.due_at).astimezone(tz).date()) == mm]
        out.append({"month": month_key(mm), "label": mm.strftime("%B %Y"), "items": items})
    return {"months": out, "from": month_key(first)}


def migrate_view(db: Session, user_id) -> dict:
    """Everything still open from before today, oldest first, plus this month's future-log items waiting for a day."""
    tz = _tz(db, user_id)
    today = now_utc().astimezone(tz).date()
    t0, _ = _bounds(today, tz)
    late = db.scalars(select(Task).where(Task.user_id == user_id, Task.status.in_(OPEN), Task.due_at < t0).order_by(Task.due_at).limit(60)).all()
    month_items = db.scalars(select(BujoEntry).where(BujoEntry.user_id == user_id, BujoEntry.kind == "task", BujoEntry.status == "open",
                                                     BujoEntry.day.is_(None), BujoEntry.month <= first_of(today))
                             .order_by(BujoEntry.month, BujoEntry.created_at).limit(60)).all()
    return {"late": [_task_bullet(t, tz, today) for t in late], "month_items": [_entry_bullet(e, today) for e in month_items],
            "today": today.isoformat(), "tomorrow": (today + timedelta(days=1)).isoformat(), "next_month": month_key(add_months(first_of(today), 1)),
            "why": "Moving a task by hand makes you ask: is this still worth doing? If not, strike it out."}


# ------------------------------------------------------------------ writes
def _due(day: date, at: time | None, today: date, tz) -> datetime:
    if at is None:
        if day == today:
            now = now_utc().astimezone(tz)
            at = time(min(22, max(9, now.hour + 2)), 0)
        else:
            at = time(9, 0)
    return as_utc(datetime.combine(day, at, tzinfo=tz))


def create(db: Session, user_id, text: str, day: date | None, month: str | None, kind: str | None, signifier: str | None) -> dict:
    from app.services.actions import create_task
    tz = _tz(db, user_id)
    today = now_utc().astimezone(tz).date()
    p = parse(text)
    if not p["text"]:
        raise HTTPException(422, "Write something after the bullet")
    kind = kind or p["kind"] or "task"
    sig = signifier or p["signifier"]
    m = first_of(day) if day else parse_month(month) if month else first_of(today)
    if not day and not month:
        day = today
    if kind == "task" and day:
        row = create_task(db, user_id, TaskIn(title=p["text"][:200], due_at=_due(day, p["at"], today, tz),
                                              priority="high" if sig == "priority" else "medium", duration_minutes=30))
        db.flush()
        return _task_bullet(row, tz, today)
    e = BujoEntry(user_id=user_id, month=m, day=day, at=p["at"], kind=kind, text=p["text"], signifier=sig)
    db.add(e)
    db.flush()
    return _entry_bullet(e, today)


def update(db: Session, user_id, entry_id, text: str | None, signifier: str | None) -> dict:
    e = owned(db, BujoEntry, user_id, entry_id)
    if text is not None:
        clean = text.strip()[:300]
        if not clean:
            raise HTTPException(422, "Write something")
        e.text = clean
    if signifier is not None:
        e.signifier = signifier
    e.updated_at = now_utc()
    db.flush()
    return _entry_bullet(e, now_utc().astimezone(_tz(db, user_id)).date())


def _resolve(db: Session, user_id, ref: str):
    kind, _, raw = ref.partition(":")
    try:
        rid = uuid.UUID(raw)
    except ValueError:
        raise HTTPException(404, "Not found") from None
    return (kind, owned(db, Task if kind == "task" else BujoEntry, user_id, rid))


def act(db: Session, user_id, refs: list[str], action: str, to: str | None) -> dict:
    """done / open / cancel / move for each bullet (all must be yours: one wrong id and nothing changes)."""
    from app.services.actions import complete_task, create_task, update_task
    tz = _tz(db, user_id)
    today = now_utc().astimezone(tz).date()
    items = [_resolve(db, user_id, r) for r in dict.fromkeys(refs)]
    target_day = target_month = None
    if action == "move":
        if not to:
            raise HTTPException(422, "Say where to move it: a day (YYYY-MM-DD) or a month (YYYY-MM)")
        if len(to) == 10:
            try:
                target_day = date.fromisoformat(to)
            except ValueError:
                raise HTTPException(422, "That day doesn't exist") from None
            if target_day < today:
                raise HTTPException(422, "Pick today or a later day")
        else:
            target_month = parse_month(to)
            if target_month <= first_of(today):
                raise HTTPException(422, "Pick a later month (or a day this month)")
    out = []
    for kind, row in items:
        if kind == "task":
            if action == "done":
                complete_task(db, row)
            elif action == "open":
                update_task(db, row, TaskUpdate(status="todo"))
            elif action == "cancel":
                update_task(db, row, TaskUpdate(status="cancelled"))
            else:
                if row.status not in OPEN:
                    raise HTTPException(409, "Only open tasks can be moved")
                keep = as_utc(row.due_at).astimezone(tz).time() if row.due_at else time(9, 0)
                d = target_day or target_month
                update_task(db, row, TaskUpdate(due_at=as_utc(datetime.combine(d, keep, tzinfo=tz))))
            db.flush()
            out.append(_task_bullet(row, tz, today))
            continue
        if action in ("done", "open", "cancel"):
            row.status = {"done": "done", "open": "open", "cancel": "cancelled"}[action]
        elif target_day and row.kind == "task":          # a future-log item gets its day: it becomes a real task
            if row.status != "open":
                raise HTTPException(409, "Only open items can be moved")
            t = create_task(db, user_id, TaskIn(title=row.text[:200], due_at=_due(target_day, None, today, tz),
                                                priority="high" if row.signifier == "priority" else "medium", duration_minutes=30))
            db.delete(row)
            db.flush()
            out.append(_task_bullet(t, tz, today))
            continue
        elif target_day:
            row.day, row.month = target_day, first_of(target_day)
        else:
            row.day, row.month = None, target_month
        row.updated_at = now_utc()
        db.flush()
        out.append(_entry_bullet(row, today))
    return {"bullets": out, "count": len(out)}

"""Sakuna HQ: the data that drives the 3D office (and its dashboard), office levels, decorations shop and themes.

Plain code and cheap queries only (no AI, no outside calls except the cached USD/LKR rate), so the office opens fast.
Decorations are bought with your own points (recorded like a treat redemption); nothing involves real money.
"""
from __future__ import annotations

from datetime import datetime, time, timedelta
from decimal import Decimal

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.clock import now_utc, zone
from app.models.entities import (Approval, JournalEntry, Liability, MoneySnapshot, Redemption, RoadmapItem, TimeEntry, User, UserProfile)

LEVELS = [(0, 1, "Boarding-room desk"), (1_000, 2, "Small office"), (10_000, 3, "Startup floor"), (100_000, 4, "Tower office"), (1_000_000, 5, "Penthouse HQ")]
ITEMS = {
    "plant": ("🪴 Office plants", 100), "poster": ("🖼 Motivation posters", 150), "coffee": ("☕ Coffee machine", 200),
    "neon": ("💡 Neon 'Sakuna' sign", 250), "sofa": ("🛋 Comfy sofa", 300), "trophy": ("🏆 Trophy cabinet", 400),
    "aquarium": ("🐠 Aquarium", 500), "piano": ("🎹 Piano corner", 700), "rooftop": ("🌇 Rooftop garden", 1000),
    # things your robot can wear (bought once, then put on / take off for free)
    "av_cap": ("🧢 Cap for your robot", 150), "av_shades": ("🕶 Sunglasses for your robot", 200),
    "av_headphones": ("🎧 Headphones for your robot", 300), "av_crown": ("👑 Crown for your robot", 800),
}
AVATAR_COLORS = ("#00c853", "#2979ff", "#ff6d00", "#d500f9", "#ff1744", "#00bfa5", "#ffd600", "#546e7a")
THEMES = ("default", "sunset", "ocean", "forest", "mono")
PHASE_NAME = {"now": "This month", "m1_3": "Months 1-3", "m3_6": "Months 3-6", "m6_12": "Months 6-12", "y1_3": "Years 1-3"}


def _profile(db: Session, user_id) -> UserProfile:
    p = db.scalar(select(UserProfile).where(UserProfile.user_id == user_id))
    if p is None:
        raise HTTPException(404, "Profile not found")
    return p


def _hq_prefs(p: UserProfile) -> dict:
    return dict((p.app_prefs or {}).get("hq") or {})


def _save(p: UserProfile, hq: dict) -> None:
    prefs = dict(p.app_prefs or {})
    prefs["hq"] = hq
    p.app_prefs = prefs


def level_for(usd: float) -> dict:
    cur = LEVELS[0]
    for row in LEVELS:
        if usd >= row[0]:
            cur = row
    nxt = next((r for r in LEVELS if r[0] > usd), None)
    return {"level": cur[1], "name": cur[2], "next_at_usd": nxt[0] if nxt else None, "next_name": nxt[2] if nxt else None}


def data(db: Session, user: User) -> dict:
    """Everything the office shows. Each part is independent; a failing part is left empty, never breaks the office."""
    from app.services import consistency, game, mindset, nudges, sleep_day, wealth
    p = _profile(db, user.id)
    tz = zone(p.timezone or "Asia/Colombo")
    now_l = now_utc().astimezone(tz)
    today = now_l.date()
    out: dict = {"hour": now_l.hour, "minute": now_l.minute, "date": today.isoformat(), "name": (user.full_name or "").split(" ")[0]}

    def part(key, fn):
        try:
            out[key] = fn()
        except Exception:  # noqa: BLE001 - one broken prop must not blank the office
            db.rollback()
            out[key] = None

    def tasks():
        t = nudges.today_tasks(db, user.id, today, tz)
        return {"open": [{"id": str(x["id"]), "title": x["title"][:40], "due": x.get("due"), "overdue": x.get("overdue")} for x in t["open"][:6]],
                "open_count": len(t["open"]), "done": t["done_count"]}

    def water():
        w = mindset.water(db, user.id, today, datetime.combine(today, time.min, tz))
        return {"percent": w["percent"], "ml": w["today_ml"], "target": w["target_ml"]}

    def habits():
        hv = consistency.habits_view(db, user.id, today)
        return {"best_streak": max((h["streak"] for h in hv), default=0), "done_today": sum(h["done_today"] for h in hv), "total": len(hv),
                "wilting": any(h["status"] in ("must", "restart") for h in hv)}

    def sleep():
        n = sleep_day.nights(db, user.id, 2, today)["nights"]
        last = next((x for x in n if x["night"] == today), None)
        return {"hours": last["hours"] if last else None, "bed": last["bed"] if last else None}

    def mood():
        e = db.scalar(select(JournalEntry).where(JournalEntry.user_id == user.id, JournalEntry.local_date <= today).order_by(JournalEntry.local_date.desc()).limit(1))
        return {"mood": e.mood if e else None, "date": e.local_date.isoformat() if e else None}

    def money():
        s = (p.app_prefs or {}).get("money") or {}
        cur = (s.get("currency") or p.currency or "LKR").upper()
        snap = db.scalar(select(MoneySnapshot).where(MoneySnapshot.user_id == user.id, MoneySnapshot.currency == cur).order_by(MoneySnapshot.month.desc()).limit(1))
        nw = float(snap.net_worth) if snap else 0.0
        rate = wealth._usd_lkr()[0] if cur == "LKR" else 1.0
        usd = nw / rate if cur == "LKR" else nw
        debt = float(sum((Decimal(d.balance or 0) for d in db.scalars(select(Liability).where(Liability.user_id == user.id, Liability.currency == cur)).all()), Decimal(0)))
        return {"currency": cur, "net_worth": nw, "usd": round(usd), "progress_pct": round(max(0.0, usd) / 1_000_000 * 100, 3), "debt": debt,
                "level": level_for(usd), "setup": bool(s)}

    def roadmap():
        items = db.scalars(select(RoadmapItem).where(RoadmapItem.user_id == user.id)).all()
        if not items:
            return None
        order = list(PHASE_NAME)
        live = [i for i in items if i.status != "dropped"]
        cur = next((k for k in order if any(i.phase == k and i.status in ("todo", "doing") for i in live)), None)
        mine = [i for i in live if i.phase == cur] if cur else []
        return {"phase": PHASE_NAME.get(cur or "", "All done"), "done": sum(i.status == "done" for i in mine), "total": len(mine),
                "late": sum(1 for i in live if i.status in ("todo", "doing") and i.target_date and i.target_date < today),
                "all_done": sum(i.status == "done" for i in live), "all": len(live)}

    def approvals():
        rows = db.scalars(select(Approval).where(Approval.user_id == user.id, Approval.status == "pending").order_by(Approval.created_at.desc()).limit(10)).all()
        return {"count": len(rows), "items": [{"id": str(a.id), "tool": a.tool_name} for a in rows[:5]]}

    def learning():
        since = today - timedelta(days=6)
        rows = db.scalars(select(TimeEntry).where(TimeEntry.user_id == user.id, TimeEntry.category == "study", TimeEntry.local_date >= since)).all()
        mins = sum(((e.end_time.hour * 60 + e.end_time.minute) - (e.start_time.hour * 60 + e.start_time.minute)) % 1440 for e in rows)
        return {"hours_week": round(mins / 60, 1)}

    def workouts():
        from app.services.life_coach import _workout_days
        days = _workout_days(db, user.id, today - timedelta(days=6), tz)
        return {"week": len(days), "today": today in days}

    def points():
        bal = game.balance(db, user.id)
        return {"balance": bal, **game.level_for(bal)}

    for key, fn in (("tasks", tasks), ("water", water), ("habits", habits), ("sleep", sleep), ("mood", mood), ("money", money), ("roadmap", roadmap),
                    ("approvals", approvals), ("learning", learning), ("workouts", workouts), ("points", points)):
        part(key, fn)
    hq = _hq_prefs(p)
    out["items"] = [k for k in hq.get("items", []) if k in ITEMS]
    out["theme"] = hq.get("theme") if hq.get("theme") in THEMES else "default"
    out["avatar"] = _avatar(hq)
    out["kpis"] = _kpis(out)
    return out


def _kpis(d: dict) -> list[dict]:
    """The dashboard tiles (same numbers on the 3D wall and the bar above the office)."""
    t, w, s, m, r, h, pts = (d.get(k) or {} for k in ("tasks", "water", "sleep", "money", "roadmap", "habits", "points"))
    cur = m.get("currency", "LKR")
    return [
        {"key": "tasks", "icon": "✅", "label": "Tasks", "value": f"{t.get('done', 0)}/{t.get('done', 0) + t.get('open_count', 0)}", "good": t.get("open_count", 1) == 0},
        {"key": "water", "icon": "💧", "label": "Water", "value": f"{w.get('percent', 0)}%", "good": (w.get("percent") or 0) >= 100},
        {"key": "sleep", "icon": "😴", "label": "Sleep", "value": f"{s['hours']} h" if s.get("hours") else "—", "good": (s.get("hours") or 0) >= 7},
        {"key": "habits", "icon": "🔥", "label": "Best streak", "value": str(h.get("best_streak", 0)), "good": not h.get("wilting")},
        {"key": "money", "icon": "🏦", "label": "Net worth", "value": f"{cur} {round(m.get('net_worth', 0) / 1000)}k" if m else "—", "good": (m.get("debt") or 0) == 0},
        {"key": "roadmap", "icon": "🧭", "label": "Roadmap", "value": f"{r.get('done', 0)}/{r.get('total', 0)}" if r else "—", "good": not r.get("late")},
        {"key": "points", "icon": "⭐", "label": "Points", "value": str(pts.get("balance", 0)), "good": True},
    ]


def shop(db: Session, user_id) -> dict:
    from app.services import game
    p = _profile(db, user_id)
    owned = set(_hq_prefs(p).get("items", []))
    return {"balance": game.balance(db, user_id),
            "items": [{"key": k, "name": n, "cost": c, "owned": k in owned, "kind": "avatar" if k.startswith("av_") else "office"} for k, (n, c) in ITEMS.items()],
            "themes": list(THEMES), "theme": _hq_prefs(p).get("theme", "default"), "avatar": _avatar(_hq_prefs(p)), "colors": list(AVATAR_COLORS)}


def buy(db: Session, user_id, key: str) -> dict:
    from app.services import game
    from app.services.audit import audit
    if key not in ITEMS:
        raise HTTPException(404, "Unknown decoration")
    p = _profile(db, user_id)
    hq = _hq_prefs(p)
    owned = list(hq.get("items", []))
    if key in owned:
        raise HTTPException(409, "You already have it")
    name, cost = ITEMS[key]
    have = game.balance(db, user_id)
    if have < cost:
        raise HTTPException(409, f"You have {have} points; {name} costs {cost}.")
    db.add(Redemption(user_id=user_id, treat_id=None, treat_name=f"HQ: {name}"[:120], points_spent=cost))
    hq["items"] = owned + [key]
    _save(p, hq)
    audit(db, user_id, "hq.buy", "user", user_id, {"item": key, "points": cost})
    db.flush()
    return shop(db, user_id)


def set_theme(db: Session, user_id, theme: str) -> dict:
    if theme not in THEMES:
        raise HTTPException(422, "Unknown theme")
    p = _profile(db, user_id)
    hq = _hq_prefs(p)
    hq["theme"] = theme
    _save(p, hq)
    return shop(db, user_id)



# ---------------------------------------------------------------- your robot (colour + things it wears)

def _avatar(hq: dict) -> dict:
    a = hq.get("avatar") or {}
    owned = set(hq.get("items", []))
    return {"color": a.get("color") if a.get("color") in AVATAR_COLORS else AVATAR_COLORS[0],
            "wear": [k for k in a.get("wear", []) if k in owned and k.startswith("av_")]}


def set_avatar(db: Session, user_id, color: str, wear: list[str]) -> dict:
    """Colour is free; you can only wear accessories you bought with points."""
    if color not in AVATAR_COLORS:
        raise HTTPException(422, "Pick one of the colours shown")
    p = _profile(db, user_id)
    hq = _hq_prefs(p)
    owned = set(hq.get("items", []))
    bad = [k for k in wear if k not in owned or not k.startswith("av_")]
    if bad:
        raise HTTPException(409, "Buy it in the shop first")
    hq["avatar"] = {"color": color, "wear": list(dict.fromkeys(wear))}
    _save(p, hq)
    return shop(db, user_id)


# ---------------------------------------------------------------- weekly replay (a camera tour with your week's numbers)

def replay(db: Session, user: User) -> dict:
    """The last 7 days as a short tour: each room with one line from your own records. Plain counts, no AI."""
    from app.services import consistency, money_plan
    from app.services.life_coach import _workout_days
    p = _profile(db, user.id)
    tz = zone(p.timezone or "Asia/Colombo")
    today = now_utc().astimezone(tz).date()
    since = today - timedelta(days=6)
    steps: list[dict] = []

    def add(room: str, fn) -> None:
        try:
            text = fn()
        except Exception:  # noqa: BLE001 - a missing part just skips that room
            db.rollback()
            text = None
        if text:
            steps.append({"room": room, "caption": text})

    review: dict = {}
    try:
        review = consistency.weekly_review(db, user.id, today)
    except Exception:  # noqa: BLE001
        db.rollback()

    add("Today", lambda: f"✅ {review.get('tasks_done', 0)} tasks done · 💧 water goal met {review.get('water_days_met', 0)}/7 days" if review else None)
    add("Gym", lambda: f"💪 {len(_workout_days(db, user.id, since, tz))} workout days this week")

    def learn():
        rows = db.scalars(select(TimeEntry).where(TimeEntry.user_id == user.id, TimeEntry.category == "study", TimeEntry.local_date >= since)).all()
        mins = sum(((e.end_time.hour * 60 + e.end_time.minute) - (e.start_time.hour * 60 + e.start_time.minute)) % 1440 for e in rows)
        return f"📚 {round(mins / 60, 1)} hours of learning"
    add("Learning", learn)
    add("Sleep", lambda: f"😴 Average sleep {round(review['sleep_avg_minutes'] / 60, 1)} h a night" if review.get("sleep_avg_minutes") else None)

    def money():
        w = money_plan.week_money(db, user.id, today)
        return f"💸 Spent {w['currency']} {Decimal(w['spent_week']):,.0f} · earned {w['currency']} {Decimal(w['income_week']):,.0f}"
    add("Wealth", money)

    def road():
        n = sum(1 for i in db.scalars(select(RoadmapItem).where(RoadmapItem.user_id == user.id, RoadmapItem.status == "done")).all()
                if i.done_at and (i.done_at if i.done_at.tzinfo else i.done_at.replace(tzinfo=zone("UTC"))).astimezone(tz).date() >= since)
        return f"🧭 {n} roadmap step{'s' if n != 1 else ''} finished" if n else "🧭 No roadmap steps finished: pick one small step for next week"
    add("Roadmap", road)
    add("Mindset", lambda: f"🌿 Habits at {review['habits_avg_strength']}% strength" if review.get("habits_avg_strength") is not None else None)
    add("Dashboard", lambda: f"📊 Week score {review.get('score', 0)}/100 · next week: {str(review.get('one_change') or '')[:90]}" if review else None)
    return {"from": since.isoformat(), "to": today.isoformat(), "steps": steps}

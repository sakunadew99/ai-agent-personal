"""Guided routines: step types (check / timer / sides / how-to / count), a template library (brushing, bath, breakfast,
skin care, quick workout, breathing, wind-down, hair & foot care, room reset), real step times you've taken, and
"fit this routine into N minutes". Plain code; the phone plays the steps with timers and vibration.
"""
from __future__ import annotations

import uuid
from datetime import date, timedelta

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models.entities import Routine, RoutineStep, RoutineStepLog
from app.services.audit import audit

TYPES = ("check", "timer", "sides", "howto", "count")


def S(title, type_="check", seconds=None, zones=None, howto=None, count=None, essential=False, detail=None, options=None):
    return {"title": title, "step_type": type_, "seconds": seconds, "zones": zones, "howto": howto, "count_target": count,
            "essential": essential, "detail": detail, "options": options}


def Z(*pairs):
    return [{"label": a, "seconds": b} for a, b in pairs]


TEMPLATES: dict[str, dict] = {
    "brushing": {"name": "Brushing", "icon": "🪥", "minutes": 4, "steps": [
        S("Brush: 4 zones + inside + tongue", "sides", 150, Z(("Upper right, outside", 30), ("Upper left, outside", 30), ("Lower left, outside", 30),
          ("Lower right, outside", 30), ("Inside and chewing surfaces", 20), ("Tongue", 10)), essential=True,
          howto=["Pea-sized fluoride toothpaste, soft brush", "Small circles at a 45° angle to the gums, gently", "Spit, don't rinse: fluoride keeps working"],
          options={"alternate_hand": True}),
        S("Floss", "timer", 60, howto=["Curve the floss around each tooth (C shape)", "Slide under the gum line gently"]),
        S("Mouth wash", "timer", 30)]},
    "bath": {"name": "Bath", "icon": "🚿", "minutes": 12, "steps": [
        S("Warm water: wet hair and body", "timer", 60, essential=True),
        S("Shampoo: massage the scalp", "timer", 60, howto=["Scalp only; the rinse cleans the ends", "Fingertips, not nails"]),
        S("Conditioner on the ends: leave it on", "timer", 120, howto=["Wash your body while it works"]),
        S("Body wash top to bottom", "sides", 180, Z(("Neck and ears", 20), ("Arms and armpits", 40), ("Chest and stomach", 30), ("Back", 30),
          ("Legs", 40), ("Feet, between the toes", 20)), essential=True),
        S("Face wash (lukewarm)", "timer", 30, essential=True),
        S("Cold finish (optional, energy boost)", "timer", 30),
        S("Pat dry, then moisturiser within 3 minutes", "check")]},
    "breakfast": {"name": "Breakfast", "icon": "🍳", "minutes": 20, "steps": [
        S("Drink water first", "count", count=300, detail="ml", essential=True),
        S("Protein + fibre + fruit", "howto", essential=True, howto=["Eggs + bread + banana", "Oats + milk + papaya",
          "String hoppers + dhal + egg", "Add something green if you can"]),
        S("Eat slowly, no phone", "timer", 900, howto=["Put the phone in another room", "Chew well; stop at 80% full"]),
        S("Vitamins after food", "check"), S("Log the meal (or 📷 photo)", "check")]},
    "skin_am": {"name": "Skin care (morning)", "icon": "🧴", "minutes": 6, "steps": [
        S("Cleanser", "timer", 60, essential=True, howto=["Lukewarm water, 30-60 s gentle circles", "Pat dry"]),
        S("Serum / treatment", "timer", 60, howto=["Wait 60 s so it absorbs"]),
        S("Moisturiser", "timer", 60, essential=True), S("Sun cream (SPF 30+)", "check", essential=True, detail="2 finger lengths for face and neck")]},
    "skin_pm": {"name": "Skin care (night)", "icon": "🌙", "minutes": 6, "steps": [
        S("Cleanser (twice if you wore sun cream)", "timer", 90, essential=True), S("Treatment (e.g. acne / retinoid)", "timer", 60),
        S("Moisturiser", "timer", 60, essential=True)]},
    "workout": {"name": "Quick workout", "icon": "💪", "minutes": 15, "steps": [
        S("Warm-up: jumping jacks", "timer", 60, essential=True), S("Push-ups", "count", count=15, essential=True),
        S("Rest", "timer", 30), S("Squats", "count", count=20, essential=True), S("Rest", "timer", 30),
        S("Plank", "timer", 45, essential=True, howto=["Straight line head to heels", "Squeeze stomach and glutes"]),
        S("Rest", "timer", 30), S("Lunges (each leg)", "sides", 60, Z(("Left leg", 30), ("Right leg", 30))), S("Stretch", "timer", 120)]},
    "breathing": {"name": "Breathing (4-7-8)", "icon": "🧘", "minutes": 4, "steps": [
        S("Sit comfortably, relax the shoulders", "timer", 20),
        S("4-7-8 breathing x 4", "sides", 152, Z(*[p for _ in range(4) for p in (("Breathe in (nose)", 4), ("Hold", 7), ("Breathe out (mouth)", 8), ("Rest", 19))]), essential=True),
        S("Notice how you feel", "timer", 30)]},
    "wind_down": {"name": "Wind-down", "icon": "🛏", "minutes": 25, "steps": [
        S("Screens off, phone to another room", "check", essential=True), S("Room cool and dark", "check"),
        S("Gentle stretch", "sides", 180, Z(("Neck", 30), ("Shoulders", 30), ("Back", 60), ("Legs", 60))),
        S("Journal: 3 good things + tomorrow's top task", "timer", 300, essential=True), S("Read a paper book", "timer", 600)]},
    "hair_feet": {"name": "Hair & foot care", "icon": "🦶", "minutes": 10, "steps": [
        S("Hair oil: massage the scalp", "timer", 180), S("Wash and dry the feet well (between toes)", "timer", 120),
        S("Foot cream / medicine", "check"), S("Trim nails (weekly)", "check")]},
    "room_reset": {"name": "Room & laundry reset", "icon": "🧺", "minutes": 20, "steps": [
        S("Start a wash", "check", essential=True), S("Clear the desk and bed", "timer", 300, essential=True), S("Sweep / tidy the floor", "timer", 300),
        S("Hang or fold clothes", "timer", 420), S("Pack tomorrow's bag", "check")]},
}


def templates_out() -> list[dict]:
    return [{"key": k, "name": t["name"], "icon": t["icon"], "minutes": t["minutes"], "steps": len(t["steps"]),
             "preview": [s["title"] for s in t["steps"]][:4]} for k, t in TEMPLATES.items()]


def _clean_zones(z) -> list[dict] | None:
    if not isinstance(z, list):
        return None
    out = [{"label": str(x.get("label", ""))[:60], "seconds": max(1, min(3600, int(x.get("seconds") or 0)))} for x in z[:40]
           if isinstance(x, dict) and str(x.get("label", "")).strip() and int(x.get("seconds") or 0) > 0]
    return out or None


def apply_fields(row: RoutineStep, spec: dict) -> None:
    """Set the guided fields from a template or the editor (only those given)."""
    if "step_type" in spec and spec["step_type"] in TYPES:
        row.step_type = spec["step_type"]
    if "seconds" in spec:
        row.seconds = max(1, min(14400, int(spec["seconds"]))) if spec["seconds"] else None
    if "zones" in spec:
        row.zones = _clean_zones(spec["zones"])
        if row.zones:
            row.seconds = sum(z["seconds"] for z in row.zones)
    if "howto" in spec:
        row.howto = [str(x)[:200] for x in (spec["howto"] or [])][:12] or None
    if "count_target" in spec:
        row.count_target = max(1, min(100000, int(spec["count_target"]))) if spec["count_target"] else None
    if "options" in spec:
        row.options = {k: bool(v) for k, v in (spec["options"] or {}).items() if k in ("alternate_hand",)} or None


def add_template(db: Session, user_id, key: str, routine_id: uuid.UUID | None = None) -> Routine:
    """A new routine from a template, or the template's steps added to the end of one of your routines."""
    from app.services.routines import _routines, _steps, owned_routine
    t = TEMPLATES.get(key)
    if t is None:
        raise HTTPException(404, "Template not found")
    if routine_id:
        r = owned_routine(db, user_id, routine_id)
        start = len(_steps(db, r.id))
    else:
        r = Routine(user_id=user_id, name=t["name"], kind="routine", icon=t["icon"], start_time=None, duration_minutes=max(5, t["minutes"]),
                    day_rule="fixed", days=[1, 2, 3, 4, 5, 6, 7], position=len(_routines(db, user_id, active_only=False)))
        db.add(r)
        db.flush()
        start = 0
    for i, spec in enumerate(t["steps"]):
        row = RoutineStep(user_id=user_id, routine_id=r.id, position=start + i, title=spec["title"][:120], detail=spec.get("detail"),
                          essential=bool(spec.get("essential")))
        apply_fields(row, spec)
        db.add(row)
    db.flush()
    audit(db, user_id, "routine.template", "routine", r.id, {"template": key, "into_existing": bool(routine_id)})
    return r


def avg_seconds(db: Session, step_ids: list[uuid.UUID]) -> dict[str, int]:
    """Your real average time per step (last 10 times each)."""
    out: dict[str, int] = {}
    for sid in step_ids:
        vals = db.scalars(select(RoutineStepLog.seconds).where(RoutineStepLog.step_id == sid).order_by(RoutineStepLog.created_at.desc()).limit(10)).all()
        if vals:
            out[str(sid)] = round(sum(vals) / len(vals))
    return out


def log_time(db: Session, user_id, step_id: uuid.UUID, seconds: int, day: date) -> dict:
    step = db.get(RoutineStep, step_id)
    if step is None or step.user_id != user_id:
        raise HTTPException(404, "Step not found")
    db.add(RoutineStepLog(user_id=user_id, step_id=step.id, local_date=day, seconds=max(1, min(14400, seconds))))
    db.flush()
    return {"step_id": str(step.id), "avg_seconds": avg_seconds(db, [step.id]).get(str(step.id))}


def step_seconds(s: RoutineStep, avg: dict[str, int]) -> int:
    """Best guess for how long a step takes: your real average, else its timer, else 60 s (check) or 120 s (how-to)."""
    return avg.get(str(s.id)) or s.seconds or (120 if s.step_type == "howto" else 90 if s.step_type == "count" else 60)


def fit(db: Session, routine: Routine, minutes: int) -> dict:
    """Pick steps that fit into N minutes: essential steps first (in order), then the rest while there's time."""
    from app.services.routines import _steps
    steps = _steps(db, routine.id)
    avg = avg_seconds(db, [s.id for s in steps])
    budget, picked, used = minutes * 60, set(), 0
    for group in ([s for s in steps if s.essential], [s for s in steps if not s.essential]):
        for s in group:
            need = step_seconds(s, avg)
            if used + need <= budget:
                picked.add(s.id)
                used += need
    chosen = [s for s in steps if s.id in picked]
    full = sum(step_seconds(s, avg) for s in steps)
    return {"minutes": minutes, "fits_minutes": round(used / 60, 1), "full_minutes": round(full / 60, 1),
            "step_ids": [str(s.id) for s in chosen], "skipped": [s.title for s in steps if s.id not in picked]}


def hand_today(day: date) -> str:
    """Alternate-hand days: Mon/Wed/Fri non-dominant ('other hand'), Tue/Thu/Sat usual hand, Sunday free choice."""
    return {0: "other", 2: "other", 4: "other", 1: "usual", 3: "usual", 5: "usual"}.get(day.weekday(), "any")


def week_minutes(db: Session, user_id, today: date) -> int:
    since = today - timedelta(days=6)
    return int((db.scalar(select(func.coalesce(func.sum(RoutineStepLog.seconds), 0)).where(
        RoutineStepLog.user_id == user_id, RoutineStepLog.local_date >= since)) or 0) // 60)

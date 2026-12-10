"""One "My progress" page: Compass areas, Life balance targets with 4-week trends, this week's review, HQ numbers and mood.

Read-only, reuses each module's own service, so the numbers are the same as on the module's screen.
Each part fails on its own (None) so one broken module never blanks the page.
Monitoring progress in one place (Harkin et al. 2016, 138 studies): the more often you look, the more you reach.
"""
from __future__ import annotations

import logging

from sqlalchemy.orm import Session

from app.models.entities import User

log = logging.getLogger(__name__)


def _part(db: Session, name: str, fn):
    try:
        return fn()
    except Exception:  # noqa: BLE001 - one module must not break the page
        log.warning("progress page: %s failed", name, exc_info=True)
        db.rollback()  # an aborted transaction would fail every later part
        return None


def page(db: Session, user: User) -> dict:
    from app.services import balance, compass, consistency, hq, mood_patterns
    from app.services.wellbeing import _today
    today = _today(db, user.id)

    def compass_part():
        c = compass.view(db, user.id, today)
        return {"overall": c["overall"], "message": c["message"], "week_fraction": c["week_fraction"],
                "areas": [{k: a[k] for k in ("key", "name", "icon", "percent", "status", "suggestion", "open")} for a in c["areas"]]}

    def balance_part():
        b = balance.view(db, user.id)
        return {"met": b["met"], "total": b["total"], "warnings": b["warnings"],
                "areas": [{"name": a["name"], "unit": a["unit"], "target": a["target"], "actual": a["actual"], "percent": a["percent"],
                           "status": a["status"], "trend": [*a["last_weeks"], float(a["actual"])]} for a in b["areas"]]}

    def review_part():
        r = consistency.weekly_review(db, user.id, today)
        return {k: r.get(k) for k in ("from", "to", "score", "productive_minutes", "wasted_minutes", "tasks_done", "sleep_avg_minutes",
                                      "water_days_met", "habits_avg_strength", "wins", "fixes", "one_change")}

    def hq_part():
        h = hq.data(db, user)
        return {"kpis": h.get("kpis", []), "points": h.get("points")}

    def mood_part():
        m = mood_patterns.patterns(db, user.id, today)
        return {"average": m["average"], "days": m["days"], "lifts": m["lifts"][:2], "lowers": m["lowers"][:1], "need": m["need"], "support": m["support"]}

    out = {"today": today}
    for name, fn in (("compass", compass_part), ("balance", balance_part), ("review", review_part), ("hq", hq_part), ("mood", mood_part)):
        out[name] = _part(db, name, fn)
    db.rollback()  # read-only page: drop anything a module touched (e.g. auto-created default areas are re-created on their own screen)
    return out

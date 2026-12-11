"""Self-control Pro: rank, programme (phase, mission, lesson), if-then plans, risk forecast, patterns, calendar, ownership."""
import uuid
from datetime import date, datetime, timedelta, timezone

from fastapi.testclient import TestClient

from app.core.database import SessionLocal
from app.main import app
from app.models.entities import DisciplineEvent, DisciplineGoal, SleepRecord, User
from app.services import discipline


def _user(client):
    r = client.post("/api/v1/auth/register", json={"email": f"dp.{uuid.uuid4().hex[:8]}@example.com", "password": "Disc-pro-pass-one", "full_name": "D"})
    assert r.status_code == 201, r.text
    h = {"Authorization": f"Bearer {r.json()['access_token']}"}
    return lambda m, p, b=None: client.request(m, "/api/v1" + p, headers=h, **({"json": b} if b is not None else {}))


def test_rank_phase_mission_and_peak_window():
    assert discipline.rank(0)["name"] == "Starter" and discipline.rank(7)["name"] == "Warrior"
    r = discipline.rank(10)
    assert r["next"] == "Guardian" and r["days_to_next"] == 4
    assert discipline.rank(400)["next"] is None
    assert discipline.phase(3)["name"] == "Reset" and discipline.phase(8)["name"] == "Rebuild" and discipline.phase(200)["name"] == "Live free"
    assert discipline.mission(3) in discipline.MISSIONS["Reset"] and discipline.mission(45) in discipline.MISSIONS["Rewire"]
    assert discipline.peak_window([0] * 24) == {"start": 22, "end": 0, "label": "22:00–00:00", "from_data": False}
    hours = [0] * 24
    hours[23], hours[0] = 3, 2
    assert discipline.peak_window(hours)["label"] == "23:00–01:00"


def test_plans_mission_and_pro_fields_over_http():
    with TestClient(app) as client:
        a = _user(client)
        start = (date.today() - timedelta(days=9)).isoformat()
        g = a("POST", "/discipline/goals", {"kind": "nofap", "started_on": start}).json()
        assert g["rank"]["name"] == "Warrior" and g["phase"]["name"] == "Rebuild" and g["mission"]["done"] is False
        assert len(g["calendar"]) == discipline.CALENDAR_DAYS and g["calendar"][-1]["s"] == "clean" and g["calendar"][0]["s"] == "before"
        assert g["risk"]["level"] in ("low", "medium", "high") and g["risk"]["peak"]["from_data"] is False and g["lesson"]
        p = a("PUT", f"/discipline/goals/{g['id']}/plans", {"plans": {"late_night": "  phone outside,   read 10 pages ", "boredom": ""}}).json()
        assert p["plans"] == {"late_night": "phone outside, read 10 pages"}
        assert a("PUT", f"/discipline/goals/{g['id']}/plans", {"plans": {"nope": "x"}}).status_code == 422
        assert a("PUT", f"/discipline/goals/{g['id']}/plans", {"plans": {"stress": "x" * 69}}).status_code == 422
        u = a("POST", f"/discipline/goals/{g['id']}/checkin", {"kind": "urge", "trigger": "late_night"}).json()
        assert u["suggestions"][0] == "Your plan: phone outside, read 10 pages" and len(u["suggestions"][0]) <= 80
        m = a("POST", f"/discipline/goals/{g['id']}/mission", {}).json()
        assert m["mission"]["done"] is True and m["mission"]["total"] == 1
        assert a("POST", f"/discipline/goals/{g['id']}/mission", {}).json()["mission"]["total"] == 1     # once a day
        assert a("POST", f"/discipline/goals/{g['id']}/mission", {"done": False}).json()["mission"]["done"] is False
        assert u["goal"]["calendar"][-1]["s"] == "won" and u["goal"]["week"]["urges"] == 1


def test_pro_routes_ownership():
    with TestClient(app) as client:
        a, b = _user(client), _user(client)
        g = a("POST", "/discipline/goals", {"kind": "porn_free"}).json()
        assert b("PUT", f"/discipline/goals/{g['id']}/plans", {"plans": {"stress": "walk"}}).status_code == 404
        assert b("POST", f"/discipline/goals/{g['id']}/mission", {}).status_code == 404
        assert a("GET", "/discipline").json()["goals"][0]["plans"] == {}


def test_risk_patterns_and_sleep_link():
    with SessionLocal() as db:
        u = User(email=f"dp.{uuid.uuid4().hex[:8]}@example.com", password_hash="x", full_name="D")
        db.add(u); db.flush()
        today = date.today()
        g = DisciplineGoal(user_id=u.id, kind="custom", label="x", started_on=today - timedelta(days=40), streak_start=today - timedelta(days=3),
                           best_streak=20, resets=1)
        db.add(g); db.flush()
        # Urges at 23:00 on the days after short nights; good nights on other days.
        for i in range(1, 15):
            d = today - timedelta(days=i)
            short = i % 2 == 0
            end = datetime(d.year, d.month, d.day, 1, 0, tzinfo=timezone.utc)     # 06:30 in Colombo
            db.add(SleepRecord(user_id=u.id, start_at=end - timedelta(hours=5 if short else 8), end_at=end,
                               duration_minutes=300 if short else 480, source="manual"))
            if short:
                db.add(DisciplineEvent(user_id=u.id, goal_id=g.id, kind="urge", stayed=True, local_date=d, local_hour=23))
        db.add(DisciplineEvent(user_id=u.id, goal_id=g.id, kind="reset", local_date=today - timedelta(days=3), local_hour=0))
        db.flush()
        out = discipline.goal_out(db, g, today)
        pat = out["patterns"]
        assert pat["peak"]["from_data"] and pat["peak"]["start"] in (23, 22) and pat["hours"][23] == 7
        assert pat["sleep_link"] and "short night" in pat["sleep_link"]
        assert out["risk"]["score"] >= 30 and any("first week" in r for r in out["risk"]["reasons"])
        cal = {c["date"]: c["s"] for c in out["calendar"]}
        assert cal[today - timedelta(days=3)] == "reset" and cal[today - timedelta(days=2)] == "won" and cal[today - timedelta(days=1)] == "clean"
        assert out["week"]["clean_days"] == 6 and out["xp"] > 0
        db.rollback()

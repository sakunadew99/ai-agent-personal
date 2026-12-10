"""Weekly experiment coach: start one, tick days, review with before/during numbers, keep as a habit; yours only."""
import uuid
from datetime import date, timedelta

from fastapi.testclient import TestClient
from sqlalchemy import select

from app.core.database import SessionLocal
from app.main import app
from app.models.entities import JournalEntry, User
from app.services import experiments


def _user(client):
    email = f"exp.{uuid.uuid4().hex[:8]}@example.com"
    r = client.post("/api/v1/auth/register", json={"email": email, "password": "Experiment-pass-1", "full_name": "Tester"})
    assert r.status_code == 201, r.text
    h = {"Authorization": f"Bearer {r.json()['access_token']}"}
    call = lambda m, p, b=None: client.request(m, "/api/v1" + p, headers=h, **({"json": b} if b is not None else {}))  # noqa: E731
    with SessionLocal() as db:
        return call, db.scalar(select(User.id).where(User.email == email))


def test_experiment_flow_and_privacy():
    with TestClient(app) as client:
        (a, _), (b, _) = _user(client), _user(client)
        ideas = a("GET", "/experiment").json()
        assert ideas["active"] is None and len(ideas["suggestions"]) >= 3                  # library ideas with no data
        v = a("POST", "/experiment", {"title": "In bed by 22:30 on 5 nights", "target_days": 5}).json()
        assert v["active"]["day"] == 1 and v["active"]["done_days"] == 0 and len(v["active"]["week"]) == 7
        assert a("POST", "/experiment", {"title": "Another one"}).status_code == 409       # one at a time
        v = a("POST", "/experiment/check", {"done": True}).json()
        assert v["active"]["done_days"] == 1 and v["active"]["checked_today"] is True
        assert a("GET", "/experiment").json()["active"]["done_days"] == 1                   # saved, not only in memory
        tomorrow = (date.fromisoformat(v["active"]["start"]) + timedelta(days=1)).isoformat()
        assert a("POST", "/experiment/check", {"day": tomorrow}).status_code == 422          # can't tick the future
        assert b("GET", "/experiment").json()["active"] is None                             # B sees nothing of A's
        assert b("POST", "/experiment/check", {"done": True}).status_code == 404
        assert b("POST", "/experiment/finish", {"verdict": "drop"}).status_code == 404
        done = a("POST", "/experiment/finish", {"verdict": "keep", "make_habit": True, "note": "Slept better"}).json()
        assert done["active"] is None and done["history"][0]["verdict"] == "keep" and done["history"][0]["done_days"] == 1
        assert any(h["name"] == "In bed by 22:30 on 5 nights" for h in a("GET", "/habits").json())
        assert b("GET", "/habits").json() == []


def test_review_numbers_compare_the_week_before():
    with TestClient(app) as client:
        _a, uid = _user(client)
    start = date(2026, 11, 2)
    with SessionLocal() as db:
        for i in range(1, 8):
            db.add(JournalEntry(user_id=uid, local_date=start - timedelta(days=i), mood=2))
        for i in range(4):
            db.add(JournalEntry(user_id=uid, local_date=start + timedelta(days=i), mood=4))
        db.commit()
        experiments.start(db, uid, start, "Write 3 good things before sleep on 5 nights", None, 5)
        db.commit()
        v = experiments.view(db, uid, start + timedelta(days=3))
        mood = next(n for n in v["active"]["numbers"] if n["key"] == "mood")
        assert (mood["before"], mood["during"], mood["moved"]) == (2.0, 4.0, "better")
        v = experiments.view(db, uid, start + timedelta(days=8))
        assert v["active"]["over"] is True                                                  # time to review

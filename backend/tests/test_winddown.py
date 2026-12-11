"""Wind-down: bedtime from the alarm or profile, tonight's picks, tomorrow's first task (ownership), the alarm's morning line."""
import uuid
from datetime import date, datetime, timedelta

from fastapi.testclient import TestClient

from app.core.database import SessionLocal
from app.main import app
from app.models.entities import User
from app.services import winddown


def _user(client):
    email = f"wd.{uuid.uuid4().hex[:8]}@example.com"
    r = client.post("/api/v1/auth/register", json={"email": email, "password": "Wind-down-pass-1", "full_name": "W"})
    assert r.status_code == 201, r.text
    h = {"Authorization": f"Bearer {r.json()['access_token']}"}
    return (lambda m, p, b=None: client.request(m, "/api/v1" + p, headers=h, **({"json": b} if b is not None else {}))), email


def test_tomorrow_rolls_over_at_four():
    assert winddown.tomorrow_of(datetime(2026, 12, 11, 22, 0)) == date(2026, 12, 12)
    assert winddown.tomorrow_of(datetime(2026, 12, 12, 1, 30)) == date(2026, 12, 12)


def test_view_first_task_and_ownership():
    with TestClient(app) as client:
        a, a_email = _user(client)
        b, _ = _user(client)
        v = a("GET", "/winddown").json()
        assert v["bedtime"] == "23:30" and v["start"] == "23:00" and v["bed_from"].startswith("your profile")
        assert v["tonight"]["music"]["url"].startswith("https://www.youtube.com/") and v["tonight"]["affirmation"]["tag"] == "sleep"
        assert v["first"] is None and v["tonight"]["text"]["si"] and len(v["steps"]) == 6
        w = a("GET", "/winddown?wake=06:30").json()
        assert w["bedtime"] == "22:45" and w["start"] == "22:15" and w["wake"] == "06:30"
        assert a("GET", "/winddown?wake=6:30pm").status_code == 422
        task = a("POST", "/tasks", {"title": "Write the German essay"}).json()
        r = a("PUT", "/winddown/first", {"task_id": task["id"]})
        assert r.status_code == 200 and r.json()["first"]["title"] == "Write the German essay"
        assert a("GET", "/winddown").json()["first"]["title"] == "Write the German essay"
        assert b("PUT", "/winddown/first", {"task_id": task["id"]}).status_code == 404       # not B's task
        assert b("GET", "/winddown").json()["first"] is None
        with SessionLocal() as db:
            uid = db.query(User.id).filter(User.email == a_email).scalar()
            day = date.fromisoformat(v["tomorrow"])
            assert winddown.morning_line(db, uid, day) == "🎯 First: Write the German essay"
            assert winddown.morning_line(db, uid, day + timedelta(days=1)) is None              # only for that morning
        assert a("PATCH", f"/tasks/{task['id']}/complete").status_code == 200
        assert a("GET", "/winddown").json()["first"] is None                                   # done tasks drop off
        assert a("PUT", "/winddown/first", {"task_id": task["id"]}).status_code == 409
        assert a("PUT", "/winddown/first", {"task_id": None}).json()["first"] is None

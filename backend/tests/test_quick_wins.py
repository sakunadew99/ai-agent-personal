"""Quick wins: sleep steadiness score, habit if-then plans, exercise snacks (yours only), cyclic sighing in the Focus set."""
import uuid

from fastapi.testclient import TestClient

from app.main import app
from app.services import brain_videos, sleep_day


def _user(client):
    r = client.post("/api/v1/auth/register", json={"email": f"qw.{uuid.uuid4().hex[:8]}@example.com", "password": "Quick-wins-pass-1", "full_name": "Quick Wins"})
    assert r.status_code == 201, r.text
    h = {"Authorization": f"Bearer {r.json()['access_token']}"}
    return lambda m, p, b=None: client.request(m, "/api/v1" + p, headers=h, **({"json": b} if b is not None else {}))


def test_sleep_steadiness_score():
    steady = [{"bed": "22:30", "wake": "06:00"}] * 7
    assert sleep_day.regularity(steady)["score"] == 100 and sleep_day.regularity(steady)["tip"] is None
    across_midnight = [{"bed": b, "wake": "06:30"} for b in ("23:45", "00:15", "23:50", "00:10")]
    assert sleep_day.regularity(across_midnight)["score"] >= 80                 # 23:45 and 00:15 are 30 minutes apart
    messy = [{"bed": b, "wake": w} for b, w in (("21:30", "05:00"), ("01:30", "09:30"), ("22:00", "06:00"), ("02:00", "10:00"), ("23:00", "07:00"))]
    r = sleep_day.regularity(messy)
    assert r["score"] < 35 and r["label"] == "very irregular" and "30 minutes" in r["tip"]
    assert sleep_day.regularity(steady[:3]) is None                            # too few nights to say


def test_habit_if_then_plan_round_trip_and_privacy():
    with TestClient(app) as client:
        a, b = _user(client), _user(client)
        h = a("POST", "/habits", {"name": "Walk", "plan": "When I finish lunch, I will walk 10 minutes"}).json()
        assert h["plan"].startswith("When I finish lunch")
        assert a("PATCH", f"/habits/{h['id']}", {"plan": "When I get home, I will walk 10 minutes"}).json()["plan"].startswith("When I get home")
        assert b("PATCH", f"/habits/{h['id']}", {"plan": "x"}).status_code == 404
        assert a("POST", "/habits", {"name": "Long", "plan": "x" * 201}).status_code == 422


def test_exercise_snacks_count_points_once_and_are_yours_only():
    with TestClient(app) as client:
        a, b = _user(client), _user(client)
        assert a("GET", "/snacks/today").json()["count"] == 0
        outs = [a("POST", "/snacks").json() for _ in range(4)]
        assert [o["count"] for o in outs] == [1, 2, 3, 4] and outs[2]["done"] and outs[2]["points"] > 0 and "points" not in outs[3]
        t = a("GET", "/snacks/today").json()
        assert t["week"][-1] == 4 and t["days_met_week"] == 1 and t["idea"] in t["ideas"]
        assert b("GET", "/snacks/today").json()["count"] == 0                     # B sees none of A's
        assert client.post("/api/v1/snacks").status_code == 401


def test_cyclic_sighing_is_a_focus_drill():
    with TestClient(app) as client:
        a = _user(client)
        focus = next(s for s in a("GET", "/brain").json()["sets"] if s["key"] == "focus")
        first = focus["exercises"][0]
        assert first["id"] == "cyclic_sighing" and first["drill"] == "sighing" and first["video"].startswith("https://www.youtube.com/results?")
    assert brain_videos.FOCUS_ROUTINE == ["breath_count", "senses_54321", "gazing"]

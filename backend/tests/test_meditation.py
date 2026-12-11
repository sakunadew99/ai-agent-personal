"""Meditation timer sessions, the daily program, body checks, and that only you can see or change yours."""
import uuid
from datetime import date, datetime, timedelta

from fastapi.testclient import TestClient

from app.core.clock import now_utc, zone
from app.main import app
from app.services import meditation

TZ = zone("Asia/Colombo")


def _user(client):
    email = f"sit.{uuid.uuid4().hex[:8]}@example.com"
    r = client.post("/api/v1/auth/register", json={"email": email, "password": "Sit-test-pass-one", "full_name": "M"})
    assert r.status_code == 201, r.text
    h = {"Authorization": f"Bearer {r.json()['access_token']}"}
    return lambda m, p, b=None, **kw: client.request(m, "/api/v1" + p, headers={**h, **kw.get("headers", {})}, **({"json": b} if b is not None else {}))


def _sit(start: datetime, minutes: float, **extra) -> dict:
    end = start + timedelta(minutes=minutes)
    return {"started_at": start.isoformat(), "ended_at": end.isoformat(), "seconds": int(minutes * 60), **extra}


def test_streaks():
    t = date(2026, 12, 12)
    days = {t, t - timedelta(days=1), t - timedelta(days=2), t - timedelta(days=5), t - timedelta(days=6), t - timedelta(days=7), t - timedelta(days=8)}
    assert meditation._streaks(days, t) == (3, 4)
    assert meditation._streaks(days - {t}, t) == (2, 4)        # not sat yet today: the streak still counts up to yesterday
    assert meditation._streaks(set(), t) == (0, 0)


def test_sessions_summary_and_retries():
    with TestClient(app) as client:
        a = _user(client)
        start = now_utc() - timedelta(minutes=30)
        body = _sit(start, 13, practice="silent", planned_s=780, mood_before=2, mood_after=4, stress_before=4, stress_after=2,
                    hr_before=78, hr_after=70, hr_source="band", eyes_closed_pct=91, nods=1)
        r = a("POST", "/meditation/sessions", body)
        assert r.status_code == 201, r.text
        s = r.json()
        assert s["minutes"] == 13.0 and s["local_date"] == start.astimezone(TZ).date().isoformat() and s["completed"] is True
        again = a("POST", "/meditation/sessions", body)                 # the phone resent it: the same sit, not a second one
        assert again.status_code == 201 and again.json()["id"] == s["id"]
        assert len(a("GET", "/meditation/sessions").json()) == 1
        keyed = _sit(start - timedelta(hours=3), 5, practice="counting", breaths=6, resets=2, miscounts=1)
        k1 = a("POST", "/meditation/sessions", keyed, headers={"Idempotency-Key": "sit-key-1"}).json()
        assert a("POST", "/meditation/sessions", keyed, headers={"Idempotency-Key": "sit-key-1"}).json()["id"] == k1["id"]

        summ = a("GET", "/meditation/summary").json()
        assert summ["sessions"] == 2 and summ["streak"] >= 1 and summ["days"][-1]["minutes"] >= 13
        assert summ["mood"] == {"n": 1, "change": 2.0} and summ["stress"]["change"] == -2.0 and summ["heart"]["change"] == -8.0
        assert summ["counting"]["n"] == 1 and summ["counting"]["resets_per_10"] == 4.0 and summ["eyes"]["closed_pct"] == 91.0

        p = a("PATCH", f"/meditation/sessions/{k1['id']}", {"hr_after": 66, "hr_source": "band"})
        assert p.status_code == 200 and p.json()["hr_after"] == 66
        assert a("DELETE", f"/meditation/sessions/{k1['id']}").status_code == 204
        assert len(a("GET", "/meditation/sessions").json()) == 1


def test_bad_sessions_are_refused():
    with TestClient(app) as client:
        a = _user(client)
        start = now_utc() - timedelta(minutes=20)
        assert a("POST", "/meditation/sessions", {**_sit(start, 10), "ended_at": (start - timedelta(minutes=1)).isoformat()}).status_code == 422
        assert a("POST", "/meditation/sessions", {**_sit(start, 10), "seconds": 3600}).status_code == 422      # longer than the sit
        assert a("POST", "/meditation/sessions", _sit(start, 10, pace="box")).status_code == 422               # pace needs the pacer
        assert a("POST", "/meditation/sessions", _sit(start, 10, practice="pacer", pace="box")).status_code == 201
        assert a("POST", "/meditation/sessions", _sit(start - timedelta(hours=1), 10, mood_before=7)).status_code == 422
        assert a("POST", "/meditation/sessions", _sit(now_utc() + timedelta(hours=1), 10)).status_code == 422


def test_program_and_other_settings_survive():
    with TestClient(app) as client:
        a = _user(client)
        today = now_utc().astimezone(TZ).date()
        prog = a("PUT", "/meditation/program", {"start": (today - timedelta(days=3)).isoformat(), "target_minutes": 13, "weeks": 8})
        assert prog.status_code == 200, prog.text
        assert prog.json()["day"] == 4 and prog.json()["days_done"] == 0 and prog.json()["total_days"] == 56
        now = now_utc()
        a("POST", "/meditation/sessions", _sit(now - timedelta(minutes=20), 13))
        a("POST", "/meditation/sessions", _sit(now - timedelta(days=1, minutes=40), 8))       # short of 13: doesn't count
        p = a("GET", "/meditation/summary").json()["program"]
        assert p["today_done"] is True and p["days_done"] >= 1 and p["week"] == 1 and not p["finished"]
        # Saving notification settings used to drop every other feature's settings, including this program.
        assert a("PATCH", "/settings/prefs", {"onboarding_done": True}).status_code == 200
        assert a("GET", "/meditation/summary").json()["program"]["target_minutes"] == 13
        assert a("PUT", "/meditation/program", {"start": None}).json() is None


def test_program_maths():
    t = date(2026, 12, 12)
    cfg = {"start": t - timedelta(days=55), "target_minutes": 13, "weeks": 8}
    p = meditation._program(cfg, {t: 20.0, t - timedelta(days=1): 13.0, t - timedelta(days=60): 30.0}, t)
    assert p["day"] == 56 and p["week"] == 8 and p["days_done"] == 2 and p["days_left"] == 0 and not p["finished"]
    later = meditation._program({**cfg, "start": t + timedelta(days=2)}, {}, t)
    assert later["started"] is False and later["day"] == 0 and later["week"] == 0 and later["days_left"] == 56


def test_body_checks():
    with TestClient(app) as client:
        a = _user(client)
        at = now_utc() - timedelta(minutes=5)
        b = a("POST", "/body-checks", {"kind": "blink", "value": 8.5, "measured_at": at.isoformat(),
                                       "details": {"blinks": 8, "face_s": 57, "fps": 14.2, "valid": True}})
        assert b.status_code == 201, b.text
        assert b.json()["unit"] == "per_min" and b.json()["details"]["blinks"] == 8
        assert a("POST", "/body-checks", {"kind": "blink", "value": 8.5, "measured_at": at.isoformat()}).json()["id"] == b.json()["id"]
        assert a("POST", "/body-checks", {"kind": "distance", "value": 27, "measured_at": at.isoformat(), "details": {"close_pct": 64}}).status_code == 201
        assert a("POST", "/body-checks", {"kind": "pulse", "value": 300, "measured_at": at.isoformat()}).status_code == 422
        assert a("POST", "/body-checks", {"kind": "pulse", "value": 70, "measured_at": at.isoformat(), "details": {"note": "x" * 40}}).status_code == 422
        assert a("POST", "/body-checks", {"kind": "temp", "value": 37, "measured_at": at.isoformat()}).status_code == 422
        summ = a("GET", "/body-checks/summary").json()
        assert summ["blink"]["latest"]["value"] == 8.5 and summ["distance"]["avg30"] == 27.0 and summ["pulse"] is None
        assert [c["kind"] for c in a("GET", "/body-checks?kind=distance").json()] == ["distance"]
        assert a("DELETE", f"/body-checks/{b.json()['id']}").status_code == 204
        assert a("GET", "/body-checks/summary").json()["blink"] is None


def test_meditation_counts_as_reflection():
    with TestClient(app) as client:
        a = _user(client)
        a("POST", "/meditation/sessions", _sit(now_utc() - timedelta(minutes=15), 10))
        areas = a("GET", "/compass").json()["areas"]
        growth = next(x for x in areas if x["key"] == "growth")
        assert next(s for s in growth["signals"] if s["label"] == "Reflection")["actual"] >= 1


def test_only_you_see_your_sits_and_checks():
    with TestClient(app) as client:
        a, b = _user(client), _user(client)
        s = a("POST", "/meditation/sessions", _sit(now_utc() - timedelta(minutes=30), 10)).json()
        c = a("POST", "/body-checks", {"kind": "pulse", "value": 64, "measured_at": now_utc().isoformat()}).json()
        assert b("PATCH", f"/meditation/sessions/{s['id']}", {"mood_after": 5}).status_code == 404
        assert b("DELETE", f"/meditation/sessions/{s['id']}").status_code == 404
        assert b("DELETE", f"/body-checks/{c['id']}").status_code == 404
        assert b("GET", "/meditation/sessions").json() == [] and b("GET", "/body-checks").json() == []
        assert b("GET", "/meditation/summary").json()["sessions"] == 0 and b("GET", "/body-checks/summary").json()["pulse"] is None
        assert len(a("GET", "/meditation/sessions").json()) == 1 and len(a("GET", "/body-checks").json()) == 1

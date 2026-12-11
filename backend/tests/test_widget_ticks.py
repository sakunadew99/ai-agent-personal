"""Widget taps synced later: applied once per id, on the tap's own day, too-old taps dropped, ids are per user."""
import uuid
from datetime import timedelta

from fastapi.testclient import TestClient

from app.core.clock import now_utc
from app.main import app


def _user(client):
    email = f"wt.{uuid.uuid4().hex[:8]}@example.com"
    r = client.post("/api/v1/auth/register", json={"email": email, "password": "Widget-ticks-pass-1", "full_name": "W"})
    assert r.status_code == 201, r.text
    h = {"Authorization": f"Bearer {r.json()['access_token']}"}
    return lambda m, p, b=None: client.request(m, "/api/v1" + p, headers=h, **({"json": b} if b is not None else {}))


def _tick(what, at, tid=None):
    return {"id": tid or uuid.uuid4().hex, "what": what, "at": at.isoformat()}


def test_ticks_apply_once_and_skip_stale():
    with TestClient(app) as client:
        a = _user(client)
        now = now_utc()
        w1, w2 = _tick("water", now - timedelta(minutes=3)), _tick("water", now - timedelta(minutes=1))
        old = _tick("water", now - timedelta(days=3))
        exp = _tick("experiment", now)
        r = a("POST", "/widget/ticks", {"ticks": [w1, w2, old, exp, _tick("snack", now)]})
        assert r.status_code == 200, r.text
        out = r.json()
        assert out["added"] == {"water": 2, "snack": 1, "experiment": 0} and out["skipped"] == 2   # stale + no experiment running
        assert len(out["done"]) == 5 and {w1["id"], w2["id"], old["id"], exp["id"]} <= set(out["done"])
        assert a("GET", "/water").json()["today_ml"] == 500
        assert a("GET", "/snacks/today").json()["count"] == 1
        # The phone resends after a timeout: nothing is added twice, and it is told it can forget them.
        again = a("POST", "/widget/ticks", {"ticks": [w1, w2]}).json()
        assert again["added"] == {"water": 0, "snack": 0, "experiment": 0} and set(again["done"]) == {w1["id"], w2["id"]}
        assert a("GET", "/water").json()["today_ml"] == 500
        # With an experiment running, the tick marks today.
        assert a("POST", "/experiment", {"title": "No phone in the first hour", "target_days": 5}).status_code == 201
        assert a("POST", "/widget/ticks", {"ticks": [_tick("experiment", now)]}).json()["added"]["experiment"] == 1
        assert a("GET", "/experiment").json()["active"]["checked_today"] is True
        # Bad input is refused.
        assert a("POST", "/widget/ticks", {"ticks": [{"id": "x", "what": "water", "at": now.isoformat()}]}).status_code == 422
        assert a("POST", "/widget/ticks", {"ticks": [_tick("pizza", now)]}).status_code == 422


def test_tick_ids_are_per_user():
    with TestClient(app) as client:
        a, b = _user(client), _user(client)
        t = _tick("water", now_utc())
        assert a("POST", "/widget/ticks", {"ticks": [t]}).json()["added"]["water"] == 1
        # The same id from another account is that account's own tap: applied to B only, A unchanged.
        assert b("POST", "/widget/ticks", {"ticks": [t]}).json()["added"]["water"] == 1
        assert a("GET", "/water").json()["today_ml"] == 250 and b("GET", "/water").json()["today_ml"] == 250

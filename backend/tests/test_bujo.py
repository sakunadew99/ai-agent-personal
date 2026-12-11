"""Bullet journal: rapid-log parsing, daily / monthly / future logs, migration, and that only you can see or change your bullets."""
import uuid
from datetime import datetime, time, timedelta

from fastapi.testclient import TestClient

from app.core.clock import now_utc, zone
from app.main import app
from app.services import bujo

TZ = zone("Asia/Colombo")


def _user(client):
    email = f"bujo.{uuid.uuid4().hex[:8]}@example.com"
    r = client.post("/api/v1/auth/register", json={"email": email, "password": "Bujo-test-pass-one", "full_name": "B"})
    assert r.status_code == 201, r.text
    h = {"Authorization": f"Bearer {r.json()['access_token']}"}
    return lambda m, p, b=None: client.request(m, "/api/v1" + p, headers=h, **({"json": b} if b is not None else {}))


def test_parse_rapid_log():
    assert bujo.parse(". Pay rent") == {"kind": "task", "signifier": "none", "at": None, "text": "Pay rent"}
    assert bujo.parse("* . Submit report")["signifier"] == "priority"
    assert bujo.parse("*Submit report") == {"kind": None, "signifier": "priority", "at": None, "text": "Submit report"}
    e = bujo.parse("o 3pm Dentist")
    assert e["kind"] == "event" and e["at"] == time(15, 0) and e["text"] == "Dentist"
    assert bujo.parse("o 9.30 Standup")["at"] == time(9, 30)
    assert bujo.parse("o 2 friends visiting")["at"] is None              # a number without am/pm or minutes isn't a time
    assert bujo.parse("- felt calm after the walk")["kind"] == "note"
    assert bujo.parse("! learn Rust")["kind"] == "note" and bujo.parse("! learn Rust")["signifier"] == "idea"
    assert bujo.parse("order milk")["kind"] is None                       # "o" needs a space to be an event
    assert bujo.parse("Buy rice") == {"kind": None, "signifier": "none", "at": None, "text": "Buy rice"}


def test_daily_log_moves_and_migration():
    with TestClient(app) as client:
        a = _user(client)
        today = now_utc().astimezone(TZ).date()
        tomorrow = today + timedelta(days=1)
        t = a("POST", "/bujo/entries", {"text": "* . Submit the report"})
        assert t.status_code == 201, t.text
        task = t.json()
        assert task["kind"] == "task" and task["source"] == "task" and task["signifier"] == "priority" and task["day"] == today.isoformat()
        assert any(x["id"] == task["id"] and x["priority"] == "high" for x in a("GET", "/tasks").json())   # a normal task too
        ev = a("POST", "/bujo/entries", {"text": "o 3pm Dentist"}).json()
        note = a("POST", "/bujo/entries", {"text": "- felt calm after the walk"}).json()
        assert ev["symbol"] == "○" and ev["time"] == "15:00" and note["symbol"] == "–"
        assert a("POST", "/bujo/entries", {"text": ". "}).status_code == 422
        day = a("GET", "/bujo/day").json()
        assert [b["ref"] for b in day["bullets"]] == [task["ref"], ev["ref"], note["ref"]] and day["counts"]["open"] == 1
        # × done, reopen, strike out
        done = a("POST", "/bujo/act", {"refs": [task["ref"]], "action": "done"}).json()["bullets"][0]
        assert done["status"] == "done" and done["symbol"] == "×"
        assert a("POST", "/bujo/act", {"refs": [task["ref"]], "action": "open"}).json()["bullets"][0]["status"] == "open"
        # > to tomorrow keeps the time; never into the past; < to next month lands on the 1st
        moved = a("POST", "/bujo/act", {"refs": [task["ref"]], "action": "move", "to": tomorrow.isoformat()}).json()["bullets"][0]
        assert moved["day"] == tomorrow.isoformat() and moved["time"] == task["time"]
        assert a("POST", "/bujo/act", {"refs": [task["ref"]], "action": "move", "to": (today - timedelta(days=1)).isoformat()}).status_code == 422
        nxt = bujo.month_key(bujo.add_months(bujo.first_of(today), 1))
        later = a("POST", "/bujo/act", {"refs": [task["ref"]], "action": "move", "to": nxt}).json()["bullets"][0]
        assert later["day"] == f"{nxt}-01"
        assert a("POST", "/bujo/act", {"refs": [task["ref"]], "action": "move", "to": bujo.month_key(today)}).status_code == 422
        # Future log: a month item gets its day and becomes a real task
        fut = a("POST", "/bujo/entries", {"text": "Renew passport", "month": nxt}).json()
        assert fut["kind"] == "task" and fut["source"] == "entry" and fut["day"] is None
        months = a("GET", "/bujo/future").json()["months"]
        assert months[0]["month"] == nxt and {fut["ref"], task["ref"]} <= {i["ref"] for i in months[0]["items"]}
        real = a("POST", "/bujo/act", {"refs": [fut["ref"]], "action": "move", "to": tomorrow.isoformat()}).json()["bullets"][0]
        assert real["source"] == "task" and real["day"] == tomorrow.isoformat()
        assert a("PATCH", f"/bujo/entries/{fut['id']}", {"text": "x"}).status_code == 404       # the month item is gone
        # Migration: yesterday's open task waits for a decision
        y = datetime.combine(today - timedelta(days=1), time(10, 0), tzinfo=TZ)
        old = a("POST", "/tasks", {"title": "Call the bank", "due_at": y.isoformat()}).json()
        mig = a("GET", "/bujo/migrate").json()
        assert [x["id"] for x in mig["late"]] == [old["id"]] and mig["late"][0]["late"] is True
        assert a("GET", "/bujo/day").json()["to_migrate"] == 1
        assert a("POST", "/bujo/act", {"refs": [f"task:{old['id']}"], "action": "cancel"}).json()["bullets"][0]["status"] == "cancelled"
        assert a("GET", "/bujo/migrate").json()["late"] == []
        # Monthly log: every day, the event on its day, a habit row
        assert a("POST", "/habits", {"name": "Read 20 pages"}).status_code == 201
        mon = a("GET", "/bujo/month").json()
        assert len(mon["days"]) >= 28 and mon["is_current"]
        cell = next(d for d in mon["days"] if d["date"] == today.isoformat())
        assert cell["events"] == [{"text": "Dentist", "time": "15:00"}] and cell["notes"] == 1
        assert mon["habits"][0]["name"] == "Read 20 pages" and len(mon["habits"][0]["cells"]) == len(mon["days"])
        assert a("GET", "/bujo/month?month=2026-13").status_code == 422
        # Edit and delete an entry
        assert a("PATCH", f"/bujo/entries/{note['id']}", {"text": "felt very calm", "signifier": "idea"}).json()["signifier"] == "idea"
        assert a("DELETE", f"/bujo/entries/{note['id']}").status_code == 204


def test_bullets_are_yours_only():
    with TestClient(app) as client:
        a, b = _user(client), _user(client)
        task = a("POST", "/bujo/entries", {"text": ". Private plan"}).json()
        ev = a("POST", "/bujo/entries", {"text": "o 6pm Private dinner"}).json()
        assert b("PATCH", f"/bujo/entries/{ev['id']}", {"text": "hijack"}).status_code == 404
        assert b("DELETE", f"/bujo/entries/{ev['id']}").status_code == 404
        assert b("POST", "/bujo/act", {"refs": [task["ref"]], "action": "done"}).status_code == 404
        assert b("POST", "/bujo/act", {"refs": [ev["ref"]], "action": "cancel"}).status_code == 404
        # One foreign id in a batch: nothing changes, not even B's own bullet
        mine = b("POST", "/bujo/entries", {"text": ". B's own task"}).json()
        assert b("POST", "/bujo/act", {"refs": [mine["ref"], task["ref"]], "action": "done"}).status_code == 404
        assert b("GET", "/bujo/day").json()["bullets"][0]["status"] == "open"
        assert [x["ref"] for x in b("GET", "/bujo/day").json()["bullets"]] == [mine["ref"]]
        assert a("GET", "/bujo/day").json()["bullets"][0]["status"] == "open"
        assert all(not d["events"] for d in b("GET", "/bujo/month").json()["days"])


def test_retried_log_is_saved_once():
    with TestClient(app) as client:
        email = f"bujo.{uuid.uuid4().hex[:8]}@example.com"
        r = client.post("/api/v1/auth/register", json={"email": email, "password": "Bujo-test-pass-one", "full_name": "B"})
        h = {"Authorization": f"Bearer {r.json()['access_token']}", "Idempotency-Key": "bujo-retry-1"}
        first = client.post("/api/v1/bujo/entries", headers=h, json={"text": "o 7pm Family dinner"})
        again = client.post("/api/v1/bujo/entries", headers=h, json={"text": "o 7pm Family dinner"})
        assert first.status_code == 201 and again.json()["id"] == first.json()["id"]
        assert client.post("/api/v1/bujo/entries", headers=h, json={"text": "something else"}).status_code == 409
        day = client.get("/api/v1/bujo/day", headers=h).json()
        assert len(day["bullets"]) == 1

"""Lapse review (where / what came just before -> an if-then plan), honest lessons, filter hosts and the monthly
self-check (PPCS-6) on porn-free / no-fap goals."""
import uuid
from datetime import date, timedelta

from fastapi.testclient import TestClient

from app.core.database import SessionLocal
from app.main import app
from app.models.entities import DisciplineScore
from app.services import discipline


def _user(client):
    r = client.post("/api/v1/auth/register", json={"email": f"dr.{uuid.uuid4().hex[:8]}@example.com", "password": "Review-test-pass-one", "full_name": "R"})
    assert r.status_code == 201, r.text
    h = {"Authorization": f"Bearer {r.json()['access_token']}"}
    return lambda m, p, b=None: client.request(m, "/api/v1" + p, headers=h, **({"json": b} if b is not None else {}))


def _goal(a, kind="porn_free"):
    start = (date.today() - timedelta(days=20)).isoformat()
    return a("POST", "/discipline/goals", {"kind": kind, "started_on": start}).json()


def test_plan_ideas_fit_a_plan_and_lessons_are_honest():
    assert all(len(t) <= 68 for t in discipline.PLAN_IDEAS.values())
    assert set(discipline.CUES) <= set(discipline.PLAN_IDEAS) and set(discipline.PLACES) <= set(discipline.PLAN_IDEAS)
    assert discipline.plan_idea("late_night", "bed", "phone_in_bed")["text"].startswith("charge the phone outside")
    assert discipline.plan_idea("late_night", "bed", None)["text"] == discipline.PLAN_IDEAS["bed"]
    assert discipline.plan_idea(None, "bed", "scrolling") is None
    assert any("superpowers" in x for x in discipline.LESSONS) and any("values" in x for x in discipline.LESSONS)
    assert len(discipline.SELF_CHECK) == 6 and len(discipline.SELF_CHECK_SCALE) == 7


def test_lapse_review_suggests_a_plan_and_shows_in_patterns():
    with TestClient(app) as client:
        a = _user(client)
        ov = a("GET", "/discipline").json()
        hosts = [x["host"] for x in ov["blocking"]["dns"]]
        assert hosts[0] == "family-filter-dns.cleanbrowsing.org" and "family.cloudflare-dns.com" in hosts
        assert "bed" in ov["places"] and "phone_in_bed" in ov["cues"]
        g = _goal(a)
        r = a("POST", f"/discipline/goals/{g['id']}/checkin", {"kind": "reset", "trigger": "late_night", "place": "bed", "cue": "phone_in_bed",
                                                              "note": "Phone on the pillow"}).json()
        assert r["plan_idea"] == {"trigger": "late_night", "trigger_label": discipline.TRIGGERS["late_night"],
                                  "text": discipline.PLAN_IDEAS["phone_in_bed"]}
        ev = r["goal"]["recent"][0]
        assert ev["place"] == "bed" and ev["cue"] == "phone_in_bed"
        # Saved as the plan: the next reset with the same answers doesn't suggest it again
        a("PUT", f"/discipline/goals/{g['id']}/plans", {"plans": {"late_night": r["plan_idea"]["text"]}})
        r2 = a("POST", f"/discipline/goals/{g['id']}/checkin", {"kind": "reset", "trigger": "late_night", "place": "bed", "cue": "phone_in_bed"}).json()
        assert "plan_idea" not in r2
        pat = r2["goal"]["patterns"]
        assert pat["where"][0] == {"key": "bed", "label": "In bed", "count": 2} and pat["before"][0]["key"] == "phone_in_bed"
        assert pat["lapse_line"] == "Tough moments mostly come: in bed · after phone in bed"
        # Unknown keys are refused; old clients without the fields still work
        assert a("POST", f"/discipline/goals/{g['id']}/checkin", {"kind": "reset", "place": "roof"}).status_code == 422
        assert a("POST", f"/discipline/goals/{g['id']}/checkin", {"kind": "reset", "cue": "x"}).status_code == 422
        ok = a("POST", f"/discipline/goals/{g['id']}/checkin", {"kind": "urge", "trigger": "boredom"}).json()
        assert "plan_idea" not in ok and ok["goal"]["recent"][0]["place"] is None


def test_self_check_trend_due_and_same_day_retake():
    with TestClient(app) as client:
        a = _user(client)
        g = _goal(a)
        sc = g["self_check"]
        assert sc["due"] is True and sc["last"] is None and len(sc["questions"]) == 6 and sc["scale"][0] == "Never"
        out = a("POST", f"/discipline/goals/{g['id']}/self-check", {"answers": [5, 4, 4, 6, 5, 3]}).json()
        assert out["self_check"]["last"]["total"] == 27 and out["self_check"]["due"] is False and out["self_check"]["trend"] is None
        # Same day again: replaced, not added
        out = a("POST", f"/discipline/goals/{g['id']}/self-check", {"answers": [5, 4, 4, 6, 5, 5]}).json()
        assert out["self_check"]["last"]["total"] == 29 and len(out["self_check"]["history"]) == 1
        # An older check makes a trend, and 28 days later it's due again
        with SessionLocal() as db:
            db.add(DisciplineScore(user_id=_owner(db, out["self_check"]["last"]["id"]), goal_id=uuid.UUID(g["id"]),
                                   taken_on=date.today() - timedelta(days=30), answers=[6] * 6, total=36))
            db.commit()
        sc = a("GET", "/discipline").json()["goals"][0]["self_check"]
        assert [h["total"] for h in sc["history"]] == [36, 29] and "from 36 to 29" in sc["trend"]
        with SessionLocal() as db:
            row = db.get(DisciplineScore, uuid.UUID(sc["last"]["id"]))
            row.taken_on = date.today() - timedelta(days=28)
            db.commit()
        assert a("GET", "/discipline").json()["goals"][0]["self_check"]["due"] is True
        # Bad answers
        for bad in ([1, 2, 3, 4, 5], [1, 2, 3, 4, 5, 6, 7], [0, 1, 1, 1, 1, 1], [8, 1, 1, 1, 1, 1]):
            assert a("POST", f"/discipline/goals/{g['id']}/self-check", {"answers": bad}).status_code == 422
        # Only porn-free / no-fap goals have it
        screen = _goal(a, "screen")
        assert screen["self_check"] is None
        assert a("POST", f"/discipline/goals/{screen['id']}/self-check", {"answers": [1] * 6}).status_code == 422
        assert _goal(a, "nofap")["self_check"]["due"] is True
        # Delete one
        assert a("DELETE", f"/discipline/self-checks/{sc['last']['id']}").status_code == 204
        assert len(a("GET", "/discipline").json()["goals"][0]["self_check"]["history"]) == 1


def _owner(db, score_id):
    return db.get(DisciplineScore, uuid.UUID(score_id)).user_id


def test_only_you_see_and_change_your_self_checks():
    with TestClient(app) as client:
        a, b = _user(client), _user(client)
        g = _goal(a)
        sc = a("POST", f"/discipline/goals/{g['id']}/self-check", {"answers": [3] * 6}).json()["self_check"]
        assert b("POST", f"/discipline/goals/{g['id']}/self-check", {"answers": [1] * 6}).status_code == 404
        assert b("DELETE", f"/discipline/self-checks/{sc['last']['id']}").status_code == 404
        assert b("POST", f"/discipline/goals/{g['id']}/checkin", {"kind": "reset", "place": "bed"}).status_code == 404
        assert b("GET", "/discipline").json()["goals"] == []
        assert a("GET", "/discipline").json()["goals"][0]["self_check"]["last"]["total"] == 18

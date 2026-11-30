"""Guided routines (templates, step types, real times, fit-in-N-minutes, chat) and the life coach (journal suggestions,
how-to guides, patterns, think-it-through), with ownership on every new route."""
import json
import uuid
from datetime import datetime
from zoneinfo import ZoneInfo

from fastapi.testclient import TestClient

from app.main import app
from app.services import ai_client

TZ = ZoneInfo("Asia/Colombo")


def _user(client):
    r = client.post("/api/v1/auth/register", json={"email": f"gc.{uuid.uuid4().hex[:8]}@example.com", "password": "Guided-test-pass-1", "full_name": "G"})
    assert r.status_code == 201, r.text
    h = {"Authorization": f"Bearer {r.json()['access_token']}"}
    return lambda m, p, b=None: client.request(m, "/api/v1" + p, headers=h, **({"json": b} if b is not None else {}))


def test_templates_steps_times_fit_and_ownership():
    with TestClient(app) as client:
        a, b = _user(client), _user(client)
        keys = [t["key"] for t in a("GET", "/routines/templates").json()]
        assert {"brushing", "bath", "breakfast", "skin_am", "workout", "breathing", "wind_down"} <= set(keys)
        r = a("POST", "/routines/templates/brushing", {}).json()
        brush = r["steps"][0]
        assert brush["step_type"] == "sides" and brush["seconds"] == 150 and len(brush["zones"]) == 6 and brush["options"] == {"alternate_hand": True}
        night = a("POST", "/routines", {"name": "Night", "steps": [{"title": "Mg medicine", "essential": True}]}).json()
        assert b("POST", "/routines/templates/bath", {"routine_id": night["id"]}).status_code == 404     # not B's routine
        n2 = a("POST", "/routines/templates/bath", {"routine_id": night["id"]}).json()
        assert len(n2["steps"]) == 8 and n2["steps"][1]["step_type"] == "timer"
        # the older editor (no guided fields) keeps them
        steps = [{"id": s["id"], "title": s["title"], "essential": s["essential"]} for s in n2["steps"]]
        kept = a("PATCH", f"/routines/{night['id']}", {"steps": steps}).json()
        assert kept["steps"][4]["step_type"] == "sides" and kept["steps"][4]["zones"]
        # real times are learned
        sid = brush["id"]
        assert b("POST", f"/routines/steps/{sid}/time", {"seconds": 100}).status_code == 404
        a("POST", f"/routines/steps/{sid}/time", {"seconds": 120})
        assert a("POST", f"/routines/steps/{sid}/time", {"seconds": 180}).json()["avg_seconds"] == 150
        fit = a("GET", f"/routines/{night['id']}/fit?minutes=5").json()
        assert fit["step_ids"] and fit["fits_minutes"] <= 5 and fit["skipped"]
        assert b("GET", f"/routines/{night['id']}/fit?minutes=5").status_code == 404
        assert a("GET", "/routines/hand-today").json()["hand"] in ("other", "usual", "any")


def test_chat_adds_template_to_routine():
    with TestClient(app) as client:
        a = _user(client)
        a("POST", "/routines", {"name": "Night", "steps": [{"title": "Mg medicine"}]})
        r = a("POST", "/chat", {"message": "add brushing to my night routine"}).json()
        assert r["actions_completed"][0]["tool"] == "routine_add_template", r
        night = next(x for x in a("GET", "/routines").json() if x["name"] == "Night")
        assert any(s["step_type"] == "sides" for s in night["steps"])
        r = a("POST", "/chat", {"message": "create a bath routine"}).json()
        assert r["actions_completed"][0]["tool"] == "routine_add_template"
        assert any(x["name"] == "Bath" for x in a("GET", "/routines").json())


def test_journal_suggestions_rules_care_and_ownership():
    with TestClient(app) as client:
        a, b = _user(client), _user(client)
        day = datetime.now(TZ).date().isoformat()
        a("PUT", f"/journal/{day}", {"mood": 2, "did": "Need to call the bank about the card tomorrow. Scrolled TikTok 2 hours after lunch.",
                                     "negatives": ["Back pain from sitting all day", "Feeling tired"], "notes": "I should start learning SQL again"})
        s = a("GET", f"/lifecoach/journal/{day}").json()
        kinds = {(c["kind"], c.get("target") or c.get("template")) for c in s["suggestions"]}
        titles = " | ".join(c["title"] for c in s["suggestions"])
        assert ("task", None) in kinds and "bank" in titles.lower()
        assert ("open", "Focus") in kinds and ("open", "Sleep") in kinds and ("routine", "workout") in kinds
        assert any(c["kind"] == "habit" and "sql" in c["title"].lower() for c in s["suggestions"])
        assert b("GET", f"/lifecoach/journal/{day}").status_code == 404                    # B has no entry; can't see A's
        a("PUT", f"/journal/{day}", {"notes": "Some days I want to die"})
        care = a("GET", f"/lifecoach/journal/{day}").json()["suggestions"][0]
        assert care["kind"] == "care" and "1926" in care["why"]


def test_howto_rules_ai_save_feedback_think_and_patterns(monkeypatch):
    with TestClient(app) as client:
        a, b = _user(client), _user(client)
        g = a("POST", "/lifecoach/howto", {"title": "Call the bank about the card fee"}).json()
        assert g["source"] == "rules" and len(g["steps"]) >= 3 and g["starter"] and g["creative"]
        task = a("POST", "/tasks", {"title": "Call the bank"}).json()
        assert b("POST", "/lifecoach/howto/save", {"target": "task", "id": task["id"], "steps": g["steps"]}).status_code == 404
        a("POST", "/lifecoach/howto/save", {"target": "task", "id": task["id"], "steps": g["steps"]})
        assert "☐" in next(t for t in a("GET", "/tasks").json() if t["id"] == task["id"])["notes"]
        monkeypatch.setattr(ai_client, "ai_enabled", lambda: True)
        monkeypatch.setattr(ai_client, "cached_complete", lambda *a_, **k: json.dumps({"steps": ["Open the editor", "Write 50 words"], "minutes": 15,
                            "starter": "Open the doc", "best": "Write first, edit later", "mistakes": ["Editing while writing"], "creative": "Speak it, then type"}))
        g2 = a("POST", "/lifecoach/howto", {"title": "Write a blog post"}).json()
        assert g2["source"] == "ai" and g2["minutes"] == 15
        assert a("POST", "/lifecoach/feedback", {"useful": True, "style": "detailed"}).json()["style"] == "detailed"
        monkeypatch.setattr(ai_client, "ai_enabled", lambda: False)
        w = a("POST", "/lifecoach/think", {"problem": "I keep scrolling at night", "method": "woop"}).json()
        assert w["source"] == "rules" and w["steps"][0].startswith("Wish") and w["next_step"]
        assert "1926" in " ".join(a("POST", "/lifecoach/think", {"problem": "I want to die", "method": "whys"}).json()["steps"])
        for i in range(5):
            t = a("POST", "/tasks", {"title": f"T{i}"}).json()
            a("PATCH", f"/tasks/{t['id']}/complete")
        pats = a("GET", "/lifecoach/patterns").json()["patterns"]
        assert any(p["icon"] == "⚡" for p in pats)
        assert b("GET", "/lifecoach/patterns").json()["patterns"] == []
        assert "patterns" in a("GET", "/review/week").json()

"""German grammar check, the LanguageTool grammar second opinion on exam essays, and the learning path as roadmap steps."""
import uuid

from fastapi.testclient import TestClient

from app.main import app
from app.services import english


def _user(client):
    r = client.post("/api/v1/auth/register", json={"email": f"learn.{uuid.uuid4().hex[:8]}@example.com", "password": "Learn-test-pass-1", "full_name": "Nimal Learner"})
    assert r.status_code == 201, r.text
    h = {"Authorization": f"Bearer {r.json()['access_token']}"}
    return lambda m, p, b=None: client.request(m, "/api/v1" + p, headers=h, **({"json": b} if b is not None else {}))


def _lt(matches):
    """A fake LanguageTool answer (tests have no network)."""
    def fake(text, lang):
        fake.calls.append(lang)
        return {"matches": matches(text) if callable(matches) else matches}
    fake.calls = []
    return fake


def test_german_uses_languagetool_only(monkeypatch):
    fake = _lt(lambda t: [{"offset": t.index("habe"), "length": 4, "message": "Verbform prüfen", "replacements": [{"value": "hat"}],
                           "rule": {"category": {"name": "Grammatik"}}}])
    monkeypatch.setattr(english, "_http", fake)
    r = english.check("Er habe i gestern gearbeitet.", lang="de-DE")
    assert fake.calls == ["de-DE"] and r["deep"] is True and r["count"] == 1 and r["issues"][0]["suggestion"] == "hat"
    assert not any("capital" in i["message"] for i in r["issues"])          # English rules don't run on German
    assert r["corrected"] == "Er hat i gestern gearbeitet." and r["lang"] == "de-DE"


def test_german_without_network_says_so():
    r = english.check("Ich habe gestern gearbeitet.", lang="de-DE")         # tests block the network
    assert r["count"] == 0 and "German is checked by LanguageTool" in (r["note"] or "")


def test_english_check_route_accepts_german():
    with TestClient(app) as client:
        a = _user(client)
        assert a("POST", "/english/check", {"text": "Ich habe Hunger.", "lang": "de-DE"}).status_code == 200
        assert a("POST", "/english/check", {"text": "Bonjour", "lang": "fr-FR"}).status_code == 422
        assert client.post("/api/v1/english/check", json={"text": "hi"}).status_code == 401


def test_exam_essay_grammar_second_opinion_is_opt_in(monkeypatch):
    essay = ("Some people think that public parks is important. " * 3 + "\n\n") * 3
    fake = _lt(lambda t: [{"offset": i, "length": 9, "message": "Subject and verb do not agree.", "replacements": [{"value": "are"}],
                           "rule": {"category": {"name": "Grammar"}}} for i in range(t.index("parks is") + 6, len(t), 52)][:9])
    monkeypatch.setattr(english, "_http", fake)
    with TestClient(app) as client:
        a, b = _user(client), _user(client)
        ielts = next(p for p in a("GET", "/exams").json() if p["exam"] == "ielts")
        body = {"mode": "writing", "prompt": "Parks: agree or disagree?", "answer": essay, "task": "task2"}
        plain = a("POST", f"/exams/{ielts['id']}/feedback", body).json()
        assert "grammar" not in plain["metrics"] and fake.calls == []        # nothing sent without the switch
        out = a("POST", f"/exams/{ielts['id']}/feedback", {**body, "grammar_check": True}).json()
        g = out["metrics"]["grammar"]
        assert fake.calls == ["en-GB"] and g["count"] > 0 and g["source"] == "LanguageTool" and g["examples"][0]["suggestion"] == "are"
        assert any(t.startswith("Grammar:") for t in out["metrics"]["tips"])
        assert b("POST", f"/exams/{ielts['id']}/feedback", {**body, "grammar_check": True}).status_code == 404   # not B's plan


def test_learning_path_added_once_and_only_for_you():
    with TestClient(app) as client:
        a, b = _user(client), _user(client)
        r = a("POST", "/roadmap/learning-path").json()
        assert r["added"] == 4 and r["has_roadmap"]
        titles = [i["title"] for ph in r["phases"] for i in ph["items"]]
        assert any("CS50" in t for t in titles) and any("Karpathy" in t for t in titles) and any("Sundays" in t for t in titles)
        assert a("POST", "/roadmap/learning-path").json()["added"] == 0          # no duplicates
        assert b("GET", "/roadmap").json()["has_roadmap"] is False                # B's roadmap is untouched
        assert client.post("/api/v1/roadmap/learning-path").status_code == 401

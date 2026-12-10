"""History lists behind the new delete buttons: balance entries and exam scores (yours only), and their deletes."""
import uuid

from fastapi.testclient import TestClient

from app.main import app


def _user(client):
    r = client.post("/api/v1/auth/register", json={"email": f"hist.{uuid.uuid4().hex[:8]}@example.com", "password": "History-pass-1", "full_name": "History Test"})
    assert r.status_code == 201, r.text
    h = {"Authorization": f"Bearer {r.json()['access_token']}"}
    return lambda m, p, b=None: client.request(m, "/api/v1" + p, headers=h, **({"json": b} if b is not None else {}))


def test_balance_entries_list_and_delete_are_private():
    with TestClient(app) as client:
        a, b = _user(client), _user(client)
        area = a("GET", "/balance").json()["areas"][0]
        assert a("POST", f"/balance/areas/{area['id']}/log", {"amount": 2, "note": "evening walk"}).status_code == 201
        rows = a("GET", "/balance/entries").json()
        assert rows and rows[0]["area"] == area["name"] and rows[0]["note"] == "evening walk"
        assert b("GET", "/balance/entries").json() == []                                       # B sees none of A's
        assert b("DELETE", f"/balance/entries/{rows[0]['id']}").status_code == 404             # and can't delete them
        assert a("DELETE", f"/balance/entries/{rows[0]['id']}").status_code == 204
        assert a("GET", "/balance/entries").json() == []
        assert client.get("/api/v1/balance/entries").status_code == 401


def test_exam_scores_list_and_delete_are_private():
    with TestClient(app) as client:
        a, b = _user(client), _user(client)
        plan = next(p for p in a("GET", "/exams").json() if p["exam"] == "ielts")
        assert a("POST", f"/exams/{plan['id']}/scores", {"skill": "reading", "score": 6.5}).status_code == 201
        rows = a("GET", f"/exams/{plan['id']}/scores").json()
        assert len(rows) == 1 and rows[0]["skill"] == "reading" and float(rows[0]["score"]) == 6.5
        assert b("GET", f"/exams/{plan['id']}/scores").status_code == 404                     # not B's plan
        assert b("DELETE", f"/exams/{plan['id']}/scores/{rows[0]['id']}").status_code == 404
        assert a("DELETE", f"/exams/{plan['id']}/scores/{rows[0]['id']}").status_code == 200
        assert a("GET", f"/exams/{plan['id']}/scores").json() == []


def test_money_export_for_the_share_sheet_and_afford_are_yours_only():
    with TestClient(app) as client:
        a, b = _user(client), _user(client)
        assert a("POST", "/finance/expenses", {"amount": "650.00", "currency": "LKR", "category": "food", "description": "Lunch kottu"}).status_code in (200, 201)
        r = a("GET", "/finance/export.csv?start=2026-01-01&end=2028-12-31&as_json=true")
        assert r.status_code == 200 and r.json()["filename"].endswith(".csv") and "-650.00,LKR" in r.json()["csv"]
        other = b("GET", "/finance/export.csv?start=2026-01-01&end=2028-12-31&as_json=true").json()
        assert "-650.00" not in other["csv"]                                                   # B's export has none of A's
        plain = a("GET", "/finance/export.csv?start=2026-01-01&end=2028-12-31")
        assert plain.headers["content-type"].startswith("text/csv")                           # the website download still works
        assert isinstance(a("GET", "/money/afford?price=85000").json()["answer"], str)

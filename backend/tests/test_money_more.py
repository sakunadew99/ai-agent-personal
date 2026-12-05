"""Money group A/B: reports, CSV export, bank CSV import, bills, weekly money coach; ownership on every route."""
import uuid
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from fastapi.testclient import TestClient

from app.main import app

TZ = ZoneInfo("Asia/Colombo")
SETUP = {"salary": 100000, "payday": 25, "fixed": {"boarding": 6500}, "food_transport": 30000, "debts": [{"name": "Credit card", "balance": 40000, "min_payment": 2000}]}


def _user(client):
    r = client.post("/api/v1/auth/register", json={"email": f"mm.{uuid.uuid4().hex[:8]}@example.com", "password": "Money-more-pass-1", "full_name": "M"})
    assert r.status_code == 201, r.text
    h = {"Authorization": f"Bearer {r.json()['access_token']}"}
    return lambda m, p, b=None: client.request(m, "/api/v1" + p, headers=h, **({"json": b} if b is not None else {}))


def test_report_export_bills_and_ownership():
    with TestClient(app) as client:
        a, b = _user(client), _user(client)
        a("POST", "/money/setup", SETUP)
        now = datetime.now(TZ) - timedelta(minutes=2)
        a("POST", "/finance/expenses", {"amount": "650", "currency": "LKR", "category": "food", "notes": "Lunch", "spent_at": now.isoformat()})
        a("POST", "/finance/expenses", {"amount": "6500", "currency": "LKR", "category": "housing", "notes": "Boarding", "spent_at": now.isoformat()})
        a("POST", "/finance/expenses", {"amount": "99", "currency": "LKR", "category": "other", "notes": "=HYPERLINK(evil)", "spent_at": now.isoformat()})
        a("POST", "/finance/income", {"amount": "100000", "currency": "LKR", "source": "salary", "received_at": now.isoformat()})
        r = a("GET", "/finance/report?period=month").json()
        assert r["spent"] == 7249 and r["income"] == 100000 and r["by_category"][0]["category"] == "housing" and len(r["days"]) >= 28 and "saved" in r["summary"]
        y = a("GET", f"/finance/report?period=year&year={now.year}").json()
        assert len(y["months"]) == 12 and sum(m["spent"] for m in y["months"]) == 7249
        assert b("GET", "/finance/report?period=month").json()["spent"] == 0
        csv = a("GET", f"/finance/export.csv?start={(now - timedelta(days=1)).date()}&end={now.date()}")
        assert csv.headers["content-type"].startswith("text/csv") and "Boarding" in csv.text and "'=HYPERLINK" in csv.text
        assert "Boarding" not in b("GET", f"/finance/export.csv?start={(now - timedelta(days=1)).date()}&end={now.date()}").text
        bills = a("GET", "/finance/bills").json()
        board = next(x for x in bills["bills"] if x["name"] == "Boarding")
        card = next(x for x in bills["bills"] if x["name"] == "Credit card payment")
        assert board["paid"] and not card["paid"] and card["amount"] == 2000 and bills["unpaid"] == 2000
        assert b("GET", "/finance/bills").json()["bills"] == []


def test_bank_csv_import_preview_duplicates_confirm():
    with TestClient(app) as client:
        a, b = _user(client), _user(client)
        d = datetime.now(TZ).date()
        a("POST", "/finance/expenses", {"amount": "1250", "currency": "LKR", "category": "food", "notes": "already logged",
                                         "spent_at": datetime.combine(d, datetime.min.time(), TZ).replace(hour=12).isoformat()})
        csv = ("Bank statement\nDate,Description,Debit,Credit,Balance\n"
               f"{d.strftime('%d/%m/%Y')},KEELLS SUPER COLOMBO,\"1,250.00\",,10000\n"
               f"{d.strftime('%d/%m/%Y')},PICKME TRIP,450.00,,9550\n"
               f"{d.strftime('%d/%m/%Y')},SALARY NOVEMBER,,\"100,000.00\",109550\n"
               f"{d.strftime('%d/%m/%Y')},NETFLIX.COM,1100.00,,108450\n")
        pv = a("POST", "/finance/import/preview", {"text": csv}).json()
        cats = {r["description"]: (r["kind"], r["category"], r.get("duplicate")) for r in pv["rows"]}
        assert cats["KEELLS SUPER COLOMBO"] == ("expense", "food", True) and cats["PICKME TRIP"][1] == "transport"
        assert cats["SALARY NOVEMBER"][:2] == ("income", "salary") and cats["NETFLIX.COM"][1] == "subscriptions" and pv["duplicates"] == 1
        rows = [r for r in pv["rows"] if not r.get("duplicate")]
        out = a("POST", "/finance/import/confirm", {"rows": rows}).json()
        assert out["expense"] == 2 and out["income"] == 1
        assert b("GET", "/finance/report?period=month").json()["spent"] == 0          # nothing landed in B's account
        assert a("POST", "/finance/import/preview", {"text": "just some text\nno columns here"}).status_code == 422


def test_weekly_money_coach():
    with TestClient(app) as client:
        a = _user(client)
        assert "No spending" in a("GET", "/finance/coach").json()["lines"][0]
        a("POST", "/money/setup", SETUP)
        now = datetime.now(TZ) - timedelta(minutes=2)
        for k, amt in enumerate((1200, 900, 1500)):
            a("POST", "/finance/expenses", {"amount": str(amt), "currency": "LKR", "category": "food", "notes": f"Meal {k}", "spent_at": (now - timedelta(days=k)).isoformat()})
        c = a("GET", "/finance/coach").json()
        assert c["total"] == 3600 and any("Food was 100%" in x for x in c["lines"]) and c["tip"] and c["ai_text"] is None


def test_export_json_for_phone():
    with TestClient(app) as client:
        a = _user(client)
        d = datetime.now(TZ).date()
        r = a("GET", f"/finance/export?start={d}&end={d}").json()
        assert r["csv"].startswith("date,time,type") and r["filename"].endswith(".csv")
        assert a("GET", f"/finance/export?start={d}&end={d - timedelta(days=2)}").status_code == 422


def test_money_plan_currency_becomes_profile_currency_so_finance_summary_counts_it():
    with TestClient(app) as client:
        a = _user(client)
        a("POST", "/money/setup", {"currency": "LKR", "salary": 100000, "payday": 25})
        a("POST", "/finance/expenses", {"amount": 650, "currency": "LKR", "category": "food", "scope": "personal", "record_kind": "actual"})
        s = a("GET", "/finance/summary").json()
        assert s["currency"] == "LKR" and float(s["total_expenses"]) == 650, s

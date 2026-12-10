"""Save more on payday: commit part of future raises; the payday amount is plain maths; yours only; never moves money."""
import uuid
from datetime import date

from fastapi.testclient import TestClient

from app.main import app
from app.services import money_plan


def _user(client):
    r = client.post("/api/v1/auth/register", json={"email": f"save.{uuid.uuid4().hex[:8]}@example.com", "password": "Save-more-pass-1", "full_name": "Saver"})
    assert r.status_code == 201, r.text
    h = {"Authorization": f"Bearer {r.json()['access_token']}"}
    return lambda m, p, b=None: client.request(m, "/api/v1" + p, headers=h, **({"json": b} if b is not None else {}))


def test_next_payday_rolls_to_next_month_and_caps_at_28():
    assert money_plan._next_payday(25, date(2026, 12, 11)) == date(2026, 12, 25)
    assert money_plan._next_payday(10, date(2026, 12, 11)) == date(2027, 1, 10)
    assert money_plan._next_payday(31, date(2027, 2, 1)) == date(2027, 2, 28)
    assert money_plan._next_payday(11, date(2026, 12, 11)) == date(2026, 12, 11)


def test_save_more_counts_raise_and_extra_income_and_is_yours_only():
    with TestClient(app) as client:
        a, b = _user(client), _user(client)
        assert a("PUT", "/money/save-more", {"raise_pct": 50}).status_code == 409          # needs a salary first
        a("POST", "/money/setup", {"salary": "150000", "currency": "LKR", "payday": 25, "envelopes": False})
        v = a("PUT", "/money/save-more", {"raise_pct": 50, "start_pct": 10}).json()
        assert v["committed"] and float(v["base_salary"]) == 150000 and float(v["total"]) == 15000    # 10% of salary, no raise yet
        a("POST", "/money/setup", {"salary": "170000", "currency": "LKR", "payday": 25, "envelopes": False})   # a raise
        v = a("GET", "/money/save-more").json()
        assert float(v["raised"]) == 20000 and float(v["total"]) == 17000 + 10000                # 10% of 170k + 50% of the 20k raise
        a("POST", "/finance/income", {"amount": "180000", "currency": "LKR", "source": "salary"})
        a("POST", "/finance/income", {"amount": "20000", "currency": "LKR", "source": "other", "notes": "bonus"})
        v = a("GET", "/money/save-more").json()
        assert float(v["extra_this_month"]) == 30000 and float(v["total"]) == 17000 + 10000 + 15000   # 50% of income above salary
        assert v["message"].startswith("Payday") and "transfers" in v["note"]
        assert a("PUT", "/money/save-more", {"raise_pct": 5}).status_code == 422
        assert b("GET", "/money/save-more").json()["committed"] is False                   # B sees nothing of A's
        b("DELETE", "/money/save-more")
        assert a("GET", "/money/save-more").json()["committed"] is True                    # and can't remove A's
        assert a("DELETE", "/money/save-more").status_code == 204
        assert a("GET", "/money/save-more").json()["committed"] is False

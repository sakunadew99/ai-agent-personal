"""Sakuna HQ: scene page (public, no personal data), office data + dashboard tiles, decorations with points, themes, ownership."""
import uuid
from datetime import date

from fastapi.testclient import TestClient

from app.main import app


def _user(client):
    r = client.post("/api/v1/auth/register", json={"email": f"hq.{uuid.uuid4().hex[:8]}@example.com", "password": "Office-test-pass-1", "full_name": "Hiru Q"})
    assert r.status_code == 201, r.text
    h = {"Authorization": f"Bearer {r.json()['access_token']}"}
    return lambda m, p, b=None: client.request(m, "/api/v1" + p, headers=h, **({"json": b} if b is not None else {}))


def test_scene_page_is_static_and_pinned():
    with TestClient(app) as client:
        r = client.get("/api/v1/hq/scene")
        assert r.status_code == 200 and r.headers["content-type"].startswith("text/html")
        assert "three@0.160.0" in r.text and "hqReceive" in r.text and "@example.com" not in r.text


def test_office_data_dashboard_shop_theme_and_ownership():
    from app.core.database import SessionLocal
    from app.models.entities import PointsLedger
    with TestClient(app) as client:
        a, b = _user(client), _user(client)
        assert client.get("/api/v1/hq").status_code == 401
        from datetime import datetime, timedelta, timezone
        a("POST", "/tasks", {"title": "Write report", "due_at": (datetime.now(timezone.utc) - timedelta(minutes=1)).isoformat()})
        a("POST", "/water", {"ml": 500})
        d = a("GET", "/hq").json()
        assert d["name"] == "Hiru" and d["tasks"]["open_count"] == 1 and d["water"]["ml"] == 500
        assert d["money"]["level"]["level"] == 1 and d["theme"] == "default" and d["items"] == []
        keys = [k["key"] for k in d["kpis"]]
        assert keys == ["tasks", "water", "sleep", "habits", "money", "roadmap", "points"]
        assert b("GET", "/hq").json()["tasks"]["open_count"] == 0                      # B doesn't see A's tasks
        shop = a("GET", "/hq/shop").json()
        assert any(i["key"] == "plant" and not i["owned"] for i in shop["items"])
        assert a("POST", "/hq/buy", {"item": "plant"}).status_code == 409             # not enough points yet
        me = a("GET", "/me").json()["user"]["id"]
        with SessionLocal() as db:
            db.add(PointsLedger(user_id=uuid.UUID(me), event_type="test", ref_id="hq-seed", points=150, area="work", reason="seed", local_date=date.today()))
            db.commit()
        s = a("POST", "/hq/buy", {"item": "plant"}).json()
        assert s["balance"] == 50 and next(i for i in s["items"] if i["key"] == "plant")["owned"]
        assert a("POST", "/hq/buy", {"item": "plant"}).status_code == 409             # only once
        assert a("POST", "/hq/buy", {"item": "spaceship"}).status_code == 404
        assert a("GET", "/hq").json()["items"] == ["plant"] and b("GET", "/hq").json()["items"] == []
        assert a("PUT", "/hq/theme", {"theme": "ocean"}).json()["theme"] == "ocean"
        assert a("PUT", "/hq/theme", {"theme": "neon-pink"}).status_code == 422
        assert b("GET", "/hq").json()["theme"] == "default"


def test_office_level_by_net_worth():
    from app.services.hq import level_for
    assert level_for(0)["level"] == 1 and level_for(1500)["level"] == 2 and level_for(250_000)["level"] == 4 and level_for(2e6)["level"] == 5
    assert level_for(500)["next_at_usd"] == 1000 and level_for(2e6)["next_at_usd"] is None


def test_cc0_assets_are_served_and_nothing_else():
    with TestClient(app) as client:
        r = client.get("/api/v1/hq/assets/furniture.glb")
        assert r.status_code == 200 and r.content[:4] == b"glTF" and r.headers["access-control-allow-origin"] == "*"
        assert client.get("/api/v1/hq/assets/robot.glb").content[:4] == b"glTF"
        assert "CC0" in client.get("/api/v1/hq/assets/CREDITS.txt").text
        assert client.get("/api/v1/hq/assets/..%2Fhq_scene.html").status_code == 404
        assert client.get("/api/v1/hq/assets/secrets.env").status_code == 404


def test_avatar_colour_free_accessories_need_buying_and_ownership():
    from app.core.database import SessionLocal
    from app.models.entities import PointsLedger
    with TestClient(app) as client:
        a, b = _user(client), _user(client)
        assert client.put("/api/v1/hq/avatar", json={"color": "#2979ff", "wear": []}).status_code == 401
        assert a("GET", "/hq").json()["avatar"] == {"color": "#00c853", "wear": []}
        s = a("PUT", "/hq/avatar", {"color": "#2979ff", "wear": []}).json()
        assert s["avatar"]["color"] == "#2979ff" and "#ff6d00" in s["colors"]
        assert any(i["key"] == "av_cap" and i["kind"] == "avatar" for i in s["items"])
        assert a("PUT", "/hq/avatar", {"color": "#123456", "wear": []}).status_code == 422          # only the offered colours
        assert a("PUT", "/hq/avatar", {"color": "#2979ff", "wear": ["av_cap"]}).status_code == 409  # not bought yet
        me = a("GET", "/me").json()["user"]["id"]
        with SessionLocal() as db:
            db.add(PointsLedger(user_id=uuid.UUID(me), event_type="test", ref_id="hq-av", points=200, area="work", reason="seed", local_date=date.today()))
            db.commit()
        assert a("POST", "/hq/buy", {"item": "av_cap"}).status_code == 200
        assert a("PUT", "/hq/avatar", {"color": "#2979ff", "wear": ["av_cap", "plant"]}).status_code == 409   # decorations aren't wearable
        s = a("PUT", "/hq/avatar", {"color": "#2979ff", "wear": ["av_cap"]}).json()
        assert s["avatar"] == {"color": "#2979ff", "wear": ["av_cap"]} and a("GET", "/hq").json()["avatar"]["wear"] == ["av_cap"]
        assert b("GET", "/hq").json()["avatar"] == {"color": "#00c853", "wear": []}               # B's robot untouched
        assert b("PUT", "/hq/avatar", {"color": "#2979ff", "wear": ["av_cap"]}).status_code == 409  # B can't wear A's purchase


def test_weekly_replay_tour_uses_own_records():
    with TestClient(app) as client:
        a, b = _user(client), _user(client)
        assert client.get("/api/v1/hq/replay").status_code == 401
        cur = a("GET", "/finance/today").json()["currency"]
        a("POST", "/finance/expenses", {"amount": 650, "currency": cur, "category": "food", "scope": "personal", "record_kind": "actual"})
        r = a("GET", "/hq/replay").json()
        rooms = [s["room"] for s in r["steps"]]
        assert rooms[0] == "Today" and "Gym" in rooms and "Wealth" in rooms and "Roadmap" in rooms
        assert "650" in next(s["caption"] for s in r["steps"] if s["room"] == "Wealth")
        assert "650" not in next(s["caption"] for s in b("GET", "/hq/replay").json()["steps"] if s["room"] == "Wealth")

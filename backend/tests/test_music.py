"""Today's sounds: daily rotation, time-of-day order, Sinhala sleep affirmations at night, fresh uploads, favourites, hide."""
import uuid
from datetime import date, datetime

from fastapi.testclient import TestClient

from app.core.database import SessionLocal
from app.main import app
from app.services import brain_videos, music


def _fake_feed(cid):
    if cid == "UCqPYhcdFgrlUXiGmPRAej1w":
        raise brain_videos.FeedDown("down")
    day = date.today().isoformat()
    return [
        {"id": "AAAAAAAAAA1", "title": "Deep Sleep Piano Music 8 Hours #sleep", "channel": "X", "published": day, "short": False},
        {"id": "AAAAAAAAAA2", "title": "Deep sleep piano music 8 hours", "channel": "X", "published": day, "short": False},   # same title
        {"id": "AAAAAAAAAA3", "title": "My holiday vlog", "channel": "X", "published": day, "short": False},                 # off topic
        {"id": "AAAAAAAAAA4", "title": "Relaxing music", "channel": "X", "published": day, "short": True},                   # a Short
        {"id": "AAAAAAAAAA5", "title": "Old relaxing rain", "channel": "X", "published": "2020-01-01", "short": False},        # too old
        {"id": "AAAAAAAAAA6", "title": "උදේට අහන්න: සුභවාදී affirmations", "channel": "Y", "published": day, "short": False},
        {"id": "AAAAAAAAAA7", "title": "Gym workout music 2026 🔥", "channel": "Z", "published": day, "short": False},
    ]


def test_rotation_order_and_fresh(monkeypatch):
    monkeypatch.setattr(brain_videos, "_feed", _fake_feed)
    assert music.order_for(7)[0] == "positive" and music.order_for(14)[0] == "energy" and music.order_for(22)[0] == "sleep"
    feeds = music._feeds([c for chans in music.CHANNELS.values() for c, _ in chans])
    assert feeds["UCqPYhcdFgrlUXiGmPRAej1w"] is None
    new = music.fresh("sleep", date.today(), feeds)
    assert [x["id"] for x in new] == ["AAAAAAAAAA1"] and new[0]["title"] == "Deep Sleep Piano Music 8 Hours" and new[0]["fresh"]
    assert [x["id"] for x in music.fresh("si_affirm", date.today(), feeds)] == ["AAAAAAAAAA6"]
    assert [x["id"] for x in music.fresh("energy", date.today(), feeds)] == ["AAAAAAAAAA7"]
    a = music._rotate(list(range(10)), date(2026, 12, 11), 0)
    b = music._rotate(list(range(10)), date(2026, 12, 12), 0)
    assert a[0] != b[0] and sorted(a) == list(range(10))
    assert music.clean_title("Rain sounds | sleep #relax #calm") == "Rain sounds | sleep"


def test_today_favourites_hide_and_ownership(monkeypatch):
    monkeypatch.setattr(brain_videos, "_feed", _fake_feed)
    with TestClient(app) as client:
        assert client.get("/api/v1/music/today").status_code == 401
        hs = []
        for _ in range(2):
            r = client.post("/api/v1/auth/register", json={"email": f"mu.{uuid.uuid4().hex[:8]}@example.com", "password": "Music-pass-one", "full_name": "M"})
            hs.append({"Authorization": f"Bearer {r.json()['access_token']}"})
        a, b = hs
        v = client.get("/api/v1/music/today", headers=a).json()
        assert set(v["categories"]) == {"sleep", "positive", "energy", "si_affirm"} and v["feeds_down"] == 1
        sleep = v["categories"]["sleep"]
        assert sleep["today"]["url"].startswith("https://www.youtube.com/watch?v=") and len(sleep["more"]) == 5 and v["affirmation"]["si"]
        pick = sleep["today"]
        assert client.post("/api/v1/music/favourites", headers=a, json={"id": "bad"}).status_code == 422
        f = client.post("/api/v1/music/favourites", headers=a, json={"id": pick["id"], "title": pick["title"] + " #x", "channel": pick["channel"], "cat": "sleep"})
        assert f.status_code == 201 and f.json()["favourites"][0]["id"] == pick["id"]
        assert client.get("/api/v1/music/today", headers=b).json()["favourites"] == []                 # B doesn't see A's
        h = client.post(f"/api/v1/music/hidden/{pick['id']}", headers=a).json()
        assert h["hidden_count"] == 1
        v2 = client.get("/api/v1/music/today", headers=a).json()
        assert v2["favourites"] == [] and pick["id"] not in [x["id"] for x in [v2["categories"]["sleep"]["today"], *v2["categories"]["sleep"]["more"]]]
        assert client.get("/api/v1/music/today", headers=b).json()["categories"]["sleep"]["today"]["id"] == pick["id"]   # B unaffected
        assert client.delete("/api/v1/music/hidden", headers=a).json()["hidden_count"] == 0
        assert client.delete(f"/api/v1/music/favourites/{pick['id']}", headers=a).json()["favourites"] == []


def test_sinhala_sleep_affirmations_first_at_night(monkeypatch):
    monkeypatch.setattr(brain_videos, "_feed", _fake_feed)
    with SessionLocal() as db:
        for day in range(1, 8):
            night = music.today_view(db, uuid.uuid4(), datetime(2026, 12, day, 22, 0))
            morning = music.today_view(db, uuid.uuid4(), datetime(2026, 12, day, 7, 0))
            assert night["categories"]["si_affirm"]["today"]["tag"] == "sleep" and night["order"][0] == "sleep"
            assert morning["categories"]["si_affirm"]["today"]["tag"] != "sleep" and morning["order"][0] == "positive"
        days = {music.today_view(db, uuid.uuid4(), datetime(2026, 12, d, 9, 0))["categories"]["sleep"]["today"]["id"] for d in range(1, 8)}
        assert len(days) == 7                                         # a different sleep pick every day of the week

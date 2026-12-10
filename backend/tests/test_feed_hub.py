"""Feed Hub: Sinhala feed (approved channels, filtered), For-you page, articles-only hub, Saved / Watch later (yours only)."""
import uuid

from fastapi.testclient import TestClient

from app.main import app
from app.services import brain_videos, feed_hub


def _user(client):
    r = client.post("/api/v1/auth/register", json={"email": f"feed.{uuid.uuid4().hex[:8]}@example.com", "password": "Feed-hub-pass-1", "full_name": "Feed Test"})
    assert r.status_code == 201, r.text
    h = {"Authorization": f"Bearer {r.json()['access_token']}"}
    return lambda m, p, b=None: client.request(m, "/api/v1" + p, headers=h, **({"json": b} if b is not None else {}))


def _fake_feeds(monkeypatch):
    def fake(cid):
        if cid == "UCf5Ml7ewD6lEWEeBmOAfsXA":                              # Thitha: one good, one gossip, one Short
            return [{"id": "th1", "title": "අධික ලෙස සිතීම නවත්වන ක්‍රම 3 | Overthinking Sinhala", "channel": "Thitha", "channel_id": cid,
                     "url": "https://www.youtube.com/watch?v=th1", "thumb": "", "published": "2026-12-08", "views": 900, "short": False, "about": ""},
                    {"id": "th2", "title": "නළුවාගේ ගොසිප් කතාව", "channel": "Thitha", "channel_id": cid, "url": "https://www.youtube.com/watch?v=th2",
                     "thumb": "", "published": "2026-12-09", "views": 50, "short": False, "about": ""},
                    {"id": "th3", "title": "කෙටි වීඩියෝ #shorts", "channel": "Thitha", "channel_id": cid, "url": "https://www.youtube.com/watch?v=th3",
                     "thumb": "", "published": "2026-12-10", "views": 5, "short": True, "about": ""}]
        if cid == "UC3780MVtSV3Huj4si_CQvlQ":
            return [{"id": "bbc1", "title": "ගංවතුරේ සිර වූ පිරිස මුදා ගැනේ | BBC News සිංහල", "channel": "BBC News සිංහල", "channel_id": cid,
                     "url": "https://www.youtube.com/watch?v=bbc1", "thumb": "", "published": "2026-12-10", "views": 10, "short": True, "about": ""}]
        if cid == "UC25afovsrhvtrli23D2rkFw":
            raise brain_videos.FeedDown("down")
        return []
    monkeypatch.setattr(brain_videos, "_feed", fake)
    monkeypatch.setattr(feed_hub, "sinhala_articles", lambda limit=30: {"articles": [], "sources": [], "errors": []})   # no network in tests


def test_sinhala_feed_keeps_learning_videos_and_hides_gossip_and_shorts(monkeypatch):
    _fake_feeds(monkeypatch)
    out = feed_hub.sinhala()
    assert [v["id"] for v in out["videos"]] == ["th1"] and out["videos"][0]["category"] == "psychology" and out["videos"][0]["lang"] == "si"
    assert out["hidden_count"] == 1 and out["news"][0]["id"] == "bbc1"                  # news clips may be Shorts
    assert out["errors"] and len(out["channels"]) == 8                                  # 7 learning channels + BBC News සිංහල
    assert feed_hub.is_sinhala("තිත") and not feed_hub.is_sinhala("Overthinking")


def test_feed_routes_need_sign_in_and_today_works_offline(monkeypatch):
    _fake_feeds(monkeypatch)
    with TestClient(app) as client:
        a = _user(client)
        assert client.get("/api/v1/feed/sinhala").status_code == 401 and client.get("/api/v1/feed/today").status_code == 401
        si = a("GET", "/feed/sinhala").json()
        assert si["videos"][0]["id"] == "th1"
        t = a("GET", "/feed/today").json()
        assert t["sinhala"] and t["sinhala"][0]["id"] == "th1" and t["sinhala_news"][0]["id"] == "bbc1"
        assert t["learn"] is None and t["progress"]["minutes_week"] == 0                # tests have no internet: still a page
        assert a("GET", "/hub?kind=post").status_code == 200 and a("GET", "/hub?kind=nope").status_code == 422


def test_saved_and_watch_later_are_yours_only_and_deduped(monkeypatch):
    with TestClient(app) as client:
        a, b = _user(client), _user(client)
        body = {"url": "https://www.youtube.com/watch?v=th1", "title": "Overthinking Sinhala", "category": "psychology", "item_id": "th1"}
        first = a("POST", "/feed/saved", body).json()
        again = a("POST", "/feed/saved", body).json()
        assert first["created"] and not again["created"] and first["id"] == again["id"] and first["folder"] == "Learning · Psychology"
        later = a("POST", "/feed/saved", {**body, "later": True}).json()                 # same link: moved to Watch later
        assert later["later"] and later["folder"] == "Learning · Watch later" and later["id"] == first["id"]
        other = a("POST", "/feed/saved", {**body, "url": "https://psyche.co/guides/how-to-stop-overthinking", "title": "Psyche guide"}).json()
        mine = a("GET", "/feed/saved").json()
        assert {m["id"] for m in mine} == {first["id"], other["id"]}
        assert b("GET", "/feed/saved").json() == []                                       # B sees none of A's
        assert b("DELETE", f"/feed/saved/{first['id']}").status_code == 404                # and can't delete them
        assert a("DELETE", f"/feed/saved/{first['id']}").status_code == 204
        assert [m["id"] for m in a("GET", "/feed/saved").json()] == [other["id"]]
        assert a("POST", "/feed/saved", {**body, "url": "http://insecure.example.com/x"}).status_code == 422
        assert client.post("/api/v1/feed/saved", json=body).status_code == 401


def test_sinhala_text_news_keeps_sinhala_https_headlines_and_survives_a_dead_site(monkeypatch):
    from app.services import news
    rss = """<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel>
      <item><title>බොරැල්ලේ ගිලා බැසීමට ලක්වූ මාර්ග කොටසේ අලුත්වැඩියා ඇරඹෙයි</title><link>https://sinhala.example.lk/a1</link>
            <pubDate>Thu, 10 Dec 2026 08:00:00 +0530</pubDate></item>
      <item><title>කාටූන්</title><link>https://sinhala.example.lk/a2</link></item>
      <item><title>English only headline about roads today</title><link>https://sinhala.example.lk/a3</link></item>
      <item><title>නළුවාගේ ගොසිප් කතාව ගැන අලුත්ම තොරතුරු මෙන්න</title><link>https://sinhala.example.lk/a4</link></item>
      <item><title>ජාතික පාසල් විභාග කාලසටහන නිකුත් කෙරෙයි</title><link>http://sinhala.example.lk/a5</link></item>
    </channel></rss>""".encode()

    def fake_download(url):
        if "divaina" in url:
            raise ValueError("HTTP 503")
        return rss
    monkeypatch.setattr(news, "_download", fake_download)
    monkeypatch.setattr(feed_hub, "_si_text_cache", None)
    out = feed_hub.sinhala_articles()
    titles = [a["title"] for a in out["articles"]]
    assert titles == ["බොරැල්ලේ ගිලා බැසීමට ලක්වූ මාර්ග කොටසේ අලුත්වැඩියා ඇරඹෙයි"]   # short, English, gossip, http and repeats dropped
    assert out["articles"][0]["published"].startswith("2026-12-10") and out["errors"] == ["1 Sinhala news site(s) didn't answer right now."]

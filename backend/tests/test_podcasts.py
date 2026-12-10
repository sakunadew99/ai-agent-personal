"""Podcasts in the Feed hub: parsing (https audio only, minutes, newest first), a dead feed doesn't hide the rest, sign-in."""
import uuid

from fastapi.testclient import TestClient

from app.main import app
from app.services import news, podcasts

RSS = b"""<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd"><channel><title>Show</title>
  <item><title>Episode two &amp; more</title><link>https://show.example/ep2</link><pubDate>Thu, 10 Dec 2026 06:00:00 GMT</pubDate>
    <itunes:duration>00:06:30</itunes:duration><description>&lt;p&gt;Learn &lt;b&gt;six&lt;/b&gt; words&lt;/p&gt;</description>
    <enclosure url="http://media.example/ep2.mp3" type="audio/mpeg" length="1"/></item>
  <item><title>Video only</title><enclosure url="https://media.example/v.mp4" type="video/mp4"/></item>
  <item><title>Episode one</title><pubDate>Tue, 08 Dec 2026 06:00:00 GMT</pubDate><itunes:duration>540</itunes:duration>
    <enclosure url="https://media.example/ep1.mp3" type="audio/mpeg"/></item>
</channel></rss>"""


def test_parse_keeps_audio_episodes_with_https_and_minutes():
    eps = podcasts.parse(RSS)
    assert [e["title"] for e in eps] == ["Episode two & more", "Episode one"]
    assert eps[0]["audio"] == "https://media.example/ep2.mp3" and eps[0]["minutes"] == 6 and eps[1]["minutes"] == 9
    assert eps[0]["about"] == "Learn six words" and eps[0]["page"] == "https://show.example/ep2" and eps[1]["page"] is None


def test_latest_merges_shows_and_survives_a_dead_feed(monkeypatch):
    def fake(url, max_bytes=0):
        if "npr" in url:
            raise ValueError("HTTP 500")
        return RSS
    monkeypatch.setattr(news, "_download", fake)
    monkeypatch.setattr(podcasts, "_cache", podcasts.shared_cache.Store("podcasts-test", 60, 5))
    out = podcasts.latest("de")
    assert {e["show_id"] for e in out["episodes"]} == {"dw_slow", "slow_german"} and all(e["lang"] == "de" for e in out["episodes"])
    assert out["errors"] == ["1 podcast feed(s) didn't answer right now."]
    with TestClient(app) as client:
        assert client.get("/api/v1/feed/podcasts").status_code == 401
        r = client.post("/api/v1/auth/register", json={"email": f"pod.{uuid.uuid4().hex[:8]}@example.com", "password": "Podcast-pass-1", "full_name": "Pod"})
        h = {"Authorization": f"Bearer {r.json()['access_token']}"}
        assert client.get("/api/v1/feed/podcasts?lang=si", headers=h).json()["shows"][0]["id"] == "sbs_si"
        assert client.get("/api/v1/feed/podcasts?lang=xx", headers=h).status_code == 422

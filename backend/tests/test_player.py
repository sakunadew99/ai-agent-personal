"""Sakuna's YouTube player page: plays inside the app's viewer, holds no personal data, and its links never get stored."""
import uuid

from fastapi.testclient import TestClient
from starlette.requests import Request

from app.main import app
from app.services import player

VID = "dQw4w9WgXcQ"


def _user(client):
    email = f"player.{uuid.uuid4().hex[:8]}@example.com"
    r = client.post("/api/v1/auth/register", json={"email": email, "password": "Player-test-pass-one", "full_name": "P"})
    assert r.status_code == 201, r.text
    h = {"Authorization": f"Bearer {r.json()['access_token']}"}
    return lambda m, p, b=None: client.request(m, "/api/v1" + p, headers=h, **({"json": b} if b is not None else {}))


def _req(headers: dict) -> Request:
    return Request({"type": "http", "method": "GET", "path": "/", "headers": [(k.lower().encode(), v.encode()) for k, v in headers.items()],
                    "scheme": "http", "server": ("internal", 80), "query_string": b""})


def test_video_ids_and_links():
    for url in (f"https://www.youtube.com/watch?v={VID}", f"https://m.youtube.com/watch?feature=share&v={VID}&t=30",
                f"https://youtu.be/{VID}?si=x", f"https://www.youtube.com/shorts/{VID}", f"https://www.youtube.com/embed/{VID}",
                f"https://sakuna-api.vercel.app/api/v1/player/{VID}"):
        assert player.video_id(url) == VID, url
    assert player.video_id("https://www.youtube.com/results?search_query=kegel+exercises") is None
    assert player.video_id("https://vimeo.com/123456789") is None
    assert player.video_id(f"https://www.youtube.com/watch?v={VID}extra") is None        # not an 11-character id
    assert player.canonical(f"https://x.example/api/v1/player/{VID}") == f"https://www.youtube.com/watch?v={VID}"
    assert player.canonical("https://example.com/a") == "https://example.com/a"
    # hosted -> always https on the host the request came to; local dev keeps its scheme
    assert player.base(_req({"host": "sakuna-api.vercel.app", "x-forwarded-proto": "http"})) == "https://sakuna-api.vercel.app"
    assert player.base(_req({"host": "api.internal", "x-forwarded-host": "web.example.com"})) == "https://web.example.com"
    assert player.base(_req({"host": "localhost:8000"})) == "http://localhost:8000"
    assert player.base(_req({"host": "evil.com/<script>"})).startswith("http://internal")


def test_playable_copies_and_keeps_the_real_link():
    feed = {"pick": {"url": f"https://www.youtube.com/watch?v={VID}", "title": "A"},
            "items": [{"url": "https://www.youtube.com/results?search_query=x"}, {"url": "https://bbc.com/sinhala/1"}]}
    out = player.playable(feed, "https://api.example")
    assert out["pick"]["url"] == f"https://api.example/api/v1/player/{VID}"
    assert out["pick"]["youtube_url"] == f"https://www.youtube.com/watch?v={VID}"
    assert out["items"] == feed["items"]                                                   # search links and other sites untouched
    assert feed["pick"]["url"].startswith("https://www.youtube.com/")                      # the original (maybe cached) is unchanged


def test_player_page_is_public_and_locked_down():
    with TestClient(app) as client:
        r = client.get(f"/api/v1/player/{VID}")                                            # no login: the viewer has none
        assert r.status_code == 200 and r.headers["content-type"].startswith("text/html")
        assert f"https://www.youtube.com/embed/{VID}?" in r.text and "Sakuna player" in r.text
        csp = r.headers["content-security-policy"]
        assert "default-src 'none'" in csp and "frame-src https://www.youtube.com" in csp and "script-src" not in csp
        assert r.headers["referrer-policy"] == "strict-origin-when-cross-origin"
        for bad in ("short", f"{VID}x", "dQw4w9WgX%3C", "..%2F..%2Fetc"):
            assert client.get(f"/api/v1/player/{bad}").status_code == 404, bad


def test_videos_play_in_app_and_player_links_are_never_stored():
    with TestClient(app) as client:
        a, b = _user(client), _user(client)
        watch = f"https://www.youtube.com/watch?v={VID}"
        assert a("POST", "/media", {"url": watch, "title": "Lecture 1"}).status_code == 201
        item = a("GET", "/media").json()["items"][0]
        assert item["play_url"] == f"http://testserver/api/v1/player/{VID}" and item["url"] == item["play_url"]
        assert item["youtube_url"] == watch and item["thumb"].endswith(f"/{VID}/mqdefault.jpg")
        # The app sends the player link back (Save / add to My videos): it's stored as the YouTube link, once
        again = a("POST", "/media", {"url": item["url"], "title": "Lecture 1"})
        assert again.json()["id"] == item["id"] and len(a("GET", "/media").json()["items"]) == 1
        other = "abcDEF12345"
        saved = a("POST", "/feed/saved", {"url": f"http://testserver/api/v1/player/{other}", "title": "Talk 2", "later": True}).json()
        assert saved["url"] == f"https://www.youtube.com/watch?v={other}" and saved["created"] is True
        assert a("POST", "/feed/saved", {"url": f"https://www.youtube.com/watch?v={other}", "title": "Talk 2"}).json()["created"] is False
        listed = a("GET", "/feed/saved").json()
        assert {x["url"] for x in listed} == {f"http://testserver/api/v1/player/{other}"}
        assert {x["youtube_url"] for x in listed} == {f"https://www.youtube.com/watch?v={other}"}
        # Your videos stay yours
        assert b("GET", "/media").json()["items"] == [] and b("GET", "/feed/saved").json() == []

"""Podcasts in the Feed hub: a few checked shows (Sinhala, English and German learning, psychology, tech, news).

Public data: one shared 2-hour cache for everyone, the News reader's safe fetch (public https hosts only, 3 MB cap,
re-checked redirects) and defused XML. Episodes play in the in-app browser (no download, no new native code).
Titles and descriptions are untrusted text: shown only, never acted on.
"""
from __future__ import annotations

import re
from concurrent.futures import ThreadPoolExecutor

from app.services import news, shared_cache

# id, name, language, topic, feed. Checked 11 Dec 2026: answers without redirects, newest episode this week, https audio
# (BBC's http audio links are upgraded; BBC serves them over https too).
SHOWS: list[tuple[str, str, str, str, str]] = [
    ("sbs_si", "SBS සිංහල", "si", "news", "https://sbs-ondemand.streamguys1.com/sbs-Sinhalese/"),
    ("bbc_6min", "BBC 6 Minute English", "en", "english", "https://podcasts.files.bbci.co.uk/p02pc9tn.rss"),
    ("dw_slow", "DW Langsam gesprochene Nachrichten", "de", "german", "https://rss.dw.com/xml/DKpodcast_lgn_de"),
    ("slow_german", "Slow German", "de", "german", "https://feed.slowgerman.com/feed/mp3"),
    ("hidden_brain", "Hidden Brain", "en", "psychology", "https://feeds.simplecast.com/kwWc0lhf"),
    ("practical_ai", "Practical AI", "en", "technology", "https://feeds.transistor.fm/practical-ai-machine-learning-data-science-llm"),
    ("up_first", "Up First (NPR)", "en", "news", "https://feeds.npr.org/510318/podcast.xml"),
]
PER_SHOW = 4
MAX_FEED_BYTES = 10 * 1024 * 1024   # podcast feeds carry years of show notes (SBS Sinhala is ~7 MB)
_cache = shared_cache.Store("podcasts", 7200, 20)
_TAG = re.compile(r"<[^>]+>")


def _secs(v: str | None) -> int | None:
    v = (v or "").strip()
    if v.isdigit():
        return int(v)
    parts = [p for p in v.split(":") if p.isdigit()]
    if not parts:
        return None
    total = 0
    for p in parts:
        total = total * 60 + int(p)
    return total or None


def parse(data: bytes, limit: int = PER_SHOW) -> list[dict]:
    """Newest episodes with an audio file: title, audio (https), page, minutes, date, a short description."""
    from defusedxml.ElementTree import fromstring
    root = fromstring(data)
    local = lambda el: el.tag.rsplit("}", 1)[-1].lower()  # noqa: E731
    out = []
    for el in root.iter():
        if local(el) != "item":
            continue
        f: dict[str, str] = {}
        audio = None
        for c in el:
            name = local(c)
            if name == "enclosure" and (c.attrib.get("type", "audio").startswith("audio") or c.attrib.get("url", "").endswith(".mp3")):
                audio = audio or c.attrib.get("url")
            elif name not in f and (c.text or "").strip():
                f[name] = c.text
        title = news._clean(f.get("title"), 200)
        if not title or not audio:
            continue
        if audio.startswith("http://"):
            audio = "https://" + audio[len("http://"):]
        if not audio.startswith("https://"):
            continue
        page = (f.get("link") or "").strip()
        secs = _secs(f.get("duration"))
        when = news._date(f.get("pubdate"))
        out.append({"title": title, "audio": audio[:1000], "page": page[:1000] if page.startswith("https://") else None,
                    "minutes": round(secs / 60) if secs else None, "published": when.isoformat() if when else None,
                    "about": news._clean(_TAG.sub(" ", f.get("description") or f.get("summary") or ""), 280)})
        if len(out) >= limit:
            break
    return out


def latest(lang: str = "all") -> dict:
    hit = _cache.get("all")
    if hit is shared_cache.MISS:
        def run(show):
            sid, _n, _l, _t, url = show
            try:
                return sid, parse(news._download(url, MAX_FEED_BYTES))
            except Exception:  # noqa: BLE001 - one show down must not hide the others
                return sid, None
        with ThreadPoolExecutor(max_workers=7) as pool:
            got = dict(pool.map(run, SHOWS))
        episodes = []
        for sid, name, lng, topic, _u in SHOWS:
            for e in got.get(sid) or []:
                episodes.append({**e, "show": name, "show_id": sid, "lang": lng, "topic": topic, "kind": "podcast"})
        episodes.sort(key=lambda e: e["published"] or "", reverse=True)
        down = [sid for sid, rows in got.items() if rows is None]
        hit = {"episodes": episodes, "down": down}
        if len(down) < len(SHOWS):
            _cache.put("all", hit)
    eps = [e for e in hit["episodes"] if lang == "all" or e["lang"] == lang]
    return {"episodes": eps, "shows": [{"id": s, "name": n, "lang": lng, "topic": t} for s, n, lng, t, _u in SHOWS if lang == "all" or lng == lang],
            "errors": [f"{len(hit['down'])} podcast feed(s) didn't answer right now."] if hit["down"] else [],
            "how": "Episodes play in the in-app browser. Short ones (6-10 min) fit a walk or a bus ride."}

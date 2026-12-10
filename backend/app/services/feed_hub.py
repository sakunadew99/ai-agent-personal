"""Feed Hub: one place for videos, psychology, articles, news, Sinhala content and what you saved.

- Sinhala: the channels you approved (each checked against its public YouTube feed on 10 Dec 2026: exists, uploads in
  Sinhala, active), their latest uploads through the same learning filter as every other video (pranks, gossip,
  drama, music... hidden, plus a few Sinhala block words), tagged with the channel's topic. BBC News සිංහල feeds the
  Sinhala news row (short clips allowed there).
- Today: a daily pick, "Learn something today" (Wikipedia's featured article and On this day), the top items for you
  (the same plain For-you ranking as reels: what you like / finish / skip, your goals, freshness), three Sinhala videos
  ranked the same way, and your learning this week. No AI needed.
- Saved / Watch later: links you keep, stored as your own media items (only you see them; deleting asks first in the app).
Titles are untrusted data: shown and classified, never followed.
"""
from __future__ import annotations

import re
import uuid
import xml.etree.ElementTree as ET
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone

import httpx
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.entities import FeedEvent, MediaItem
from app.services import brain_videos, learn_feed

# Approved 10 Dec 2026 (channel id, name, topic). Checked: exists, Sinhala titles, recent uploads.
SI_CHANNELS: list[tuple[str, str, str]] = [
    ("UC25afovsrhvtrli23D2rkFw", "Adomic", "technology"),
    ("UCCz4hLV9SJMUUzZ09XBVcYg", "Mr. Dila Academy", "technology"),
    ("UCCF5Gw43fTP-hRa9Set136w", "TechTrack", "technology"),
    ("UCAryl-LLakHjD5HYugOIlfg", "Bhathiya Arthanayake – Living Yogi", "motivational"),
    ("UC5_r3qDVSRdAS0fuDN0Qnww", "Positive Sri Lanka", "motivational"),
    ("UCf5Ml7ewD6lEWEeBmOAfsXA", "Thitha (තිත)", "psychology"),
    ("UCwf9kRSkencdPNMcN-nBR8g", "මනැස – Manesa", "psychology"),
]
SI_NEWS: list[tuple[str, str]] = [("UC3780MVtSV3Huj4si_CQvlQ", "BBC News සිංහල")]
# Sinhala text news (RSS), checked 11 Dec 2026: https, answers the app's reader without redirects, recent, 100% Sinhala titles.
SI_TEXT_NEWS: list[tuple[str, str]] = [
    ("BBC සිංහල", "https://feeds.bbci.co.uk/sinhala/rss.xml"),
    ("Ada Derana සිංහල", "https://sinhala.adaderana.lk/rss.xml"),
    ("දිනමිණ", "https://www.dinamina.lk/feed/"),
    ("දිවයින", "https://www.divaina.lk/feed"),
]
# Sinhala words for things the learning filter hides (the English rules can't read Sinhala titles).
SI_BLOCK = {"ගොසිප්": "gossip", "ප්‍රැන්ක්": "prank", "ප්රැන්ක්": "prank", "විහිළු": "comedy", "ටෙලිනාට්‍ය": "teledrama", "සින්දු": "music", "ගීතය": "music"}
SINHALA = re.compile(r"[඀-෿]")
SAVED_FOLDER = "Learning · Saved"
LATER_FOLDER = "Learning · Watch later"


def is_sinhala(text: str) -> bool:
    return bool(SINHALA.search(text or ""))


def _fetch_all(channels: list[str]) -> dict[str, list[dict] | None]:
    def run(cid: str):
        try:
            return cid, brain_videos._feed(cid)
        except (httpx.HTTPError, ET.ParseError, brain_videos.FeedDown):
            return cid, None
    with ThreadPoolExecutor(max_workers=8) as pool:
        return dict(pool.map(run, channels))


def blocked_why(title: str, about: str = "") -> str | None:
    c = learn_feed.classify(title, about)
    if c["blocked"]:
        return c["why"]
    for word, why in SI_BLOCK.items():
        if word in title:
            return f"Hidden: {why}"
    return None


_si_text_cache = None


def sinhala_articles(limit: int = 30) -> dict:
    """Latest Sinhala text news from SI_TEXT_NEWS (public data: shared 30-minute cache, safe fetch, defused XML).
    Headlines are untrusted text: shown as plain titles and links only, never acted on."""
    global _si_text_cache
    from app.services import news, shared_cache
    if _si_text_cache is None:
        _si_text_cache = shared_cache.Store("si_text", 1800, 10)
    hit = _si_text_cache.get("all")
    if hit is not shared_cache.MISS:
        return hit

    def run(src: tuple[str, str]):
        name, url = src
        try:
            return name, news.parse_feed(news._download(url))
        except Exception:  # noqa: BLE001 - one feed down must not hide the others
            return name, None
    with ThreadPoolExecutor(max_workers=4) as pool:
        got = dict(pool.map(run, SI_TEXT_NEWS))
    items, seen = [], set()
    for name, rows in got.items():
        for r in rows or []:
            title, url = r["title"].strip(), r["url"]
            key = re.sub(r"\W+", "", title)[:60]
            if len(title) < 15 or not is_sinhala(title) or not url.startswith("https://") or key in seen or blocked_why(title):
                continue
            seen.add(key)
            items.append({"title": title, "url": url, "source": name, "excerpt": r.get("excerpt") or "",
                          "published": r["published_at"].isoformat() if r.get("published_at") else None, "lang": "si", "kind": "article"})
    items.sort(key=lambda x: x["published"] or "", reverse=True)
    down = [n for n, rows in got.items() if rows is None]
    out = {"articles": items[:limit], "sources": [n for n, _u in SI_TEXT_NEWS],
           "errors": [f"{len(down)} Sinhala news site(s) didn't answer right now."] if down else []}
    if len(down) < len(SI_TEXT_NEWS):
        _si_text_cache.put("all", out)
    return out


def sinhala() -> dict:
    """Latest learning videos from the approved Sinhala channels, BBC News සිංහල clips and Sinhala text news."""
    feeds = _fetch_all([c for c, _n, _t in SI_CHANNELS] + [c for c, _n in SI_NEWS])
    topic = {cid: t for cid, _n, t in SI_CHANNELS}
    videos, hidden, down = [], 0, 0
    for cid, _name, _t in SI_CHANNELS:
        items = feeds.get(cid)
        if items is None:
            down += 1
            continue
        for v in items:
            if v["short"]:
                continue
            if blocked_why(v["title"], v.get("about", "")):
                hidden += 1
                continue
            videos.append({**v, "kind": "youtube", "category": topic[cid], "lang": "si", "why": "Approved Sinhala channel",
                           "embed": f"https://www.youtube.com/embed/{v['id']}"})
    news = []
    for cid, _name in SI_NEWS:
        for v in feeds.get(cid) or []:
            if not blocked_why(v["title"]):
                news.append({**v, "kind": "youtube", "category": None, "lang": "si"})
    videos.sort(key=lambda v: v.get("published") or "", reverse=True)
    news.sort(key=lambda v: v.get("published") or "", reverse=True)
    text = sinhala_articles()
    return {"videos": videos, "news": news[:10], "articles": text["articles"], "article_sources": text["sources"], "hidden_count": hidden,
            "counts": dict(Counter(v["category"] for v in videos)), "categories": learn_feed.CATS,
            "channels": [{"channel_id": c, "name": n, "category": t} for c, n, t in SI_CHANNELS] + [{"channel_id": c, "name": n, "category": "news"} for c, n in SI_NEWS],
            "errors": ([f"{down} Sinhala channel feed(s) didn't answer right now."] if down else []) + text["errors"]}


def progress(db: Session, user_id) -> dict:
    """This week's learning from the feed: minutes by topic, things finished, days you learned."""
    since = datetime.now(timezone.utc) - timedelta(days=7)
    rows = db.scalars(select(FeedEvent).where(FeedEvent.user_id == user_id, FeedEvent.created_at >= since)).all()
    mins: Counter = Counter()
    days, done = set(), 0
    for e in rows:
        if e.action == "view":
            mins[e.category or "other"] += (e.seconds or 0) / 60
        if e.action in ("view", "complete", "like", "save"):
            at = e.created_at if e.created_at.tzinfo else e.created_at.replace(tzinfo=timezone.utc)
            days.add(at.date())
        if e.action == "complete" or (e.action == "view" and (e.seconds or 0) >= 60):
            done += 1
    return {"minutes_week": round(sum(mins.values())), "by_category": {k: round(v) for k, v in mins.items() if round(v)},
            "finished_week": done, "days_week": len(days)}


def today(db: Session, user_id, channels: list[str], day: date) -> dict:
    """The For-you page: daily pick, learn-something-today, top items, Sinhala picks, this week's progress."""
    from app.services import learn_radar, reels
    hub = reels.hub(db, user_id, channels, day, None, set(), 12)
    vids = [v for v in hub["reels"] if v.get("kind") == "youtube"]
    pick = vids[day.toordinal() % min(3, len(vids))] if vids else None          # steady for the day, from your top 3
    si = sinhala()
    si_top = reels.rank(db, user_id, si["videos"], day, 3) if si["videos"] else []
    try:
        learn = learn_radar.today_fact(day)
    except Exception:  # noqa: BLE001 - Wikipedia being down never breaks the page
        learn = None
    return {"pick": pick, "learn": learn, "top": [i for i in hub["items"] if not pick or i["id"] != pick["id"]][:8],
            "sinhala": si_top, "sinhala_news": si["news"][:3], "progress": progress(db, user_id),
            "errors": hub["errors"] + si["errors"], "categories": learn_feed.CATS}


# ---------------------------------------------------------------- saved / watch later (your own records)

def _platform(url: str) -> str:
    return learn_feed.platform_of(url) or "Link"


def save(db: Session, user_id, url: str, title: str, category: str | None, later: bool, item_id: str | None = None,
         channel_id: str | None = None) -> dict:
    url = (url or "").strip()
    if not url.lower().startswith("https://"):
        raise HTTPException(422, "Only https:// links can be saved")
    folder = LATER_FOLDER if later else learn_feed.FOLDER.get(category or "", SAVED_FOLDER)
    # One link is one item (a link is unique per user): saving again moves it between Watch later and Saved.
    row = db.scalar(select(MediaItem).where(MediaItem.user_id == user_id, MediaItem.url == url[:600]))
    created = row is None
    if row is not None and row.folder.startswith("Learning") and row.folder != folder:
        row.folder = folder
        db.flush()
    if row is None:
        plat = _platform(url)
        row = MediaItem(user_id=user_id, title=(title or url).strip()[:200], url=url[:600], provider="youtube" if plat == "YouTube" else "web", folder=folder)
        db.add(row)
        if item_id:                                    # also teaches the For-you ranking that you liked it
            db.add(FeedEvent(user_id=user_id, video_id=str(item_id)[:40], channel_id=(channel_id or None) and str(channel_id)[:40],
                             category=category if category in learn_feed.CATS else None, title=(title or "")[:200] or None, action="save", seconds=0))
        db.flush()
    return {**out(row), "created": created}


def out(r: MediaItem) -> dict:
    cat = next((k for k, v in learn_feed.FOLDER.items() if v == r.folder), None)
    return {"id": r.id, "title": r.title, "url": r.url, "folder": r.folder, "later": r.folder == LATER_FOLDER, "category": cat,
            "platform": _platform(r.url), "lang": "si" if is_sinhala(r.title) else "en", "created_at": r.created_at}


def saved_list(db: Session, user_id) -> list[dict]:
    rows = db.scalars(select(MediaItem).where(MediaItem.user_id == user_id, MediaItem.folder.like("Learning%"))
                      .order_by(MediaItem.created_at.desc()).limit(200)).all()
    return [out(r) for r in rows]


def remove(db: Session, user_id, item_id: uuid.UUID) -> None:
    row = db.scalar(select(MediaItem).where(MediaItem.id == item_id, MediaItem.user_id == user_id, MediaItem.folder.like("Learning%")))
    if row is None:
        raise HTTPException(404, "Saved item not found")
    db.delete(row)

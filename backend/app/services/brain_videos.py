"""Brain gym (BrainGymmer games, free game sites, body-to-brain exercises) and Watch (YouTube channel feeds).

Games open on their own sites; Sakuna only links to them and logs "I played" as a habit (so streaks and points work).
Body exercises are plain guides with a timer; their video buttons open a YouTube search (no fixed video picked for you).
Videos come from YouTube's public per-channel RSS feeds (no API key), cached 6 hours. Titles are untrusted data.
"""
from __future__ import annotations

import re
import time
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from urllib.parse import quote_plus

import httpx
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.entities import Habit, HabitLog
from app.services import shared_cache

USER_AGENT = "Mozilla/5.0 (Sakuna personal app; one user, cached)"
BG = "https://www.braingymmer.com/en/brain-games"

GAMES: list[tuple[str, str, str]] = [  # slug, name, skill (as BrainGymmer groups them)
    ("flip", "Flip", "Concentration"), ("post", "Post", "Concentration"), ("fin", "Fin", "Concentration"), ("shopshift", "ShopShift", "Concentration"),
    ("brainfreeze", "Brainfreeze", "Concentration"), ("bunny", "Bunny", "Concentration"),
    ("dolly", "Dolly", "Logic"), ("mastermind", "Mastermind", "Logic"), ("patterned_logic", "Patterned Logic", "Logic"),
    ("out_of_order", "Out of order", "Logic"), ("square_logic", "Square logic", "Logic"),
    ("digit", "Digit", "Memory"), ("pengo", "Pengo", "Memory"), ("mentile", "Mentile", "Memory"), ("moving_memory", "Moving Memory", "Memory"),
    ("n_back", "N Back", "Memory"), ("barista", "Barista", "Memory"), ("formix", "Formix", "Memory"), ("code", "Code", "Memory"), ("multi_memory", "Multi Memory", "Memory"),
    ("bubl", "Bubl", "Speed"), ("operator", "Operator", "Speed"), ("wordbird", "Wordbird", "Speed"), ("scale", "Scale", "Speed"),
    ("line_it_up", "Line it up", "Speed"), ("sliding_search", "Sliding Search", "Speed"),
    ("pattern_matrix", "Pattern Matrix", "Perception"), ("fuzzle", "Fuzzle", "Perception"), ("bait", "Bait", "Perception"), ("birdz", "Birdz", "Perception"),
    ("drumsolo", "Drumsolo", "Perception"), ("totem", "Totem", "Perception"), ("trail", "Trail", "Perception"),
]
SKILLS = {"Memory": ("🧠", "Remember more: names, numbers, vocabulary"), "Concentration": ("🎯", "Stay on one thing longer"),
          "Logic": ("🧩", "Plan and solve problems"), "Speed": ("⚡", "Think and react faster"), "Perception": ("👁", "Notice details and patterns")}
HABIT_NAME = "Brain games"

# Free games with no account and no paid tier. Linked only: the site refuses automated reading, so Sakuna doesn't list
# or copy its games; the page opens in the in-app browser and you pick a game there.
FREE_SITES: list[dict] = [
    {"name": "Memory games · ImproveMemory.org", "icon": "🆓", "url": "https://www.improvememory.org/brain-games/memory-games/",
     "note": "Free memory games that play in the browser. Opens their page; pick any game there."},
]


def youtube_search(q: str) -> str:
    return "https://www.youtube.com/results?search_query=" + quote_plus(q)


# Body -> brain: simple coordination, balance and breathing drills. secs = time in the guided routine (0 = a daily habit).
BODY: list[dict] = [
    {"id": "cross_crawl", "name": "Cross crawl", "icon": "🚶", "secs": 60, "why": "Left-right coordination; a quick wake-up for body and brain.",
     "steps": ["Stand tall.", "Lift your right knee and touch it with your left hand (or elbow).", "Then your left knee with your right hand.",
               "Keep a steady rhythm for a minute; slow down if you lose balance."], "q": "cross crawl exercise"},
    {"id": "lazy_eights", "name": "Lazy 8s", "icon": "♾️", "secs": 60, "why": "Eye tracking and hand-eye coordination.",
     "steps": ["Hold a thumb up at arm's length, at eye level.", "Draw a big sideways 8 (∞) in the air: up through the middle, then round to the left.",
               "Follow your thumb with your eyes only; keep your head still.", "3 times with each hand, then with both hands together."], "q": "lazy 8 brain gym exercise"},
    {"id": "finger_taps", "name": "Finger taps", "icon": "🖐", "secs": 45, "why": "Fine motor control and sequencing.",
     "steps": ["Touch your thumb to each finger in turn: index, middle, ring, little, and back.", "Both hands at the same time.",
               "Speed up. Harder: one hand goes forward while the other goes backward."], "q": "finger opposition exercise brain"},
    {"id": "ear_nose", "name": "Ear-nose switch", "icon": "👃", "secs": 30, "why": "Coordination and quick switching (harder than it looks).",
     "steps": ["Left hand holds your nose; right hand holds your left ear.", "Clap once.", "Switch: right hand to your nose, left hand to your right ear.",
               "Keep going and get faster."], "q": "nose ear switch brain exercise"},
    {"id": "balance", "name": "One-leg balance", "icon": "🦩", "secs": 60, "why": "Balance and focus.",
     "steps": ["Stand on your right leg next to a wall or chair.", "Hold 30 seconds, then switch legs.",
               "Harder: turn your head slowly left and right, or close your eyes (only next to support)."], "q": "single leg balance exercise beginners"},
    {"id": "hook_ups", "name": "Hook-ups (calm breathing)", "icon": "🤞", "secs": 45, "why": "Calms you down before study, an exam or sleep.",
     "steps": ["Cross your left ankle over the right.", "Arms out, cross the left wrist over the right, interlace your fingers and fold your hands in to your chest.",
               "Breathe slowly: in through the nose with the tongue on the roof of your mouth, out through the mouth.",
               "At the end, uncross and touch your fingertips together for a few breaths."], "q": "hook ups brain gym exercise"},
    {"id": "double_doodle", "name": "Double doodle", "icon": "✍️", "secs": 0, "why": "Both hands at once: the two sides working together.",
     "steps": ["A pen in each hand (or draw in the air).", "Draw mirror shapes at the same time: circles, squares, hearts, your name.", "Start big and slow."],
     "q": "double doodle exercise both hands"},
    {"id": "brain_buttons", "name": "Brain buttons", "icon": "🔘", "secs": 0, "why": "A quick reset when you feel foggy.",
     "steps": ["One hand on your navel.", "With the other hand, rub the soft spots just below your collarbone, either side of the breastbone.",
               "Move your eyes slowly left and right while you rub. 30 seconds, then switch hands."], "q": "brain buttons exercise"},
    {"id": "juggle", "name": "Two-ball juggling", "icon": "🤹", "secs": 0, "why": "Learning a new movement skill trains coordination and attention.",
     "steps": ["One ball first: toss it from hand to hand in an arc at eye height.", "Two balls: toss the first; when it peaks, toss the second under it; catch both.",
               "Rolled-up socks work too. 2-3 minutes a day."], "q": "how to juggle 2 balls beginner"},
    {"id": "cardio", "name": "3-minute heart-rate boost", "icon": "🏃", "secs": 0, "why": "Getting your heart rate up is one of the best-supported ways to feel sharper.",
     "steps": ["30 s jumping jacks, 30 s marching on the spot; repeat 3 times.", "Shared room or upstairs neighbours: march quietly instead of jumping."],
     "q": "3 minute cardio workout no jumping"},
    {"id": "other_hand", "name": "Other-hand day", "icon": "🔁", "secs": 0, "why": "Everyday tasks with your other hand make your brain pay attention.",
     "steps": ["Brush your teeth, open doors or use your phone with your other hand today.", "It feels hard: that's the point."], "q": "non dominant hand brain exercise"},
]
ROUTINE = ["cross_crawl", "lazy_eights", "finger_taps", "ear_nose", "balance", "hook_ups"]   # 5 minutes

# Memory techniques and focus drills, same shape. "drill" = a built-in scored mini game in the app (plain code, no site).
MEMORY: list[dict] = [
    {"id": "story_list", "name": "Shopping-list story", "icon": "📖", "secs": 90, "why": "Linking words into a story makes lists stick (the link method).",
     "steps": ["Take 10 words: a shopping list or today's vocabulary.", "Link them into one silly, moving story: the milk rides a bus to the eggs' party...",
               "Close your eyes and tell the story; list the words.", "Check which ones you missed and make those parts sillier."], "q": "link method memory story technique"},
    {"id": "memory_palace", "name": "Memory palace", "icon": "🏛", "secs": 120, "why": "Places you know well become hooks for things you need to remember.",
     "steps": ["Pick 5 places in your room, in order: door, bed, table, window, mirror.", "Take 10 things to remember and put 2 at each place as a vivid, silly picture.",
               "Walk through the places in your mind and name each item.", "Check. Tomorrow, recall them again without looking."], "q": "memory palace technique for beginners"},
    {"id": "active_recall", "name": "Active recall", "icon": "📝", "secs": 90, "why": "Pulling facts out of your head beats re-reading (great for IELTS and German words).",
     "steps": ["Read one page of notes: IELTS words, German grammar, a lecture.", "Close it. Write or say everything you remember.",
               "Open and check; mark what you missed.", "Tomorrow, recall again: the misses first."], "q": "active recall study technique"},
    {"id": "chunking", "name": "Chunking (number drill)", "icon": "🔢", "secs": 0, "drill": "chunk", "why": "Grouping digits lets you hold far more in mind.",
     "steps": ["A long number appears in groups of 3 for a few seconds.", "Say the groups in rhythm, like a phone number.", "Type it back. Each success adds 2 digits."],
     "q": "chunking memory technique"},
    {"id": "walk_back", "name": "Recall walk-back (tonight)", "icon": "🌙", "secs": 0, "why": "Replaying your day trains memory for events and details.",
     "steps": ["In bed tonight, replay your day backwards: last thing first, back to waking up.", "Add details: what you ate, who you talked to, what you learned.",
               "Stuck on a part? Skip it and keep going."], "q": "recall your day backwards memory exercise"},
    {"id": "name_face", "name": "Name-face practice", "icon": "🙂", "secs": 0, "why": "Remember people's names (useful at work and interviews).",
     "steps": ["When you meet someone, say the name back: \"Nice to meet you, Nimal.\"", "Link the name to a picture on their face (Nimal -> a 'nimble' acrobat).",
               "Use the name once more before you leave; review new names at night."], "q": "how to remember names and faces"},
]
MEMORY_ROUTINE = ["story_list", "memory_palace", "active_recall"]   # 5 minutes

FOCUS: list[dict] = [
    {"id": "breath_count", "name": "Breath counting", "icon": "🌬", "secs": 90, "why": "Trains you to notice a wandering mind and come back.",
     "steps": ["Sit comfortably and breathe normally.", "Count each out-breath: 1 ... 10, then start again at 1.",
               "Mind wandered or you passed 10? No problem: back to 1.", "Aim to start over fewer times each week."], "q": "breath counting meditation"},
    {"id": "senses_54321", "name": "5-4-3-2-1 senses", "icon": "🖐", "secs": 60, "why": "Pulls your attention into the present when you're scattered or anxious.",
     "steps": ["Name 5 things you can see.", "4 things you can hear.", "3 things you can touch (feel them).", "2 things you can smell.", "1 thing you can taste."],
     "q": "5 4 3 2 1 grounding technique"},
    {"id": "gazing", "name": "Dot gazing", "icon": "⚫", "secs": 90, "why": "Holding your eyes on one point steadies attention.",
     "steps": ["Draw a dot on paper and put it at eye level, about an arm's length away.", "Look softly at the dot for 60-90 seconds.",
               "Close your eyes and hold the picture in your mind as long as it stays.", "A candle works too: 1 m away, never left burning."],
     "q": "trataka gazing exercise for beginners"},
    {"id": "schulte", "name": "Schulte table (drill)", "icon": "🔢", "secs": 0, "drill": "schulte", "why": "Widens your visual attention and speeds up scanning.",
     "steps": ["A 5x5 grid with the numbers 1-25 in random places.", "Look at the centre and tap 1, 2, 3 ... 25 in order.", "Beat your best time."],
     "q": "schulte table training"},
    {"id": "stroop", "name": "Stroop colours (drill)", "icon": "🎨", "secs": 0, "drill": "stroop", "why": "Trains focus against distraction: the word pulls you one way, the colour another.",
     "steps": ["Colour words appear in a different ink colour (RED written in blue).", "Tap the INK colour, not the word.", "20 rounds: fast and right."],
     "q": "stroop effect test explained"},
    {"id": "single_task", "name": "Single-task sprint (10 min)", "icon": "⏳", "secs": 0, "why": "One thing at a time: the habit behind deep work.",
     "steps": ["Pick one task. Phone face down, other tabs closed.", "Start a 10-minute timer (the Focus tab works) and do only that task.",
               "A distraction pops up? Write it on paper and go back.", "Next time try 15 minutes."], "q": "single tasking focus technique"},
]
FOCUS.insert(0, {"id": "cyclic_sighing", "name": "Cyclic sighing (5 min, guided)", "icon": "😮‍💨", "secs": 0, "drill": "sighing",
                  "why": "5 minutes a day lifted mood more than mindfulness meditation in a one-month trial (Stanford, 2023).",
                  "steps": ["Breathe in through the nose until your lungs feel full.", "Take a second short inhale on top to fill them completely.",
                            "Breathe out slowly through the mouth, as long as you can.", "Repeat for 5 minutes; the guide shows when to breathe."],
                  "q": "cyclic sighing breathing exercise"})
FOCUS_ROUTINE = ["breath_count", "senses_54321", "gazing"]   # 4 minutes
BODY_NOTE = ("Simple coordination, balance and breathing drills. Big \"brain gym\" claims aren't well proven, but moving, "
             "balancing and slow breathing are good for you anyway. Video buttons open a YouTube search: pick a clear one.")


def game_out(slug: str, name: str, skill: str) -> dict:
    return {"slug": slug, "name": name, "skill": skill, "icon": SKILLS[skill][0], "url": f"{BG}/{slug}/play/"}


def todays_workout(day: date) -> list[dict]:
    """One game per skill, rotating by date, so every day is a new 5-game workout."""
    out = []
    for i, skill in enumerate(SKILLS):
        pool = [g for g in GAMES if g[2] == skill]
        out.append(game_out(*pool[(day.toordinal() + i) % len(pool)]))
    return out


def _habit(db: Session, user_id, create: bool) -> Habit | None:
    h = db.scalar(select(Habit).where(Habit.user_id == user_id, Habit.name == HABIT_NAME))
    if h is None and create:
        h = Habit(user_id=user_id, name=HABIT_NAME, schedule="daily", kind="build", icon="🧠", target_per_week=5)
        db.add(h); db.flush()
    elif h is not None and not h.active and create:
        h.active = True
    return h


def brain_view(db: Session, user_id, today: date) -> dict:
    h = _habit(db, user_id, create=False)
    days: set[date] = set()
    if h:
        days = set(db.scalars(select(HabitLog.logged_on).where(HabitLog.habit_id == h.id, HabitLog.completed.is_(True), HabitLog.logged_on >= today - timedelta(days=60))).all())
    streak, d = 0, today if today in days else today - timedelta(days=1)
    while d in days:
        streak += 1
        d -= timedelta(days=1)
    monday = today - timedelta(days=today.weekday())
    return {
        "skills": [{"skill": k, "icon": v[0], "why": v[1], "games": [game_out(*g) for g in GAMES if g[2] == k]} for k, v in SKILLS.items()],
        "workout": todays_workout(today), "played_today": today in days, "streak": streak,
        "week": [(monday + timedelta(days=i)) in days for i in range(7)], "days_30": sum(1 for x in days if x > today - timedelta(days=30)),
        "source": "Games by BrainGymmer (braingymmer.com). They open on their site; some games need a free account.",
        "free_sites": FREE_SITES,
        "body": [_exercise(b) for b in BODY],
        "routine": ROUTINE, "routine_secs": sum(b["secs"] for b in BODY if b["id"] in ROUTINE), "body_note": BODY_NOTE,
        "sets": [_set("body", "🤸", "Body → brain", "Coordination, balance and calm breathing. Good after waking up or before study.", BODY, ROUTINE, BODY_NOTE),
                 _set("memory", "🧠", "Memory", "Techniques memory champions use. Use them on your IELTS and German words.", MEMORY, MEMORY_ROUTINE,
                      "Memory improves most when you use these on real things you need to learn."),
                 _set("focus", "🎯", "Focus", "Short attention drills: notice a wandering mind and bring it back.", FOCUS, FOCUS_ROUTINE,
                      "Little and often works best: a few minutes most days.")],
    }


def _exercise(x: dict) -> dict:
    return {**{k: v for k, v in x.items() if k != "q"}, "video": youtube_search(x["q"])}


def _set(key: str, icon: str, title: str, intro: str, items: list[dict], routine: list[str], note: str) -> dict:
    """One exercise set for the app: guides + video searches, its guided routine and the built-in drills."""
    return {"key": key, "icon": icon, "title": title, "intro": intro, "exercises": [_exercise(x) for x in items], "routine": routine,
            "routine_secs": sum(x["secs"] for x in items if x["id"] in routine), "note": note}


def played(db: Session, user_id, today: date) -> dict:
    h = _habit(db, user_id, create=True)
    exists = db.scalar(select(HabitLog).where(HabitLog.habit_id == h.id, HabitLog.logged_on == today))
    if exists is None or not exists.completed:
        if exists is None:
            db.add(HabitLog(habit_id=h.id, user_id=user_id, logged_on=today, completed=True))
        else:
            exists.completed = True
        db.flush()
        from app.services import game
        game.on_habit_logged(db, h, today)
    return brain_view(db, user_id, today)


# ---------- Watch: YouTube channel feeds ----------

CHANNELS: list[tuple[str, str, str]] = [  # channel id, name, shelf
    ("UCsBjURrPoezykLs9EqgamOA", "Fireship", "tech"), ("UCZgt6AzoyjslHTC9dz0UoTw", "ByteByteGo", "tech"),
    ("UC8butISFwT-Wl7EV0hUK0BQ", "freeCodeCamp", "tech"), ("UCdngmbVKX1Tgre699-XLlUA", "TechWorld with Nana", "tech"),
    ("UC9x0AN7BWHpCDHSm9NiJFJQ", "NetworkChuck", "tech"), ("UC9-y-6csu5WGm29I7JiwpnA", "Computerphile", "tech"),
    ("UCbfYPyITQ-7l4upoX8nvctg", "Two Minute Papers", "ai"), ("UCXUPKJO5MZQN11PqgIvyuvQ", "Andrej Karpathy", "ai"),
    ("UCYO_jab_esuFRV4b17AJtAw", "3Blue1Brown", "ai"),
    ("UCAuUUnT6oDeKwE6v1NGQxug", "TED", "motivation"), ("UCoOae5nYA7VqaXzerajD0lg", "Ali Abdaal", "motivation"),
    ("UCJ24N4O0bP7LGLBDvye7oCA", "Matt D'Avella", "motivation"), ("UCvQECJukTDE2i6aCoMnS-Vg", "Big Think", "motivation"),
    ("UC2D2CMWXMOVWx7giW1n3LIg", "Huberman Lab", "motivation"),
]
SHELVES = {"tech": "💻 Technology", "ai": "🤖 AI & science", "motivation": "🔥 Motivation & growth", "german": "🇩🇪 German", "mine": "⭐ Your channels"}
TTL = 6 * 3600
_cache = shared_cache.Store("yt", TTL, max_items=200)   # channel feeds (public), shared across serverless instances
_down: dict[str, float] = {}                             # feeds that just failed: not asked again for 10 minutes
NS = {"a": "http://www.w3.org/2005/Atom", "yt": "http://www.youtube.com/xml/schemas/2015", "media": "http://search.yahoo.com/mrss/"}


def _fetch(url: str) -> str:
    """One GET (tests replace this)."""
    with httpx.Client(timeout=20, follow_redirects=True, headers={"User-Agent": USER_AGENT, "Accept-Language": "en"}) as client:
        r = client.get(url)
        r.raise_for_status()
        return r.text


def clear_cache() -> None:
    _cache.clear()
    _down.clear()


class FeedDown(Exception):
    pass


def _feed(channel_id: str) -> list[dict]:
    if _down.get(channel_id, 0) > time.time():
        raise FeedDown("feed unavailable")
    hit = _cache.get(channel_id)
    if hit is not shared_cache.MISS:
        return hit
    text = None
    for attempt in range(2):                      # YouTube's feed service sometimes answers 404/5xx for a moment
        try:
            text = _fetch(f"https://www.youtube.com/feeds/videos.xml?channel_id={channel_id}")
            break
        except httpx.HTTPError:
            if attempt:
                _down[channel_id] = time.time() + 600     # don't ask again for 10 minutes
                raise FeedDown("feed unavailable") from None
            time.sleep(0.8)
    root = ET.fromstring(text or "")
    author = root.findtext("a:title", default="", namespaces=NS)
    out = []
    for e in root.findall("a:entry", NS)[:12]:
        vid = e.findtext("yt:videoId", default="", namespaces=NS)
        title = (e.findtext("a:title", default="", namespaces=NS) or "").strip()[:200]
        stats = e.find("media:group/media:community/media:statistics", NS)
        desc = (e.findtext("media:group/media:description", default="", namespaces=NS) or "").strip()
        if not vid or not title:
            continue
        out.append({"id": vid, "title": title, "channel": author, "channel_id": channel_id, "url": f"https://www.youtube.com/watch?v={vid}",
                    "thumb": f"https://i.ytimg.com/vi/{vid}/mqdefault.jpg", "published": (e.findtext("a:published", default="", namespaces=NS) or "")[:10],
                    "views": int(stats.get("views", "0")) if stats is not None and stats.get("views", "0").isdigit() else 0,
                    "short": "#shorts" in (title + desc).lower(), "about": re.sub(r"\s+", " ", desc)[:200]})
    _cache.put(channel_id, out)
    return out


def resolve_channel(text: str) -> dict:
    """'@fireship', a channel URL or a UC… id -> channel id and name (reads the public channel page once)."""
    t = text.strip()
    m = re.search(r"(UC[A-Za-z0-9_-]{22})", t)
    if m:
        cid = m.group(1)
    else:
        handle = re.sub(r"^https?://(www\.)?youtube\.com/", "", t).strip("/").lstrip("@").split("/")[0]
        if not re.fullmatch(r"[A-Za-z0-9._-]{2,60}", handle or ""):
            raise HTTPException(422, "Paste a YouTube channel link or @handle")
        try:
            page = _fetch(f"https://www.youtube.com/@{handle}")
        except httpx.HTTPError as exc:
            raise HTTPException(404, "YouTube didn't find that channel") from exc
        m = re.search(r'<link rel="canonical" href="https://www\.youtube\.com/channel/(UC[A-Za-z0-9_-]{22})', page) or re.search(r'"channelId":"(UC[A-Za-z0-9_-]{22})"', page)
        if not m:
            raise HTTPException(404, "Couldn't read that channel; paste its channel link instead")
        cid = m.group(1)
    try:
        items = _feed(cid)
    except (httpx.HTTPError, ET.ParseError, FeedDown):
        items = []                                # the feed may be briefly down; the channel id is still right
    return {"channel_id": cid, "name": items[0]["channel"] if items else cid}


def watch(my_channels: list[str], skip_shorts: bool = True) -> dict:
    mine = [c for c in my_channels if re.fullmatch(r"UC[A-Za-z0-9_-]{22}", c)][:15]
    plan = [(cid, name, shelf) for cid, name, shelf in CHANNELS] + [(cid, "", "mine") for cid in mine if cid not in {c[0] for c in CHANNELS}]
    errors: list[str] = []

    def run(row):
        try:
            return row, _feed(row[0])
        except (httpx.HTTPError, ET.ParseError, FeedDown):
            errors.append(row[1] or row[0])
            return row, []
    with ThreadPoolExecutor(max_workers=6) as pool:
        results = list(pool.map(run, plan))
    now = datetime.now(timezone.utc).date()
    shelves: dict[str, list[dict]] = {k: [] for k in SHELVES}
    for (cid, name, shelf), items in results:
        for v in items:
            if skip_shorts and v["short"]:
                continue
            shelves[shelf].append({**v, "shelf": shelf})
    picks = []
    for shelf, vids in shelves.items():
        fresh = [v for v in vids if v["published"] and (now - date.fromisoformat(v["published"])).days <= 21]
        vids.sort(key=lambda v: v["published"], reverse=True)
        # "Must watch": the most-viewed recent video per shelf (views per day since publishing).
        def heat(v):
            age = max(1, (now - date.fromisoformat(v["published"])).days) if v["published"] else 30
            return v["views"] / age
        picks += sorted(fresh, key=heat, reverse=True)[:2]
    by_shelf: dict[str, list[dict]] = {k: [] for k in SHELVES}
    for (cid, name, shelf), _items in results:
        by_shelf[shelf].append({"channel_id": cid, "name": name or (_items[0]["channel"] if _items else cid),
                                "url": f"https://www.youtube.com/channel/{cid}/videos", "ok": bool(_items)})
    return {"shelves": [{"key": k, "title": SHELVES[k], "videos": shelves[k][:24], "channels": by_shelf[k]} for k in SHELVES if by_shelf[k]],
            "must_watch": picks, "channels": [{"channel_id": c, "name": n, "shelf": s} for c, n, s in CHANNELS],
            "errors": [f"{len(errors)} channel feed(s) didn't answer right now; their channel links still work."] if errors else [],
            "source": "Latest uploads from YouTube channel feeds. Videos play on YouTube."}


# ---------- LinkedIn: search links only (LinkedIn doesn't allow scraping) ----------

def linkedin_links(keywords: str) -> list[dict]:
    from urllib.parse import quote_plus
    k = quote_plus(keywords)
    sl = "&geoId=100446352"     # LinkedIn's location id for Sri Lanka
    return [
        {"name": "🇱🇰 LinkedIn jobs · Sri Lanka (24 h)", "url": f"https://www.linkedin.com/jobs/search/?keywords={k}&location=Sri%20Lanka{sl}&f_TPR=r86400"},
        {"name": "🇱🇰 LinkedIn posts · Sri Lanka", "url": f"https://www.linkedin.com/search/results/content/?keywords={quote_plus(keywords + ' Sri Lanka')}&sortBy=%22date_posted%22"},
        {"name": "🌍 LinkedIn remote jobs (worldwide)", "url": f"https://www.linkedin.com/jobs/search/?keywords={k}&f_WT=2&f_TPR=r604800"},
        {"name": "LinkedIn posts", "url": f"https://www.linkedin.com/search/results/content/?keywords={k}&sortBy=%22date_posted%22"},
        {"name": "LinkedIn jobs (last 24 h)", "url": f"https://www.linkedin.com/jobs/search/?keywords={k}&f_TPR=r86400"},
        {"name": "LinkedIn hiring posts", "url": f"https://www.linkedin.com/search/results/content/?keywords={quote_plus(keywords + ' hiring')}&sortBy=%22date_posted%22"},
        {"name": "LinkedIn people", "url": f"https://www.linkedin.com/search/results/people/?keywords={k}"},
        {"name": "Google: LinkedIn posts this week", "url": f"https://www.google.com/search?q=site%3Alinkedin.com%2Fposts+{k}&tbs=qdr%3Aw"},
    ]

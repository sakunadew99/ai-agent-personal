"""Today's sounds: sleep music, positive music, energy music and Sinhala affirmations, a new pick every day (YouTube).

Plain code, no AI and no API key:
- "Best of" lists picked by hand on 11 Dec 2026 from YouTube's most-played videos in each category (tens of millions of
  plays over years, e.g. Marconi Union's "Weightless", Soothing Relaxation's 8-hour piano). The list rotates by date,
  so every day has a different pick and the same pick doesn't come back for about two weeks.
- "New this week": the latest uploads from active channels in each category (public channel feeds, cached 6 hours),
  kept only when the title fits the category. Shorts are left out.
- Your favourites and "not for me" live in your profile prefs (only you see them).
Videos play on YouTube. Titles are untrusted data: shown, never followed.
"""
from __future__ import annotations

import copy
import re
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.clock import now_utc
from app.models.entities import UserProfile
from app.services import brain_videos

CATS: dict[str, dict] = {
    "sleep": {"label": "Sleep music", "icon": "🌙", "when": "In bed: screen off, phone face down, volume low.",
              "words": ("sleep", "relax", "piano", "rain", "calm", "ambient", "meditation", "ocean", "night", "lullaby")},
    "positive": {"label": "Positive music", "icon": "☀️", "when": "Morning, getting ready, cooking or a walk.",
                 "words": ("morning", "happy", "positive", "good vibes", "mood", "feel good", "chill", "uplifting", "good day", "sunny")},
    "energy": {"label": "Energy music", "icon": "⚡", "when": "Gym, a run, cleaning, or when you feel flat.",
               "words": ("workout", "gym", "running", "motivation", "energy", "training", "hiit", "cardio", "run ", "power")},
    "si_affirm": {"label": "සිංහල affirmations", "icon": "🪷", "when": "Mornings to start the day; the sleep ones in bed.",
                  "words": ("affirmation", "ප්‍රතිඥා", "ප්රතිඥා", "සවන්", "අහන්න", "ශ්‍රවනය", "භාවනා", "නින්ද", "උදේ", "උදෑසන", "යටි සිත")},
}

# (video id, title, channel, length, tag). Checked 11 Dec 2026: live on YouTube, top results by plays for the category.
BEST: dict[str, list[tuple[str, str, str, str, str]]] = {
    "sleep": [
        ("UfcAVejslrU", "Marconi Union – Weightless (often called the most relaxing song)", "JustMusicTV", "8:09", "music"),
        ("hsGOT_0L16U", "8 Hours of Relaxing Sleep Music", "Soothing Relaxation", "8:07:55", "music"),
        ("q76bMs-NwRk", "3 Hours of Gentle Night Rain (dark screen)", "The Relaxed Guy", "3:01:36", "rain"),
        ("o8GrqUSdzi0", "Relaxing Music & Rain Sounds – Beautiful Piano", "Soothing Relaxation", "10:03:15", "music"),
        ("yIQd2Ya0Ziw", "Rainstorm Sounds for Deep Sleep – 8 hours", "Calm", "8:00:00", "rain"),
        ("qYnA9wWFHLI", "Marconi Union – Weightless (10-hour version)", "JustMusicTV", "10:06:25", "music"),
        ("OeHLHNKQCXA", "8 Hours of Beautiful Piano Music", "Soothing Relaxation", "8:02:32", "music"),
        ("mPZkdNFkNps", "Rain on the Window with Soft Thunder", "Relaxing Ambience ASMR", "8:00:14", "rain"),
        ("txQ6t4yPIM0", "8 Hour Deep Sleep Music", "Yellow Brick Cinema", "7:59:30", "music"),
        ("rCSCPujLs14", "Fall Asleep Fast – Deep Sleep Relaxing Music", "Nova Relaxing Music", "1:59:56", "music"),
        ("HmH4W8JOifg", "Relaxing Rain and Thunder Sounds", "Jason Stephenson", "3:00:00", "rain"),
        ("njHvGxZgTPk", "Relaxing Music for Deep Sleep", "Meditation Relax Music", "8:03:07", "music"),
        ("L6VBHflOeuY", "Sleep Music for 8 Hours • Ocean Waves", "Soothing Relaxation", "8:01:55", "music"),
        ("eTeD8DAta4c", "Relaxing Rain Sounds – Drifting to Sleep", "Relaxing White Noise", "10:00:02", "rain"),
    ],
    "positive": [
        ("ljnGl5nvUJY", "Songs that'll make you dance the whole day – mood booster", "Just Chillin'", "36:23", "songs"),
        ("SSuCyZlksrI", "Morning Coffee – Happy Music to Start Your Day", "The Good Life Radio", "33:06", "chill"),
        ("7RWDKXQgU6Q", "Morning Music for Clean Positive Energy", "Morning Music", "1:46:02", "calm"),
        ("RCQmapr_1z0", "Morning vibes playlist – good vibes only", "Saturday Melody", "56:07", "songs"),
        ("CpNBODqTA34", "A Playlist Full of Positive Energy – uplifting chill", "The Good Life Radio", "30:05", "chill"),
        ("0IfuDA1edcE", "Perfect Morning – happy indie, pop & acoustic", "Indie Melody", "2:04:25", "songs"),
        ("8J5EtCJet0c", "Positive Energy for the Day – morning guitar", "Timeless Oldies Hits", "3:46:48", "calm"),
        ("3iFjjsEgLkA", "Morning Energy – happy music to start your day", "Oneshinemusic", "2:55:18", "chill"),
        ("Y1xRFwLBpWw", "Good mood – positive songs to start your day", "Good Vibes", "2:02:19", "songs"),
        ("4ZqLSQj6dvE", "Good Morning – positive & happy chill music", "The Good Life Radio", "1:47:42", "chill"),
        ("_GTqWBq01qI", "Positive Morning – music that makes you feel good", "Indie Sounds", "2:07:01", "songs"),
        ("OesMEEalJho", "Songs to boost your mood", "Happy Melody", "1:23:48", "songs"),
        ("HRI6nR8Sns8", "Good Morning Music – beautiful guitar melodies", "Classic Chill Vibes", "1:50:26", "calm"),
    ],
    "energy": [
        ("D2CKOIiabfg", "Gym Motivation Music – best workout songs", "7 Power Fitness", "28:50", "gym"),
        ("RNGueeFF0HU", "Workout Motivation Music Mix – trap", "Trap Workout Music", "43:08", "gym"),
        ("hw-xiFZiMb8", "The Gym Beats – non-stop workout mix", "TheGymBeatsOfficial", "30:04", "gym"),
        ("lj8xgpvmyns", "Best Running Songs – running & jogging music", "Running Music", "1:52:37", "run"),
        ("jnlQLjG_6mE", "Top 20 NEFFEX songs – workout motivation", "Power Up Beats", "1:14:51", "gym"),
        ("Yir4WyDi8rU", "Running Mix – 135 to 160 BPM", "Spinnin' Records", "1:00:03", "run"),
        ("ld8nm6rcOm0", "Workout Music Mix – gym playlist", "Revive Music", "1:12:14", "gym"),
        ("q24y9Uu8Ud8", "Workout Music – EDM & house", "Fitness Motivation Music", "1:09:09", "gym"),
        ("n2KeSxmorqM", "120 min Running & Workout Music", "Run With Music", "2:01:43", "run"),
        ("DoICkqrALkE", "Best Gym Motivation Songs", "Workoutify Records", "43:34", "gym"),
        ("XUzhjoaG81g", "Best Running Music Motivation", "Running Motivation", "1:50:14", "run"),
        ("Bx2TG99pNVo", "60-Minute Running Workout – 150 BPM", "Hard EDM Workout", "58:17", "run"),
    ],
    "si_affirm": [
        ("rcoXu3T96TE", "හැමදාම උදේට අහන්න: මුලු දවසම සුභවාදීව ආරම්භ කරන්න", "Universe In You", "7:01", "morning"),
        ("3OWJpN-50Is", "සුවදායි නින්දකට: දිනපතා නින්දට පෙර සවන්දෙන්න", "Universe In You", "15:04", "sleep"),
        ("NLWW5VpOkxY", "Powerful Positive Affirmations for Success (සිංහල)", "SL IMPACT SHOW", "9:28", "any"),
        ("SVakIcrbKoU", "හැම දවසක්ම සුභවාදීව ගත කරන්න: උදෑසනින් සවන් දෙන්න", "Universe In You", "7:06", "morning"),
        ("T0eqauJfI0g", "යටි සිත අවදි කරමින් ඔබේ ජීවිතය වෙනස් කරගන්න", "SA Talks Motivation", "47:56", "any"),
        ("tSEiNMtBi0k", "Sleep Time Affirmations for a Successful Life (සිංහල)", "SL IMPACT SHOW", "5:36", "sleep"),
        ("LwnxW_rOZ4o", "Daily Gratitude Affirmations (සිංහල)", "SL IMPACT SHOW", "8:01", "morning"),
        ("hgs1M8eKslM", "මනස ශක්තිමත් වෙන තෙක් දිනපතා ශ්‍රවනය කරන්න", "Universe In You", "4:24", "any"),
        ("EbIcaIHspBQ", "Affirmations for Self Confidence and Personality (සිංහල)", "SL IMPACT SHOW", "11:14", "any"),
        ("7P7GU-cCv54", "මතක ශක්තිය වැඩිකරගන්න: පාඩම් කරන්න කලින් අහන්න", "Universe In You", "5:27", "any"),
        ("_TfMi4B7l2M", "ජීවිතේ වෙනස් කරගන්න සෞභාග්‍යයේ ප්‍රතිඥාව", "Nadeepa Ranasinghe", "56:49", "any"),
        ("tEaHcngyTlA", "Affirmations for Wealth, Money & Prosperity (සිංහල)", "SL IMPACT SHOW", "9:45", "morning"),
        ("IU6RhqqiMzA", "දිනපතා නීරෝගීව සුවසේ සිටින්න: සුවය සඳහා affirmations", "Universe In You", "7:10", "sleep"),
        ("C9HiXtHoit8", "විනාඩි 10කින් යටි සිතට බලපාන affirmations", "Universe In You", "11:31", "any"),
        ("_DATHm0eMnI", "ඔබේ vibration එක ඉහලට ගෙන ඒමට හැමදාම ශ්‍රවනය කරන්න", "Universe In You", "18:42", "any"),
    ],
}

# Active channels for "new this week" (feeds checked 11 Dec 2026: all uploading in the last month).
CHANNELS: dict[str, list[tuple[str, str]]] = {
    "sleep": [("UCjzHeG1KWoonmf9d5KBvSiw", "Soothing Relaxation"), ("UCwobzUc3z-0PrFpoRxNszXQ", "Yellow Brick Cinema"),
              ("UCqPYhcdFgrlUXiGmPRAej1w", "Jason Stephenson")],
    "positive": [("UCVeETS7uZTAARqvv2zssZCw", "The Good Life Radio"), ("UC4jFF2rmavReechfgJif7wg", "NiceOne"),
                 ("UCXQn6Aim4pnXFmfd2soJHTw", "Chillmomusic"), ("UCli_xBvDqVAYFQ9r86Nfw5g", "Indie Melody")],
    "energy": [("UCKKWmsIohjQoaEr0HK_5-VQ", "Gym Motivation Music"), ("UCxgICZsADcjQoxuobTAeefw", "Fitness Motivation Music"),
               ("UCnjmN5TMUE8alTYvMTD1_jg", "Adrenaline Workout Music")],
    "si_affirm": [("UC4PbNAfsPU5q4VPfWkVyGug", "Universe In You"), ("UCnFqX4lvMtCVRaMIJcHO94A", "SL IMPACT SHOW"),
                  ("UCpjOEGQgTfeq-d830lFBWNg", "Sanath Gamage Blissful Intelligence"), ("UC47ZLMPaJ1_d9RGOeqx3xJA", "The Higher Self Realm")],
}

# A short Sinhala affirmation to read (or say aloud) each day, with its meaning.
AFFIRMATIONS: list[tuple[str, str]] = [
    ("මම ශක්තිමත්. මට මේක කරන්න පුළුවන්.", "I am strong. I can do this."),
    ("අද දවස මගේ දවසක්.", "Today is my day."),
    ("මගේ සිත සන්සුන්. මගේ හුස්ම හෙමින්.", "My mind is calm. My breath is slow."),
    ("මම හැම දවසකම ටිකෙන් ටික දියුණු වෙනවා.", "Every day I get a little better."),
    ("මගේ අනාගතය මම හදාගන්නවා.", "I build my own future."),
    ("මම මගේ ශරීරයට ගරු කරනවා.", "I respect my body."),
    ("මට ලැබුණු දේවල් වලට මම කෘතඥයි.", "I am grateful for what I have."),
    ("වැරදීමක් මට පාඩමක් මිසක් නැවතීමක් නොවේ.", "A mistake is a lesson, not a stop."),
    ("මගේ හැඟීම් මාව පාලනය කරන්නේ නැහැ. තීරණය මගේ.", "My feelings don't control me. The choice is mine."),
    ("මම සැහැල්ලුවෙන් නින්දට යනවා. හෙට අලුත් පටන් ගැනීමක්.", "I go to sleep at ease. Tomorrow is a new start."),
    ("මම මුදල් බුද්ධියෙන් කළමනාකරණය කරනවා.", "I manage money wisely."),
    ("මම හැම දාම මගේ ඉලක්කයට එක පියවරක් ළං වෙනවා.", "Every day I move one step closer to my goal."),
    ("මම ඉවසීමෙන් ඉගෙන ගන්නවා.", "I learn with patience."),
    ("මම මාව විශ්වාස කරනවා.", "I believe in myself."),
    ("මගේ උත්සාහය කවදාවත් අපතේ යන්නේ නැහැ.", "My effort is never wasted."),
    ("මගේ සෞඛ්‍යය මගේ ධනය.", "My health is my wealth."),
    ("මම දුරකථනයට වඩා මගේ ජීවිතයට කාලය දෙනවා.", "I give my time to my life, not my phone."),
    ("අද මම එක හොඳ දෙයක් අවසන් කරනවා.", "Today I finish one good thing."),
    ("මම සතුටින් ඉන්න සුදුසුයි.", "I deserve to be happy."),
    ("අමාරු දේවල් මාව ශක්තිමත් කරනවා.", "Hard things make me stronger."),
    ("මම කරුණාවෙන් කතා කරනවා; මටත් අනිත් අයටත්.", "I speak with kindness, to myself and to others."),
]

FRESH_DAYS = 21
VIDEO_ID = re.compile(r"^[A-Za-z0-9_-]{11}$")
_HASHTAG = re.compile(r"#[^\s#]+")


def clean_title(title: str) -> str:
    t = _HASHTAG.sub("", title or "")
    t = re.sub(r"\s+", " ", t).strip(" |-–!.,")
    return t[:140]


def _item(vid: str, title: str, channel: str, cat: str, length: str = "", tag: str = "", fresh: bool = False, published: str = "") -> dict:
    return {"id": vid, "title": title, "channel": channel, "cat": cat, "length": length or None, "tag": tag or None, "fresh": fresh,
            "published": published or None, "url": f"https://www.youtube.com/watch?v={vid}", "thumb": f"https://i.ytimg.com/vi/{vid}/mqdefault.jpg"}


def _fits(cat: str, title: str) -> bool:
    low = title.lower()
    if "#shorts" in low or len(_HASHTAG.findall(title)) >= 2 and len(clean_title(title)) < 30:
        return False
    return any(w in low for w in CATS[cat]["words"])


def _feeds(channel_ids: list[str]) -> dict[str, list[dict] | None]:
    def run(cid: str):
        try:
            return cid, brain_videos._feed(cid)
        except Exception:      # a feed that's down just leaves that channel out today
            return cid, None
    with ThreadPoolExecutor(max_workers=8) as pool:
        return dict(pool.map(run, channel_ids))


def fresh(cat: str, today: date, feeds: dict[str, list[dict] | None]) -> list[dict]:
    """New uploads in the last 3 weeks from the category's channels that fit the category (newest first, one per title)."""
    best_ids = {b[0] for b in BEST[cat]}
    since = (today - timedelta(days=FRESH_DAYS)).isoformat()
    out, seen = [], set()
    for cid, name in CHANNELS[cat]:
        for v in feeds.get(cid) or []:
            title = v.get("title") or ""
            key = clean_title(title).lower()[:60]
            if (v.get("short") or v["id"] in best_ids or key in seen or (v.get("published") or "") < since or not _fits(cat, title)):
                continue
            seen.add(key)
            out.append(_item(v["id"], clean_title(title), v.get("channel") or name, cat, fresh=True, published=v.get("published") or ""))
    return sorted(out, key=lambda x: x["published"] or "", reverse=True)


def _rotate(pool: list, day: date, salt: int) -> list:
    if not pool:
        return []
    i = (day.toordinal() + salt) % len(pool)
    return pool[i:] + pool[:i]


def order_for(hour: int) -> list[str]:
    if 4 <= hour < 11:
        return ["positive", "si_affirm", "energy", "sleep"]
    if 11 <= hour < 17:
        return ["energy", "positive", "si_affirm", "sleep"]
    return ["sleep", "si_affirm", "positive", "energy"]


def _prefs(p: UserProfile | None) -> dict:
    """A deep copy: changing nested lists in place would also change SQLAlchemy's saved copy, and nothing would be written."""
    return copy.deepcopy(((p.app_prefs if p else None) or {}).get("music") or {"fav": [], "hidden": []})


def _profile(db: Session, user_id) -> UserProfile:
    p = db.scalar(select(UserProfile).where(UserProfile.user_id == user_id))
    if p is None:
        raise HTTPException(404, "Profile not found")
    return p


def _save(p: UserProfile, m: dict) -> None:
    prefs = dict(p.app_prefs or {})
    prefs["music"] = m
    p.app_prefs = prefs


def today_view(db: Session, user_id, now_local: datetime) -> dict:
    day, hour = now_local.date(), now_local.hour
    m = _prefs(db.scalar(select(UserProfile).where(UserProfile.user_id == user_id)))
    hidden = set(m.get("hidden") or [])
    feeds = _feeds([cid for chans in CHANNELS.values() for cid, _ in chans])
    evening = hour >= 18 or hour < 4
    cats = {}
    for salt, (cat, meta) in enumerate(CATS.items()):
        best = [_item(b[0], b[1], b[2], cat, b[3], b[4]) for b in BEST[cat] if b[0] not in hidden]
        if cat == "si_affirm":       # evening: the sleep ones first; morning: everything but the sleep ones
            fit = [b for b in best if (b["tag"] == "sleep") == evening] if evening else [b for b in best if b["tag"] != "sleep"]
            rest = [b for b in best if b not in fit]
            rotated = _rotate(fit, day, salt * 5) + _rotate(rest, day, salt * 5)
        else:
            rotated = _rotate(best, day, salt * 5)
        new = [x for x in fresh(cat, day, feeds) if x["id"] not in hidden][:6]
        cats[cat] = {"label": meta["label"], "icon": meta["icon"], "when": meta["when"],
                     "today": rotated[0] if rotated else (new[0] if new else None), "more": rotated[1:6], "fresh": new}
    si, en = AFFIRMATIONS[day.toordinal() % len(AFFIRMATIONS)]
    down = sum(1 for v in feeds.values() if v is None)
    return {"day": day.isoformat(), "order": order_for(hour), "categories": cats, "affirmation": {"si": si, "en": en},
            "favourites": (m.get("fav") or [])[:30], "hidden_count": len(hidden),
            "feeds_down": down,
            "about": "Best-of picks are YouTube's most-played videos in each category (checked by hand), a new one each day. "
                     "\"New this week\" comes from active channels. Videos open in YouTube."}


def like(db: Session, user_id, item: dict) -> dict:
    vid = str(item.get("id") or "")
    if not VIDEO_ID.match(vid):
        raise HTTPException(422, "Not a YouTube video id")
    cat = item.get("cat") if item.get("cat") in CATS else None
    p = _profile(db, user_id)
    m = _prefs(p)
    fav = [f for f in m.get("fav") or [] if f.get("id") != vid]
    fav.insert(0, {**_item(vid, clean_title(str(item.get("title") or ""))[:140] or "YouTube video", str(item.get("channel") or "")[:80],
                           cat or "positive"), "saved": now_utc().date().isoformat()})
    m["fav"] = fav[:50]
    m["hidden"] = [h for h in m.get("hidden") or [] if h != vid]
    _save(p, m)
    db.flush()
    return {"favourites": m["fav"]}


def unlike(db: Session, user_id, vid: str) -> dict:
    p = _profile(db, user_id)
    m = _prefs(p)
    m["fav"] = [f for f in m.get("fav") or [] if f.get("id") != vid]
    _save(p, m)
    db.flush()
    return {"favourites": m["fav"]}


def hide(db: Session, user_id, vid: str) -> dict:
    if not VIDEO_ID.match(vid or ""):
        raise HTTPException(422, "Not a YouTube video id")
    p = _profile(db, user_id)
    m = _prefs(p)
    m["hidden"] = ([vid] + [h for h in m.get("hidden") or [] if h != vid])[:300]
    m["fav"] = [f for f in m.get("fav") or [] if f.get("id") != vid]
    _save(p, m)
    db.flush()
    return {"hidden_count": len(m["hidden"])}


def unhide_all(db: Session, user_id) -> dict:
    p = _profile(db, user_id)
    m = _prefs(p)
    m["hidden"] = []
    _save(p, m)
    db.flush()
    return {"hidden_count": 0}

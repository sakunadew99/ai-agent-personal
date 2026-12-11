"""Personal discipline & digital wellbeing: commitments, urge check-ins, triggers, replacements, insights.

Supportive and private by design: plain code only (never sent to AI), not part of "search everything", neutral labels
on shared screens. A slip is a "reset", not a failure: your best streak and total clean days are kept.
"""
from __future__ import annotations

from collections import Counter
from datetime import date, timedelta

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.entities import DisciplineEvent, DisciplineGoal, DisciplineScore

KINDS = {"porn_free": "Porn-free", "nofap": "No-fap", "screen": "Less late-night scrolling", "custom": "My own goal"}
TRIGGERS = {"boredom": "Boredom", "stress": "Stress", "loneliness": "Loneliness", "late_night": "Late night / in bed", "tired": "Tired",
            "social_media": "Social media / scrolling", "anxiety": "Anxiety or low mood", "habit": "Habit / same time and place", "other": "Something else"}
DEFAULT_REPLACEMENTS = ["10-minute walk", "20 push-ups or squats", "Cold water on face", "Read 10 pages", "Call or message a friend",
                        "Breathing: 4 in, 6 out for 2 minutes", "Say it drill (German / English)", "Shower", "Tidy one small area", "Write 3 lines in the journal"]
BY_TRIGGER = {
    "boredom": ["Start a 25-minute focus task", "Read 10 pages", "Learn 10 German words"],
    "stress": ["Breathing: 4 in, 6 out for 2 minutes", "10-minute walk outside", "Write what's stressing you, then one next step"],
    "loneliness": ["Message or call a friend or family member", "Go somewhere with people (gym, café, library)", "Join a class or group"],
    "late_night": ["Put the phone outside the bedroom now", "Read a paper book", "Lights off and slow breathing"],
    "tired": ["Go to sleep now", "Shower and get into bed without the phone", "Drink water and rest"],
    "social_media": ["Close the app and turn on Focus / Shield", "Move to another room", "Do 20 squats"],
    "anxiety": ["Breathing: 4 in, 6 out for 2 minutes", "Talk to someone you trust", "Walk for 10 minutes"],
    "habit": ["Change the place: leave the room", "Do the planned replacement for this time", "Set Shield for this hour every day"],
    "other": ["Get up and change what you're doing for 10 minutes", "Cold water on face", "10-minute walk"],
}
# Lapse review: where you were and what happened just before. Relapse prevention treats a slip as something to learn
# from (the "I've ruined it anyway" feeling is what turns one slip into many); each answer suggests an if-then plan.
PLACES = {"bed": "In bed", "bathroom": "Bathroom", "desk": "At the desk / computer", "sofa": "Sofa / living room",
          "out": "Out / travelling", "other": "Somewhere else"}
CUES = {"phone_in_bed": "Phone in bed", "scrolling": "Scrolling social media / Shorts", "searching": "Browsing or searching",
        "alone": "Alone at home", "conflict": "An argument or bad news", "alcohol": "After drinking",
        "nothing_planned": "Nothing planned", "stayed_up": "Stayed up late", "other": "Something else"}
PLAN_IDEAS = {   # the "then" part of an if-then plan (at most 68 characters, like every plan)
    "phone_in_bed": "charge the phone outside the bedroom and read a paper book",
    "scrolling": "close the app, turn on Shield and stand up",
    "searching": "close the browser and check the adult filter is on",
    "alone": "go somewhere with people or call a friend",
    "conflict": "walk for 10 minutes, then write down what upset me",
    "alcohol": "turn on Shield before drinking and keep the phone away",
    "nothing_planned": "start my planned evening activity right away",
    "stayed_up": "go to bed by 23:00 with the phone outside the room",
    "bed": "put the phone outside the bedroom right away",
    "bathroom": "leave the phone outside the bathroom",
    "desk": "turn on Shield and work with the door open",
    "sofa": "get up, go outside or start a task with my hands",
    "out": "turn on Shield and keep the phone in my bag",
    "other": "leave the room and do 20 squats",
}

MILESTONES = [1, 3, 7, 14, 30, 60, 90, 180, 365]
MOTIVATION = [
    "Every urge you ride out makes the next one a little weaker. You've done it before; you can do it now.",
    "Urges rise and then fall, like a wave. Stay busy for 10 minutes and let it pass.",
    "You're not your urges. You choose what to do next.",
    "Progress isn't a perfect streak; it's coming back every time. Keep going.",
    "Think of the person in your goals: healthy, focused, confident. One small choice right now moves you there.",
]
SUPPORT = ("If you ever feel unable to cope, or this is affecting your mood, relationships or work, talking to a doctor or a counsellor "
           "can really help. In Sri Lanka you can call the 1926 National Mental Health Helpline or Sumithrayo on 011 2 696 666.")

# ---- Pro: ranks, a 90-day programme (phase, daily mission, daily lesson), risk forecast, patterns, calendar
RANKS = [(0, "Starter", "🌱"), (3, "Fighter", "🥊"), (7, "Warrior", "⚔️"), (14, "Guardian", "🛡"), (30, "Knight", "🏇"),
         (60, "Champion", "🏆"), (90, "Master", "🧘"), (180, "Legend", "👑"), (365, "Free", "🦅")]
PHASES = [(0, 7, "Reset", "Break the loop: change your space and your evenings."),
          (8, 30, "Rebuild", "Fill the empty hours with sport, people and skills."),
          (31, 90, "Rewire", "The new habits start to feel normal. Protect them."),
          (91, 10 ** 6, "Live free", "Keep the guardrails that work, and keep growing.")]
MISSIONS = {
    "Reset": ["Move the phone charger out of your bedroom tonight.", "Turn on the adult-site filter (Private DNS, below) if it isn't on yet.",
              "Write your 3 biggest reasons on paper and read them aloud.", "Plan tonight: what will you do from 21:00 until bed?",
              "Go for a 20-minute walk outside in daylight.", "Delete or log out of one app that triggers you.", "Take a 2-minute cold shower.",
              "Set Shield to block your trigger apps from 22:00 to 06:00.", "Tidy your room for 15 minutes.",
              "Tell one person you trust about a goal you're working on (no details needed)."],
    "Rebuild": ["Do a workout: gym, 30 push-ups or a 30-minute run.", "Meet or call a friend today.",
                "Learn something for 30 minutes (German, a course, a book).", "Write an if-then plan for your top trigger (Plan tab).",
                "No phone in bed tonight: read 10 pages instead.", "Get 20 minutes of sunlight before noon.", "Cook a healthy meal for yourself.",
                "Finish one thing you've been putting off.", "Write 3 things you're grateful for.", "Go to bed 30 minutes earlier than usual."],
    "Rewire": ["Help or teach someone something you know.", "Sign up for a new class, sport or hobby.",
               "Read your trigger journal: what has changed since day 1?", "Plan a fun weekend activity with people.",
               "Do a hard workout and notice how you feel after.", "Spend one evening fully offline after 20:00.",
               "Write a short letter to the you of day 1.", "Pick a 30-day skill goal and do day 1.",
               "10 minutes of slow breathing or meditation.", "Thank or compliment three people today."],
    "Live free": ["Check your guardrails: are Shield and the filter still on?", "Write down what helped you most so far.",
                  "Do something kind for someone today.", "Plan your next big goal and its first step.", "Move your body for 30 minutes.",
                  "Re-read your why. Still true? Update it."],
}
LESSONS = [
    "Urges rise, peak and fade, often within 15–30 minutes, if you don't feed them. Watching one pass is called urge surfing.",
    "HALT: urges are stronger when you're Hungry, Angry, Lonely or Tired. Fix the real need first.",
    "If-then plans (\"If it's 23:00 and I'm in bed, then I put the phone outside\") make people far more likely to follow through.",
    "Your space beats willpower: make the old habit harder (filters, phone out of the bedroom) and the new one easier.",
    "Poor sleep weakens self-control the next day. Protecting your bedtime protects your streak.",
    "Exercise lowers stress and cravings within minutes. Even 20 push-ups or a short walk helps.",
    "A slip is not a collapse. People who think \"I've ruined it anyway\" slip more; just restart today.",
    "\"Just one look\" restarts the craving loop. Cues (images, certain apps, certain places) are what make the brain want more.",
    "Boredom and loneliness are top triggers. A plan for empty evenings is worth more than motivation.",
    "Name it: \"This is an urge. It will pass.\" Putting a feeling into words makes it weaker.",
    "Delay works: promise yourself 10 minutes first. Most urges are much weaker by then.",
    "Self-kindness after a slip leads to faster recovery than shame. Be the coach, not the critic.",
    "New habits take weeks to months to feel automatic (about two months on average in one study). Keep going.",
    "People who see friends and family regularly report fewer cravings. Connection protects you.",
    "Late night is risky for most people: tired, alone, phone in hand. Change one of the three.",
    "Count the tough moments you win, not only the slips. Wins teach your brain what works.",
    "Cold water on your face slows your heart rate and can calm you within a minute.",
    "Total good days matter more than one perfect streak. Every day still counts after a reset.",
    "Feeling bad about porn can come from losing control, or from it clashing with your own values. Both are real. Name your reason.",
    "There's no good evidence for NoFap 'superpowers' or a 'flatline'. The real gains are time, focus and living by your own values.",
    "Masturbation itself isn't harmful. A no-fap goal is a personal choice, not a health rule: keep it if it helps you.",
    "Try: \"I'm having the thought that I need to look.\" The thought is there; you don't have to obey it.",
    "Urge surfing is part of mindfulness-based relapse prevention, which has been tested in trials. It's a skill: it gets easier.",
    "The monthly self-check measures how much space porn takes in your life, not only your streak. Watch the trend.",
]
SELF_CHECK = [   # PPCS-6 (Bőthe et al. 2020); asked about the last 4 weeks here (the paper asks about 6 months)
    "I felt that porn is an important part of my life.",
    "I felt that I had to watch more and more porn for satisfaction.",
    "I became stressed when something prevented me from watching porn.",
    "When I vowed not to watch porn anymore, I could only do it for a short period of time.",
    "I released my tension by watching porn.",
    "I neglected other leisure activities as a result of watching porn.",
]
SELF_CHECK_SCALE = ["Never", "Rarely", "Occasionally", "Sometimes", "Often", "Very often", "All the time"]
SELF_CHECK_EVERY = 28
SELF_CHECK_KINDS = ("porn_free", "nofap")
DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
CALENDAR_DAYS = 84


def rank(streak: int) -> dict:
    cur = [r for r in RANKS if r[0] <= streak][-1]
    nxt = next((r for r in RANKS if r[0] > streak), None)
    return {"name": cur[1], "icon": cur[2], "since": cur[0], "next": nxt[1] if nxt else None, "next_icon": nxt[2] if nxt else None,
            "next_at": nxt[0] if nxt else None, "days_to_next": (nxt[0] - streak) if nxt else 0}


def phase(streak: int) -> dict:
    lo, hi, name, about = next(p for p in PHASES if p[0] <= streak <= p[1])
    return {"name": name, "about": about, "day": streak, "of": hi if hi < 10 ** 6 else None,
            "index": [p[2] for p in PHASES].index(name), "phases": [p[2] for p in PHASES]}


def mission(streak: int) -> str:
    items = MISSIONS[phase(streak)["name"]]
    return items[streak % len(items)]


def lesson(streak: int, resets: int) -> str:
    return LESSONS[(streak + resets * 3) % len(LESSONS)]


def peak_window(hours: list[int]) -> dict:
    """The 2-hour window with the most urges and resets (resets count double). None of your data yet: late night."""
    if sum(hours) < 3:
        return {"start": 22, "end": 0, "label": "22:00–00:00", "from_data": False}
    start = max(range(24), key=lambda h: (hours[h] + hours[(h + 1) % 24], -h))
    end = (start + 2) % 24
    return {"start": start, "end": end, "label": f"{start:02d}:00–{end:02d}:00", "from_data": True}


def _weight(e: DisciplineEvent) -> int:
    return 2 if e.kind == "reset" else 1


def patterns(events, today: date, slept_by_day: dict[date, float]) -> dict:
    recent = [e for e in events if e.kind in ("urge", "reset") and e.local_date >= today - timedelta(days=60)]
    hours, days = [0] * 24, [0] * 7
    for e in recent:
        hours[e.local_hour % 24] += _weight(e)
        days[e.local_date.weekday()] += _weight(e)
    sleep_link = None
    urge_days = {e.local_date for e in recent}
    short = [d for d, h in slept_by_day.items() if h < 6]
    okay = [d for d, h in slept_by_day.items() if h >= 6]
    if len(short) >= 3 and len(okay) >= 3:
        a = sum(1 for d in short if d in urge_days) / len(short)
        b = sum(1 for d in okay if d in urge_days) / len(okay)
        if a - b >= 0.15:
            sleep_link = (f"Tough moments came on {round(a * 100)}% of days after a short night (under 6 h) "
                          f"vs {round(b * 100)}% after a good night. Sleep is part of your plan.")
    top_day = max(range(7), key=lambda i: days[i]) if sum(days) >= 4 else None
    where = Counter(e.place for e in recent if getattr(e, "place", None))
    before = Counter(e.cue for e in recent if getattr(e, "cue", None))
    lapse = None
    if sum(where.values()) + sum(before.values()) >= 2:
        bits = []
        if where:
            bits.append(PLACES.get(where.most_common(1)[0][0], "").lower())
        if before:
            bits.append(f"after {CUES.get(before.most_common(1)[0][0], '').lower()}")
        lapse = "Tough moments mostly come: " + " · ".join(b for b in bits if b)
    return {"hours": hours, "weekdays": days, "peak": peak_window(hours), "top_day": DAYS[top_day] if top_day is not None else None,
            "sleep_link": sleep_link, "events_60d": len(recent),
            "where": [{"key": k, "label": PLACES.get(k, k), "count": v} for k, v in where.most_common()],
            "before": [{"key": k, "label": CUES.get(k, k), "count": v} for k, v in before.most_common()],
            "lapse_line": lapse}


def risk(events, today: date, hour: int, streak: int, slept: float | None, mission_done: bool, pat: dict) -> dict:
    """Today's risk, 5-95, from your own history: weekday, last night's sleep, early streak, recent urges, the clock. Plain code."""
    score, reasons = 20, []
    total = sum(pat["weekdays"])
    if total >= 4 and pat["weekdays"][today.weekday()] / total > 1.5 / 7:
        score += 15
        reasons.append(f"{DAYS[today.weekday()]}s are one of your tougher days.")
    if slept is not None and slept < 6:
        score += 20
        reasons.append(f"Short sleep last night ({slept:.1f} h): self-control is lower on tired days.")
    if 0 < streak <= 7:
        score += 10
        reasons.append("The first week is usually the hardest.")
    last3 = sum(1 for e in events if e.kind == "urge" and e.local_date >= today - timedelta(days=2))
    if last3:
        score += min(20, last3 * 7)
        reasons.append(f"{last3} urge{'s' if last3 > 1 else ''} in the last 3 days.")
    pk = pat["peak"]
    ahead = (pk["start"] - hour) % 24
    if ahead <= 2 or (hour - pk["start"]) % 24 < 2:
        score += 10
        reasons.append(f"Your tricky time ({pk['label']}) is {'now' if ahead == 0 or (hour - pk['start']) % 24 < 2 else 'coming up'}.")
    if mission_done:
        score -= 10
        reasons.append("Today's mission is done: that lowers your risk.")
    score = max(5, min(95, score))
    level = "low" if score < 35 else "medium" if score < 60 else "high"
    return {"score": score, "level": level, "reasons": reasons or ["No warning signs today. Keep your evening plan ready anyway."],
            "peak": pk}


def calendar(events, g: DisciplineGoal, today: date) -> list[dict]:
    resets = {e.local_date for e in events if e.kind == "reset"}
    won = {e.local_date for e in events if e.kind == "urge" and e.stayed is not False}
    out = []
    for i in range(CALENDAR_DAYS - 1, -1, -1):
        d = today - timedelta(days=i)
        s = "before" if d < g.started_on else "reset" if d in resets else "won" if d in won else "clean"
        out.append({"date": d, "s": s})
    return out


def _streak(g: DisciplineGoal, today: date) -> int:
    return max(0, (today - g.streak_start).days)


def _local_now(db: Session, user_id):
    from app.core.clock import now_utc, zone
    from app.models.entities import UserProfile
    p = db.scalar(select(UserProfile).where(UserProfile.user_id == user_id))
    tz = zone(p.timezone if p and p.timezone else "Asia/Colombo")
    return tz, now_utc().astimezone(tz)


def goal_out(db: Session, g: DisciplineGoal, today: date) -> dict:
    events = db.scalars(select(DisciplineEvent).where(DisciplineEvent.goal_id == g.id).order_by(DisciplineEvent.created_at.desc())).all()
    streak = _streak(g, today)
    best = max(g.best_streak, streak)
    return {**_basic(db, g, today, events, streak, best), **_pro(db, g, today, events, streak), "self_check": self_check_out(db, g, today)}


# ---- Monthly self-check (PPCS-6): your own trend, never a diagnosis

def self_check_out(db: Session, g: DisciplineGoal, today: date) -> dict | None:
    if g.kind not in SELF_CHECK_KINDS:
        return None
    rows = db.scalars(select(DisciplineScore).where(DisciplineScore.user_id == g.user_id, DisciplineScore.goal_id == g.id)
                      .order_by(DisciplineScore.taken_on.desc()).limit(12)).all()
    last = rows[0] if rows else None
    due = last is None or (today - last.taken_on).days >= SELF_CHECK_EVERY
    trend = None
    if len(rows) >= 2:
        first = rows[-1]
        if last.total < first.total:
            trend = f"Your score went from {first.total} to {last.total} since {first.taken_on:%d %b}. Porn takes up less of your life now."
        elif last.total > first.total:
            trend = (f"Your score went up from {first.total} to {last.total} since {first.taken_on:%d %b}. Worth noticing: look at what "
                     "changed, and think about talking to someone you trust or a counsellor.")
        else:
            trend = f"About the same as on {first.taken_on:%d %b} ({last.total})."
    return {"due": due, "every_days": SELF_CHECK_EVERY, "next_on": (last.taken_on + timedelta(days=SELF_CHECK_EVERY)) if last else today,
            "questions": SELF_CHECK, "scale": SELF_CHECK_SCALE, "trend": trend,
            "about": ("6 questions about the last 4 weeks (the PPCS-6 scale from research). Scores run from 6 to 42; lower means porn "
                      "takes up less of your life. It shows your own trend, not a diagnosis."),
            "last": {"id": last.id, "date": last.taken_on, "total": last.total} if last else None,
            "history": [{"id": r.id, "date": r.taken_on, "total": r.total} for r in reversed(rows)]}


def save_self_check(db: Session, g: DisciplineGoal, today: date, answers: list[int]) -> None:
    if g.kind not in SELF_CHECK_KINDS:
        raise HTTPException(422, "The self-check is for porn-free and no-fap goals.")
    if len(answers) != len(SELF_CHECK) or any(not 1 <= a <= 7 for a in answers):
        raise HTTPException(422, "Answer all 6 questions (1 to 7).")
    row = db.scalar(select(DisciplineScore).where(DisciplineScore.user_id == g.user_id, DisciplineScore.goal_id == g.id,
                                                  DisciplineScore.taken_on == today))
    if row is None:
        row = DisciplineScore(user_id=g.user_id, goal_id=g.id, taken_on=today, answers=list(answers), total=sum(answers))
        db.add(row)
    else:                                   # taken again the same day: the newer answers count
        from app.core.clock import now_utc
        row.answers, row.total, row.updated_at = list(answers), sum(answers), now_utc()
    db.flush()


def _pro(db: Session, g: DisciplineGoal, today: date, events, streak: int) -> dict:
    from app.services.mood_patterns import _sleep_hours
    tz, now = _local_now(db, g.user_id)
    slept_by_day = _sleep_hours(db, g.user_id, tz, today - timedelta(days=60), today)
    pat = patterns(events, today, slept_by_day)
    done = sorted(set(g.missions or []))
    mission_done = today.isoformat() in done
    week = [e for e in events if e.local_date > today - timedelta(days=7)]
    week_urges = [e for e in week if e.kind == "urge"]
    week_resets = {e.local_date for e in week if e.kind == "reset"}
    week_clean = sum(1 for i in range(7) if (d := today - timedelta(days=i)) >= g.started_on and d not in week_resets)
    handled_all = sum(1 for e in events if e.kind == "urge" and e.stayed is True)
    clean_total = (today - g.started_on).days - _slip_days(events)
    return {"rank": rank(streak), "phase": phase(streak), "mission": {"text": mission(streak), "done": mission_done, "total": len(done)},
            "lesson": lesson(streak, g.resets), "plans": g.plans or {},
            "risk": risk(events, today, now.hour if now.date() == today else 12, streak, slept_by_day.get(today), mission_done, pat),
            "patterns": pat, "calendar": calendar(events, g, today),
            "xp": max(0, clean_total) * 10 + handled_all * 15 + len(done) * 5,
            "week": {"clean_days": week_clean, "urges": len(week_urges),
                     "handled": sum(1 for e in week_urges if e.stayed is True)}}


def _basic(db: Session, g: DisciplineGoal, today: date, events, streak: int, best: int) -> dict:
    month = [e for e in events if e.local_date >= today - timedelta(days=30)]
    urges = [e for e in month if e.kind == "urge"]
    handled = [e for e in urges if e.stayed is True]
    trig = Counter(e.trigger for e in urges if e.trigger)
    hours = Counter(e.local_hour for e in urges)
    night = sum(n for h, n in hours.items() if h >= 22 or h < 2)
    insights = []
    if urges:
        insights.append(f"You handled {len(handled)} of {len(urges)} urges in the last 30 days without slipping.")
    if trig:
        top, n = trig.most_common(1)[0]
        insights.append(f"Most common trigger: {TRIGGERS.get(top, top).lower()} ({n} times). Plan a replacement for it in advance.")
    if urges and night >= max(2, len(urges) // 2):
        insights.append("Most urges come late at night: charge the phone outside the bedroom and turn on Shield at 22:00.")
    if g.resets and streak >= 3:
        insights.append(f"You restarted and you're {streak} days in. That's what matters.")
    nxt = next((m for m in MILESTONES if m > streak), None)
    checked_today = any(e.local_date == today and e.kind in ("ok", "urge") for e in events)
    return {"id": g.id, "kind": g.kind, "kind_label": KINDS.get(g.kind, g.kind), "label": g.label, "reasons": g.reasons,
            "replacements": g.replacements or DEFAULT_REPLACEMENTS[:6], "started_on": g.started_on, "streak_days": streak, "best_streak": best,
            "resets": g.resets, "clean_days_total": (today - g.started_on).days - _slip_days(events), "active": g.active,
            "next_milestone": nxt, "milestones": [{"days": m, "reached": best >= m} for m in MILESTONES],
            "checked_in_today": checked_today, "urges_30d": len(urges), "handled_30d": len(handled),
            "triggers_30d": [{"trigger": k, "label": TRIGGERS.get(k, k), "count": v} for k, v in trig.most_common()],
            "late_night_urges_30d": night, "insights": insights,
            "recent": [{"id": e.id, "kind": e.kind, "trigger": e.trigger, "intensity": e.intensity, "action": e.action, "stayed": e.stayed,
                        "note": e.note, "place": e.place, "cue": e.cue, "date": e.local_date, "hour": e.local_hour} for e in events[:15]]}


def _slip_days(events) -> int:
    return len({e.local_date for e in events if e.kind == "reset"})


def suggestions(g: DisciplineGoal, trigger: str | None, hour: int) -> list[str]:
    out = list(BY_TRIGGER.get(trigger or "other", BY_TRIGGER["other"]))
    if hour >= 22 or hour < 2:
        out.insert(0, "Put the phone outside the bedroom now")
    plan = (g.plans or {}).get(trigger or "")
    if plan:
        out.insert(0, f"Your plan: {plan}"[:80])
    for r in g.replacements or []:
        if r not in out:
            out.append(r)
    return list(dict.fromkeys(out))[:6]


def set_plans(g: DisciplineGoal, plans: dict[str, str]) -> None:
    """Your if-then plans: trigger -> what you'll do instead. Shown first when that trigger hits."""
    bad = [k for k in plans if k not in TRIGGERS]
    if bad:
        raise HTTPException(422, f"trigger must be one of {', '.join(TRIGGERS)}")
    g.plans = {k: " ".join(v.split())[:68] for k, v in plans.items() if v and v.strip()} or None


def mark_mission(g: DisciplineGoal, today: date, done: bool = True) -> None:
    days = set(g.missions or [])
    (days.add if done else days.discard)(today.isoformat())
    g.missions = sorted(days)[-400:] or None


def plan_idea(trigger: str | None, place: str | None, cue: str | None) -> dict | None:
    """An if-then plan from a lapse review: the trigger is the "if", what came just before picks the "then"."""
    text = PLAN_IDEAS.get(cue or "") or PLAN_IDEAS.get(place or "")
    if not trigger or not text:
        return None
    return {"trigger": trigger, "trigger_label": TRIGGERS.get(trigger, trigger), "text": text}


def record(db: Session, g: DisciplineGoal, kind: str, today: date, hour: int, trigger: str | None = None, intensity: int | None = None,
           action: str | None = None, stayed: bool | None = None, note: str | None = None, place: str | None = None,
           cue: str | None = None) -> dict:
    if trigger and trigger not in TRIGGERS:
        raise HTTPException(422, f"trigger must be one of {', '.join(TRIGGERS)}")
    if place and place not in PLACES:
        raise HTTPException(422, f"place must be one of {', '.join(PLACES)}")
    if cue and cue not in CUES:
        raise HTTPException(422, f"cue must be one of {', '.join(CUES)}")
    db.add(DisciplineEvent(user_id=g.user_id, goal_id=g.id, kind=kind, trigger=trigger, intensity=intensity, action=(action or None) and action[:80],
                           stayed=stayed, note=(note or "").strip()[:2000] or None, place=place or None, cue=cue or None,
                           local_date=today, local_hour=hour))
    reply: dict = {"kind": kind}
    if kind == "reset":
        g.best_streak = max(g.best_streak, _streak(g, today))
        g.resets += 1
        g.streak_start = today
        reply["message"] = ("Thank you for being honest. A reset isn't failure: your best streak and every clean day still count. "
                            "What happened just before? Noticing it is how the next streak gets longer.")
        reply["suggestions"] = suggestions(g, trigger, hour)
        idea = plan_idea(trigger, place, cue)
        if idea and (g.plans or {}).get(trigger or "") != idea["text"]:
            reply["plan_idea"] = idea
    elif kind == "urge":
        reply["message"] = "Good that you checked in. Urges rise and then fall. Pick one thing below and do it for 10 minutes; I'll be here."
        reply["suggestions"] = suggestions(g, trigger, hour)
        reply["timer_minutes"] = 10
    elif kind == "motivation":
        streak = _streak(g, today)
        reply["message"] = MOTIVATION[(streak + g.resets) % len(MOTIVATION)]
        if g.reasons:
            reply["your_why"] = g.reasons
        reply["streak_days"] = streak
    else:
        reply["message"] = "Great. Another day in your favour. Keep your evening plan ready for the tricky hours."
    reply["support"] = SUPPORT
    db.flush()
    return reply

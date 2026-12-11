"""Smart wake alarm, server side: the evening's wake-up message + briefing, the wake log, streak points, weekly coach.

The alarm itself lives and rings on the phone (offline, no AI). This only adds extras the phone saves the evening
before: an AI-written message (plain-code fallback without a key), an optional Sinhala translation and Sinhala voice
(Hugging Face, best effort), and a briefing from your own records. Numbers (streak, bedtime) are plain arithmetic.
"""
from __future__ import annotations

import base64
from datetime import date, datetime, time, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.clock import zone
from app.models.entities import Goal, User, UserProfile

SLEEP_TARGET_MIN = 7 * 60 + 30         # 7.5 h
FALL_ASLEEP_MIN = 15
MAX_AUDIO_BYTES = 1_500_000


def _profile(db: Session, user_id) -> UserProfile | None:
    return db.scalar(select(UserProfile).where(UserProfile.user_id == user_id))


def _wake(p: UserProfile | None) -> dict:
    return dict(((p.app_prefs or {}) if p else {}).get("wake") or {})


def _save(p: UserProfile, wake: dict) -> None:
    prefs = dict(p.app_prefs or {})
    prefs["wake"] = wake
    p.app_prefs = prefs


def bedtime(wake_hhmm: str) -> str | None:
    """Go to bed by this time for 7.5 h of sleep (+15 min to fall asleep)."""
    try:
        h, m = (int(x) for x in wake_hhmm.split(":")[:2])
    except (ValueError, AttributeError):
        return None
    t = (datetime.combine(date.today(), time(h % 24, m % 60)) - timedelta(minutes=SLEEP_TARGET_MIN + FALL_ASLEEP_MIN)).time()
    return t.strftime("%H:%M")


def _briefing(db: Session, user: User, day: date, streak: int) -> tuple[list[str], dict]:
    from app.services import nudges
    p = _profile(db, user.id)
    tz = zone(p.timezone if p and p.timezone else "Asia/Colombo")
    lines: list[str] = []
    facts: dict = {}
    try:
        from app.services import winddown
        picked = winddown.morning_line(db, user.id, day)        # chosen last night during wind-down
        if picked:
            lines.append(picked)
            facts["first"] = picked.removeprefix("🎯 First: ")
        t = nudges.today_tasks(db, user.id, day, tz)
        timed = sorted([x for x in t["open"] if x.get("due")], key=lambda x: x["due"])
        if timed:
            lines.append(f"🗓 {'Next' if picked else 'First'}: {timed[0]['due']} {timed[0]['title'][:60]}")
            facts.setdefault("first", f"{timed[0]['due']} {timed[0]['title'][:60]}")
        elif t["open"] and not picked:
            lines.append(f"🎯 Start with: {t['open'][0]['title'][:60]}")
        if t["open"]:
            lines.append(f"✅ {len(t['open'])} task{'s' if len(t['open']) != 1 else ''} for today")
            facts["tasks"] = [x["title"][:60] for x in t["open"][:3]]
    except Exception:  # noqa: BLE001 - the briefing is a nice-to-have
        db.rollback()
    if streak > 0:
        lines.append(f"🔥 Wake streak: {streak} day{'s' if streak != 1 else ''}. Keep it going!")
    goals = db.scalars(select(Goal).where(Goal.user_id == user.id, Goal.status == "active").order_by(Goal.updated_at.desc()).limit(3)).all()
    facts["goals"] = [g.title[:80] for g in goals]
    return lines, facts


def _fallback_message(name: str, facts: dict) -> str:
    goal = (facts.get("goals") or [None])[0]
    first = facts.get("first")
    parts = [f"Good morning{', ' + name if name else ''}. You did it: you're up."]
    if goal:
        parts.append(f"Today is one more step toward {goal}.")
    parts.append(f"Start with {first}." if first else "Drink a glass of water and do the first small task right away.")
    return " ".join(parts)


def _ai_message(db: Session, user: User, name: str, facts: dict) -> str | None:
    from app.services.ai_client import ai_enabled, chat_complete, model_for
    if not ai_enabled():
        return None
    out = chat_complete(db, user.id, "wake_message", model_for("classification"), [
        {"role": "system", "content": "Write a warm, energising wake-up message (2 short sentences, under 45 words) to be read aloud "
                                      "the moment the user wakes. Use only the facts given; no medical claims; no emoji."},
        {"role": "user", "content": f"Name: {name or 'friend'}. Goals: {', '.join(facts.get('goals') or []) or 'none recorded'}. "
                                    f"First thing today: {facts.get('first') or 'not set'}."}], temperature=0.7)
    return out.strip()[:400] if out else None


def tts_sinhala(text: str) -> tuple[bytes, str] | None:
    """Sinhala speech with Meta's MMS model on Hugging Face (best effort; None when unavailable)."""
    import httpx

    from app.core.config import settings
    from app.services import hf
    if not text.strip() or not hf.enabled():
        return None
    try:
        r = httpx.post(f"{settings.hf_base_url}/{settings.hf_tts_si_model}", headers={"Authorization": f"Bearer {settings.hf_token}"},
                       json={"inputs": text[:600]}, timeout=60)
        r.raise_for_status()
    except httpx.HTTPError as exc:
        hf._fail("sinhala speech", exc)
        return None
    kind = r.headers.get("content-type", "")
    if not kind.startswith("audio/") or not r.content or len(r.content) > MAX_AUDIO_BYTES:
        return None
    ext = {"audio/flac": "flac", "audio/x-flac": "flac", "audio/wav": "wav", "audio/x-wav": "wav", "audio/mpeg": "mp3", "audio/ogg": "ogg"}.get(kind.split(";")[0], "flac")
    return r.content, ext


def prepare(db: Session, user: User, day: date, wake_hhmm: str | None, lang: str, streak: int) -> dict:
    """Tomorrow's morning message + briefing (cached per day and language, so opening the app again costs nothing)."""
    p = _profile(db, user.id)
    name = (user.full_name or "").split(" ")[0]
    lines, facts = _briefing(db, user, day, streak)
    w = _wake(p)
    cache = dict(w.get("prep") or {})
    key = f"{day.isoformat()}:{lang}"
    hit = cache.get(key)
    if hit:
        text, audio, ext = hit.get("text", ""), hit.get("audio_b64"), hit.get("audio_ext")
    else:
        text = _ai_message(db, user, name, facts) or _fallback_message(name, facts)
        audio = ext = None
        if lang == "si":
            from app.services.agent import to_sinhala
            si = to_sinhala(db, user, text)
            if si:
                text = si
                spoken = tts_sinhala(si)
                if spoken:
                    audio, ext = base64.b64encode(spoken[0]).decode("ascii"), spoken[1]
        if p is not None:
            cache = {k: v for k, v in cache.items() if k >= (day - timedelta(days=3)).isoformat()}
            cache[key] = {"text": text, "audio_b64": audio, "audio_ext": ext}
            w["prep"] = cache
            _save(p, w)
    out = {"date": day.isoformat(), "name": name, "text": text, "lang": lang if (lang == "en" or any("඀" <= ch <= "෿" for ch in text)) else "en",
           "lines": lines, "bedtime": bedtime(wake_hhmm) if wake_hhmm else None}
    if audio:
        out.update(audio_b64=audio, audio_ext=ext)
    return out


# ---------------------------------------------------------------- wake log, points, weekly coach

def _on_time(e: dict) -> bool:
    return e.get("type") == "wake" and not e.get("gave_up") and (e.get("late_min") or 0) <= 15


# Morning proof ("alarm 2"): plain points, once per day. Missed breaks the day's streak; sick pauses it (neither counts).
PROOF_POINTS = {"ontime": 20, "late": 5, "replaced": 2}


def save_events(db: Session, user: User, events: list[dict]) -> dict:
    from app.services import game
    p = _profile(db, user.id)
    if p is None:
        return {"saved": 0, "points": 0, **stats_from([])}
    w = _wake(p)
    log = list(w.get("events") or [])
    seen = {(e.get("type"), e.get("date"), e.get("at")) for e in log}
    saved = points = 0
    for e in events:
        k = (e.get("type"), e.get("date"), e.get("at"))
        if k in seen:
            continue
        seen.add(k)
        log.append(e)
        saved += 1
        if _on_time(e):
            points += game.award_safely(db, user.id, "habit", f"wake:{e.get('date')}", f"Woke up on time ({e.get('set') or ''})".strip(), 10, "health")
        proof_pts = PROOF_POINTS.get(e.get("result") or "", 0) if e.get("type") == "proof" else 0
        if proof_pts:
            reason = "Brushed and bathed before the deadline" if e.get("result") == "ontime" else (
                "Brushed and bathed (after the proof alarm)" if e.get("result") == "late" else "Did the morning replacement task")
            points += game.award_safely(db, user.id, "routine", f"proof:{e.get('date')}", reason, proof_pts, "health")
    w["events"] = sorted(log, key=lambda x: x.get("at") or 0)[-150:]
    _save(p, w)
    return {"saved": saved, "points": points, **stats_from(w["events"], _local_today(p))}


def _local_today(p) -> date:
    from app.core.clock import zone
    return datetime.now(zone(getattr(p, "timezone", None) or "Asia/Colombo")).date()


def stats_from(events: list[dict], today: date | None = None) -> dict:
    wakes = [e for e in events if e.get("type") in ("wake", "backup")]
    relapse_days = {e.get("date") for e in events if e.get("type") == "guard" and e.get("passed") is False}
    proofs = [e for e in events if e.get("type") == "proof"]
    missed_days = {e.get("date") for e in proofs if e.get("result") == "missed"}
    sick_days = {e.get("date") for e in proofs if e.get("result") == "sick"}
    run = best = 0
    for e in wakes:
        if e.get("date") in sick_days:          # streak paused: the day neither counts nor breaks it
            continue
        if _on_time(e) and e.get("date") not in relapse_days and e.get("date") not in missed_days:
            run += 1
            best = max(best, run)
        else:
            run = 0
    week_from = ((today or date.today()) - timedelta(days=6)).isoformat()
    week = [e for e in wakes if (e.get("date") or "") >= week_from]
    snoozes = sum(int(e.get("snoozes") or 0) for e in week)
    relapses = sum(1 for d in relapse_days if (d or "") >= week_from)
    gave_up = sum(1 for e in week if e.get("gave_up"))
    week_proofs = [e for e in proofs if (e.get("date") or "") >= week_from and e.get("result") != "sick"]
    proofs_on_time = sum(1 for e in week_proofs if e.get("result") == "ontime")
    coach: list[str] = []
    if week:
        on = sum(1 for e in week if _on_time(e))
        coach.append(f"This week: {on} of {len(week)} wake-ups on time, {snoozes} snooze{'s' if snoozes != 1 else ''}.")
        if relapses:
            coach.append(f"You fell asleep again {relapses} time{'s' if relapses != 1 else ''}: keep the stay-awake guard on and add a walk.")
        if gave_up >= 2:
            coach.append("Several give-ups: try an easier mix (gentle wake + walk) and an earlier bedtime.")
        elif on == len(week) and snoozes == 0 and len(week) >= 4:
            coach.append("Perfect week: ready for a harder mode? Add squats or bath-first.")
        elif snoozes >= 4:
            coach.append("Lots of snoozing: cut snoozes to 1, or move the alarm 10 minutes later and get up at the first ring.")
    if week_proofs:
        coach.append(f"Brushed and bathed by the deadline: {proofs_on_time} of {len(week_proofs)} days.")
        missed = sum(1 for e in week_proofs if e.get("result") == "missed")
        busy = sum(int(e.get("busy") or 0) for e in week_proofs)
        if missed >= 2:
            coach.append("Missed proofs: give yourself 5-10 more minutes, and keep your toothpaste and soap kit by the door.")
        elif busy >= 3:
            coach.append("The bathroom was often busy: try an alarm 10 minutes earlier to beat the queue.")
    return {"streak": run, "best": best, "week_wakes": len(week), "week_snoozes": snoozes, "week_relapses": relapses,
            "week_proofs": proofs_on_time, "week_proof_days": len(week_proofs), "coach": coach}


def stats(db: Session, user: User) -> dict:
    p = _profile(db, user.id)
    return stats_from(_wake(p).get("events") or [], _local_today(p))

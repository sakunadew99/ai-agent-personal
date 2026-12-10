"""Smart wake alarm extras: morning message + briefing, Sinhala path, wake log points/streak/coach, chat alarm card, ownership."""
import uuid
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from fastapi.testclient import TestClient

from app.main import app

TZ = ZoneInfo("Asia/Colombo")


def _user(client, name="Kasun Perera"):
    r = client.post("/api/v1/auth/register", json={"email": f"wake.{uuid.uuid4().hex[:8]}@example.com", "password": "Wake-test-pass-1", "full_name": name})
    assert r.status_code == 201, r.text
    h = {"Authorization": f"Bearer {r.json()['access_token']}"}
    return lambda m, p, b=None: client.request(m, "/api/v1" + p, headers=h, **({"json": b} if b is not None else {}))


def test_bedtime_is_plain_arithmetic():
    from app.services.wake import bedtime
    assert bedtime("06:30") == "22:45" and bedtime("05:00") == "21:15" and bedtime("bad") is None


def test_prepare_without_ai_uses_your_tasks_and_is_cached_per_day():
    with TestClient(app) as client:
        a, b = _user(client), _user(client, "Other Person")
        day = date.today() + timedelta(days=1)
        due = datetime.combine(day, datetime.min.time(), TZ).replace(hour=9, minute=0)
        a("POST", "/tasks", {"title": "Team standup", "due_at": due.isoformat()})
        r = a("GET", f"/wake/prepare?day={day}&wake=06:30&lang=en&streak=4").json()
        assert r["name"] == "Kasun" and "Kasun" in r["text"] and r["bedtime"] == "22:45" and r["lang"] == "en"
        assert any("09:00 Team standup" in x for x in r["lines"]) and any("4 days" in x for x in r["lines"])
        assert "audio_b64" not in r
        assert a("GET", f"/wake/prepare?day={day}&lang=en").json()["text"] == r["text"]           # cached
        other = b("GET", f"/wake/prepare?day={day}&lang=en").json()
        assert not any("standup" in x for x in other["lines"]) and "Kasun" not in other["text"]   # B never sees A's records
        assert client.get(f"/api/v1/wake/prepare?day={day}").status_code == 401
        assert a("GET", f"/wake/prepare?day={day}&lang=fr").status_code == 422


def test_sinhala_message_and_voice_when_available(monkeypatch):
    from app.services import agent, wake
    monkeypatch.setattr(agent, "to_sinhala", lambda db, user, text: "සුබ උදෑසනක්")
    monkeypatch.setattr(wake, "tts_sinhala", lambda text: (b"fLaC-test-audio", "flac"))
    with TestClient(app) as client:
        a = _user(client)
        r = a("GET", f"/wake/prepare?day={date.today() + timedelta(days=1)}&lang=si").json()
        assert r["lang"] == "si" and r["text"] == "සුබ උදෑසනක්" and r["audio_ext"] == "flac" and r["audio_b64"]
    assert wake.tts_sinhala.__name__ == "<lambda>"


def test_no_hugging_face_token_means_no_voice():
    from app.services.wake import tts_sinhala
    assert tts_sinhala("සුබ උදෑසනක්") is None            # tests run without HF_TOKEN


def test_wake_log_points_once_per_day_streak_coach_and_ownership():
    with TestClient(app) as client:
        a, b = _user(client), _user(client, "Other Person")
        days = [(date.today() - timedelta(days=k)).isoformat() for k in range(4, -1, -1)]
        evs = [{"type": "wake", "date": d, "set": "06:30", "late_min": 3, "snoozes": 0, "steps": ["walk", "math"], "at": 1_700_000_000_000 + i}
               for i, d in enumerate(days)]
        r = a("POST", "/wake/events", {"events": evs}).json()
        assert r["saved"] == 5 and r["points"] > 0 and r["streak"] == 5
        assert any("Perfect week" in c for c in r["coach"]), r["coach"]
        again = a("POST", "/wake/events", {"events": evs}).json()
        assert again["saved"] == 0 and again["points"] == 0                     # duplicates ignored, points once
        late = {"type": "wake", "date": days[-1], "set": "06:30", "late_min": 40, "snoozes": 3, "gave_up": True, "at": 1_800_000_000_000}
        relapse = {"type": "guard", "date": days[-1], "passed": False, "at": 1_800_000_000_001}
        r = a("POST", "/wake/events", {"events": [late, relapse]}).json()
        # going back to sleep the same day also cancels that day's on-time wake: best is the 4 days before
        assert r["streak"] == 0 and r["best"] == 4 and r["week_relapses"] == 1 and any("fell asleep again" in c for c in r["coach"])
        assert b("GET", "/wake/stats").json()["week_wakes"] == 0                 # B sees nothing of A's
        assert a("GET", "/wake/stats").json()["best"] == 4
        assert a("POST", "/wake/events", {"events": [{"type": "nap", "date": days[0], "at": 1}]}).status_code == 422


def test_morning_proof_points_streak_sick_pause_and_ownership():
    with TestClient(app) as client:
        a, b = _user(client), _user(client, "Other Person")
        days = [(date.today() - timedelta(days=k)).isoformat() for k in range(4, -1, -1)]          # 5 days, oldest first
        wakes = [{"type": "wake", "date": d, "set": "06:00", "late_min": 2, "snoozes": 0, "at": 1_700_000_000_000 + i} for i, d in enumerate(days)]
        assert a("POST", "/wake/events", {"events": wakes}).json()["streak"] == 5
        proofs = [
            {"type": "proof", "date": days[0], "result": "ontime", "rings": 0, "steps": ["brush", "bath", "towel"], "at": 1_700_000_100_000},
            {"type": "proof", "date": days[1], "result": "late", "rings": 2, "busy": 1, "steps": ["brush", "bath"], "at": 1_700_000_100_001},
            {"type": "proof", "date": days[2], "result": "sick", "at": 1_700_000_100_002},
            {"type": "proof", "date": days[3], "result": "ontime", "at": 1_700_000_100_003},
        ]
        r = a("POST", "/wake/events", {"events": proofs}).json()
        assert r["saved"] == 4 and r["points"] == 20 + 5 + 20                     # sick earns nothing
        assert r["streak"] == 4 and r["best"] == 4                                # the sick day is paused, not counted or broken
        assert r["week_proofs"] == 2 and r["week_proof_days"] == 3                # sick days are left out
        assert any("Brushed and bathed by the deadline: 2 of 3" in c for c in r["coach"])
        again = a("POST", "/wake/events", {"events": proofs}).json()
        assert again["saved"] == 0 and again["points"] == 0                       # once per day
        missed = a("POST", "/wake/events", {"events": [{"type": "proof", "date": days[4], "result": "missed", "rings": 12, "at": 1_700_000_100_004}]}).json()
        # a missed proof breaks that day: best is recounted from the log (days 1, 2, 4; the sick day 3 is paused)
        assert missed["points"] == 0 and missed["streak"] == 0 and missed["best"] == 3
        assert b("GET", "/wake/stats").json()["week_proof_days"] == 0             # B sees nothing of A's
        bad = {"type": "proof", "date": days[0], "result": "napped", "at": 1}
        assert a("POST", "/wake/events", {"events": [bad]}).status_code == 422
        assert client.post("/api/v1/wake/events", json={"events": proofs}).status_code == 401


def test_chat_alarm_request_returns_a_card_and_changes_nothing():
    with TestClient(app) as client:
        a = _user(client)
        r = a("POST", "/chat", {"message": "Wake me up at 6:30 every day with bath and 12 squats"}).json()
        card = r["device_actions"][0]
        assert card["type"] == "alarm" and card["alarm"]["hour"] == 6 and card["alarm"]["minute"] == 30
        assert card["alarm"]["days"] == [1, 2, 3, 4, 5, 6, 7] and card["alarm"]["steps"] == ["bath", "squats"] and card["alarm"]["reps"] == 12
        assert "Set alarm" in r["reply"] and not r["actions_completed"] and not r["actions_proposed"]
        assert a("GET", "/tasks").json() == []                                 # nothing saved on the server
        pm = a("POST", "/chat", {"message": "set an alarm for 7pm"}).json()["device_actions"][0]["alarm"]
        assert (pm["hour"], pm["minute"], pm["days"], pm["steps"]) == (19, 0, [], ["math"])
        assert a("POST", "/chat", {"message": "what time is my alarm usually?"}).json()["device_actions"] == []

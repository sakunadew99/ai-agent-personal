"""Time-zone regressions: the SQLite test database keeps instants like PostgreSQL does, and "once a day" uses your midnight."""
import uuid
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import select

from app.core.database import SessionLocal
from app.models.entities import Flashcard, User
from app.services import language

TZ = ZoneInfo("Asia/Colombo")


def _user(db) -> User:
    u = User(email=f"tz.{uuid.uuid4().hex[:8]}@example.com", password_hash="x", full_name="Time Zone")
    db.add(u); db.flush()
    return u


def test_stored_times_keep_their_instant_and_compare_correctly():
    from app.main import app  # noqa: F401  - creates the tables
    from fastapi.testclient import TestClient
    with TestClient(app):
        pass
    with SessionLocal() as db:
        u = _user(db)
        local_half_past_midnight = datetime(2026, 12, 11, 0, 30, tzinfo=TZ)              # = 10 Dec 19:00 UTC
        db.add(Flashcard(user_id=u.id, deck="tz-test", front="a", back="b", due_at=local_half_past_midnight))
        db.commit()
        row = db.scalar(select(Flashcard).where(Flashcard.user_id == u.id))
        assert row.due_at == local_half_past_midnight and row.due_at.tzinfo is not None   # same instant, aware
        start_of_day = datetime(2026, 12, 11, 0, 0, tzinfo=TZ)
        assert db.scalar(select(Flashcard.id).where(Flashcard.user_id == u.id, Flashcard.due_at >= start_of_day)) == row.id


def test_daily_words_are_once_per_local_day_even_after_midnight(monkeypatch):
    from app.main import app  # noqa: F401
    from fastapi.testclient import TestClient
    with TestClient(app):
        pass
    with SessionLocal() as db:
        u = _user(db)
        today = datetime.now(TZ).date()
        first = language.add_daily_cards(db, u.id, "german", today, tz=TZ)
        # the words were created 10 minutes after local midnight (= the previous UTC day)
        for c in db.scalars(select(Flashcard).where(Flashcard.user_id == u.id)).all():
            c.created_at = datetime.combine(today, datetime.min.time(), tzinfo=TZ) + timedelta(minutes=10)
        db.flush()
        again = language.add_daily_cards(db, u.id, "german", today, tz=TZ)
        assert first["added"] == 5 and again["added"] == 0 and again["added_today"] == 5
        assert isinstance(today, date)

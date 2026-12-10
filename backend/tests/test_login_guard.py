"""Sign-in attempt limit: wrong passwords per email and per IP, sign-ups per IP; stored in the database; fails open."""
import uuid

from fastapi.testclient import TestClient

from app.core.config import settings
from app.main import app
from app.services import login_guard


def _register(client, email, ip="10.0.0.1"):
    return client.post("/api/v1/auth/register", json={"email": email, "password": "Guard-test-pass-1", "full_name": "Guard Test"},
                       headers={"X-Forwarded-For": ip})


def _login(client, email, password, ip="10.0.0.1"):
    return client.post("/api/v1/auth/login", json={"email": email, "password": password}, headers={"X-Forwarded-For": ip})


def test_five_wrong_passwords_pause_that_email_only():
    with TestClient(app) as client:
        a, b = f"guard.{uuid.uuid4().hex[:8]}@example.com", f"guard.{uuid.uuid4().hex[:8]}@example.com"
        assert _register(client, a).status_code == 201 and _register(client, b).status_code == 201
        for _ in range(5):
            assert _login(client, a, "wrong-password-1").status_code == 401
        r = _login(client, a, "Guard-test-pass-1")                       # even the right password waits now
        assert r.status_code == 429 and "Try again in about" in r.json()["detail"]
        assert _login(client, b, "Guard-test-pass-1").status_code == 200   # another account isn't affected
        assert _login(client, a.upper(), "wrong").status_code == 429       # same email, any case


def test_a_successful_sign_in_resets_the_count():
    with TestClient(app) as client:
        a = f"guard.{uuid.uuid4().hex[:8]}@example.com"
        _register(client, a)
        for _ in range(4):
            _login(client, a, "wrong-password-1")
        assert _login(client, a, "Guard-test-pass-1").status_code == 200
        for _ in range(4):
            assert _login(client, a, "wrong-password-1").status_code == 401
        assert _login(client, a, "Guard-test-pass-1").status_code == 200


def test_ip_and_sign_up_limits(monkeypatch):
    monkeypatch.setattr(settings, "login_ip_max_failures", 3)
    monkeypatch.setattr(settings, "register_max_per_hour", 2)
    with TestClient(app) as client:
        ip = f"10.9.{uuid.uuid4().int % 250}.{uuid.uuid4().int % 250}"
        for i in range(3):
            assert _login(client, f"nobody{i}.{uuid.uuid4().hex[:6]}@example.com", "x-wrong-1", ip).status_code == 401
        assert _login(client, f"other.{uuid.uuid4().hex[:6]}@example.com", "x-wrong-1", ip).status_code == 429
        assert _register(client, f"r1.{uuid.uuid4().hex[:6]}@example.com", ip).status_code == 201
        assert _register(client, f"r2.{uuid.uuid4().hex[:6]}@example.com", ip).status_code == 201
        assert _register(client, f"r3.{uuid.uuid4().hex[:6]}@example.com", ip).status_code == 429


def test_fails_open_when_the_table_is_missing(monkeypatch):
    class Broken:
        def __enter__(self):
            raise RuntimeError("no such table: login_attempts")
        def __exit__(self, *a):
            return False
    monkeypatch.setattr(login_guard, "SessionLocal", lambda: Broken())
    with TestClient(app) as client:
        a = f"guard.{uuid.uuid4().hex[:8]}@example.com"
        assert _register(client, a).status_code == 201
        for _ in range(8):
            assert _login(client, a, "wrong-password-1").status_code == 401
        assert _login(client, a, "Guard-test-pass-1").status_code == 200


def test_password_is_never_stored():
    from sqlalchemy import select
    from app.core.database import SessionLocal
    from app.models.entities import LoginAttempt
    with TestClient(app) as client:
        a = f"guard.{uuid.uuid4().hex[:8]}@example.com"
        _register(client, a)
        _login(client, a, "super-secret-wrong-77")
    with SessionLocal() as db:
        rows = db.scalars(select(LoginAttempt).where(LoginAttempt.email == a)).all()
        assert rows and all("super-secret" not in (r.email + r.ip + r.kind) for r in rows)

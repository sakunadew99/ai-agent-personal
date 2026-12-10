"""Attempt limit for sign-in and sign-up (stops password guessing against the public API).

Rules (settings, 0 = off):
- an email with login_max_failures wrong passwords in the last login_window_minutes is paused until the window passes
  (a successful sign-in starts the count again);
- one client IP with login_ip_max_failures wrong passwords in the window is paused the same way;
- one client IP may create register_max_per_hour accounts an hour.
Kept in the database (login_attempts), not in memory, because on Vercel every request may hit a fresh instance.
Uses its own short session so a failed attempt is saved even though the request itself fails.
Fails open: if the table isn't there yet (migration not run) or the database hiccups, sign-in still works.
Only the email typed, an IP and success are stored, never the password; rows older than a day are deleted.
"""
from __future__ import annotations

import logging
import math
from datetime import timedelta

from fastapi import HTTPException, Request
from sqlalchemy import delete, func, select

from app.core.clock import as_utc, now_utc
from app.core.config import settings
from app.core.database import SessionLocal
from app.models.entities import LoginAttempt

log = logging.getLogger(__name__)


def client_ip(request: Request | None) -> str:
    """The caller's IP: Vercel / Caddy put it first in X-Forwarded-For; else the socket peer."""
    if request is None:
        return ""
    fwd = request.headers.get("x-forwarded-for", "")
    ip = fwd.split(",")[0].strip() if fwd else (request.client.host if request.client else "")
    return ip[:64]


def _wait_minutes(oldest) -> int:
    left = (oldest + timedelta(minutes=settings.login_window_minutes) - now_utc()).total_seconds()
    return max(1, math.ceil(left / 60))


def check(kind: str, email: str, ip: str) -> None:
    """Raise 429 if this attempt is over a limit."""
    try:
        with SessionLocal() as db:
            now = now_utc()
            if kind == "login":
                since = now - timedelta(minutes=settings.login_window_minutes)
                if settings.login_max_failures > 0 and email:
                    last_ok = db.scalar(select(func.max(LoginAttempt.created_at)).where(
                        LoginAttempt.kind == "login", LoginAttempt.email == email, LoginAttempt.success.is_(True)))
                    start = as_utc(last_ok) if last_ok is not None and as_utc(last_ok) > since else since
                    rows = db.scalars(select(LoginAttempt.created_at).where(
                        LoginAttempt.kind == "login", LoginAttempt.email == email, LoginAttempt.success.is_(False),
                        LoginAttempt.created_at > start).order_by(LoginAttempt.created_at)).all()
                    if len(rows) >= settings.login_max_failures:
                        _too_many(_wait_minutes(as_utc(rows[0])))
                if settings.login_ip_max_failures > 0 and ip:
                    rows = db.scalars(select(LoginAttempt.created_at).where(
                        LoginAttempt.kind == "login", LoginAttempt.ip == ip, LoginAttempt.success.is_(False),
                        LoginAttempt.created_at > since).order_by(LoginAttempt.created_at)).all()
                    if len(rows) >= settings.login_ip_max_failures:
                        _too_many(_wait_minutes(as_utc(rows[0])))
            elif kind == "register" and settings.register_max_per_hour > 0 and ip:
                n = db.scalar(select(func.count()).select_from(LoginAttempt).where(
                    LoginAttempt.kind == "register", LoginAttempt.ip == ip, LoginAttempt.created_at > now - timedelta(hours=1)))
                if (n or 0) >= settings.register_max_per_hour:
                    raise HTTPException(429, "Too many new accounts from this network. Try again in an hour.")
    except HTTPException:
        raise
    except Exception:  # noqa: BLE001 - fail open: a missing table or DB hiccup must not lock you out
        log.warning("login guard check skipped", exc_info=True)


def record(kind: str, email: str, ip: str, success: bool) -> None:
    """Save one attempt (own session + commit, so it sticks even when the request fails). Old rows are cleaned up."""
    try:
        with SessionLocal() as db:
            db.add(LoginAttempt(kind=kind, email=(email or "")[:320], ip=ip, success=success))
            if not success:
                db.execute(delete(LoginAttempt).where(LoginAttempt.created_at < now_utc() - timedelta(days=1)))
            db.commit()
    except Exception:  # noqa: BLE001
        log.warning("login guard record skipped", exc_info=True)


def _too_many(minutes: int) -> None:
    raise HTTPException(429, f"Too many sign-in attempts. Try again in about {minutes} minute{'s' if minutes != 1 else ''}.")

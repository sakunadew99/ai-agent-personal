"""Shared cache for PUBLIC data (YouTube/article feeds, learning radar, resource searches, DAAD and job listings).

Two layers: this process's memory first, then the cache_entries table, so a serverless cold start (Vercel) reuses what
another instance already fetched instead of refetching every feed. One Store per service ("namespace").
Never put personal data here: rows are shared and not tied to a user.
Any database problem (table not migrated yet, connection hiccup) just means a miss: the caller fetches as before.
Values must be JSON-safe to reach the database; anything else stays in memory only.
"""
from __future__ import annotations

import hashlib
import json
import logging
import random
import threading
import time
from collections.abc import Callable
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import delete, select

from app.core.config import settings
from app.core.database import SessionLocal
from app.models.entities import CacheEntry

log = logging.getLogger(__name__)
MISS = object()
# In-memory SQLite (local tests) shares one connection between threads, so the database layer is off there;
# CI runs the tests on PostgreSQL with it on, and test_shared_cache.py turns it on for its own checks.
DB_ON = not settings.database_url.startswith("sqlite")


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _aware(dt: datetime) -> datetime:
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


class Store:
    def __init__(self, ns: str, ttl: int, max_items: int = 400):
        self.ns, self.ttl, self.max_items = ns, ttl, max_items
        self._mem: dict[str, tuple[float, Any]] = {}
        self._lock = threading.Lock()

    def _db_key(self, key: str) -> str:
        full = f"{self.ns}|{key}"
        return full if len(full) <= 180 else f"{self.ns}|#" + hashlib.sha1(full.encode()).hexdigest()

    def get(self, key: str) -> Any:
        """The cached value, or MISS."""
        with self._lock:
            hit = self._mem.get(key)
            if hit and hit[0] > time.time():
                return hit[1]
        if not DB_ON:
            return MISS
        try:
            with SessionLocal() as db:
                row = db.scalar(select(CacheEntry).where(CacheEntry.key == self._db_key(key)))
                if row is not None and _aware(row.expires_at) > _now():
                    value = (row.value or {}).get("v")
                    with self._lock:
                        self._mem[key] = (_aware(row.expires_at).timestamp(), value)
                    return value
        except Exception:  # noqa: BLE001 - a cache must never break the page
            log.debug("shared cache read skipped", exc_info=True)
        return MISS

    def put(self, key: str, value: Any, ttl: int | None = None) -> None:
        ttl = self.ttl if ttl is None else ttl
        with self._lock:
            if len(self._mem) >= self.max_items:
                self._mem.clear()
            self._mem[key] = (time.time() + ttl, value)
        if not DB_ON:
            return
        try:
            json.dumps(value, allow_nan=False)
        except (TypeError, ValueError):
            return                                       # not JSON-safe: memory only
        try:
            with SessionLocal() as db:
                full = self._db_key(key)
                expires = _now() + timedelta(seconds=ttl)
                row = db.scalar(select(CacheEntry).where(CacheEntry.key == full))
                if row is None:
                    db.add(CacheEntry(key=full, value={"v": value}, expires_at=expires))
                else:
                    row.value, row.expires_at, row.updated_at = {"v": value}, expires, _now()
                if random.random() < 0.05:                  # now and then, drop long-expired rows
                    db.execute(delete(CacheEntry).where(CacheEntry.expires_at < _now() - timedelta(days=2)))
                db.commit()
        except Exception:  # noqa: BLE001 - e.g. two instances saving the same key at once
            log.debug("shared cache write skipped", exc_info=True)

    def cached(self, key: str, compute: Callable[[], Any], ttl: int | None = None) -> Any:
        hit = self.get(key)
        if hit is not MISS:
            return hit
        value = compute()
        self.put(key, value, ttl)
        return value

    def items(self) -> list[tuple[str, Any]]:
        """Unexpired entries in this process's memory."""
        now = time.time()
        with self._lock:
            return [(k, v) for k, (exp, v) in self._mem.items() if exp > now]

    def clear(self) -> None:
        with self._lock:
            self._mem.clear()
        if not DB_ON:
            return
        try:
            with SessionLocal() as db:
                db.execute(delete(CacheEntry).where(CacheEntry.key.like(f"{self.ns}|%")))
                db.commit()
        except Exception:  # noqa: BLE001
            log.debug("shared cache clear skipped", exc_info=True)

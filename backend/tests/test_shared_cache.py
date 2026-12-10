"""Shared public-data cache: memory + database layers, survives a 'cold start', expiry, JSON-only, clear, fails soft."""
import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.services import shared_cache


@pytest.fixture
def db_on(monkeypatch):
    with TestClient(app):                       # creates the tables on the test database
        pass
    monkeypatch.setattr(shared_cache, "DB_ON", True)
    yield
    shared_cache.Store("t", 60).clear()


def test_a_fresh_instance_reads_what_another_saved(db_on):
    a = shared_cache.Store("t", 60)
    a.put("feed:1", [{"id": "v1", "title": "Learn"}])
    cold = shared_cache.Store("t", 60)             # a new serverless instance: empty memory
    assert cold.get("feed:1") == [{"id": "v1", "title": "Learn"}]
    assert cold.get("nothing") is shared_cache.MISS


def test_expired_entries_are_misses_and_none_is_a_real_value(db_on):
    s = shared_cache.Store("t", 60)
    s.put("gone", "x", ttl=-1)
    assert shared_cache.Store("t", 60).get("gone") is shared_cache.MISS
    s.put("wiki:none", None)
    assert shared_cache.Store("t", 60).get("wiki:none") is None


def test_cached_computes_once_and_long_keys_work(db_on):
    calls = []
    s = shared_cache.Store("t", 60)
    key = "q|" + "very long search " * 30
    assert s.cached(key, lambda: calls.append(1) or {"n": 1}) == {"n": 1}
    assert shared_cache.Store("t", 60).cached(key, lambda: calls.append(1) or {"n": 2}) == {"n": 1}
    assert calls == [1]


def test_non_json_values_stay_in_memory_only(db_on):
    s = shared_cache.Store("t", 60)
    s.put("obj", {1, 2})
    assert s.get("obj") == {1, 2}
    assert shared_cache.Store("t", 60).get("obj") is shared_cache.MISS


def test_clear_removes_only_its_namespace(db_on):
    a, b = shared_cache.Store("t", 60), shared_cache.Store("t2", 60)
    a.put("k", 1); b.put("k", 2)
    a.clear()
    assert shared_cache.Store("t", 60).get("k") is shared_cache.MISS
    assert shared_cache.Store("t2", 60).get("k") == 2
    b.clear()


def test_database_trouble_is_just_a_miss(monkeypatch):
    monkeypatch.setattr(shared_cache, "DB_ON", True)
    class Broken:
        def __enter__(self):
            raise RuntimeError("relation cache_entries does not exist")
        def __exit__(self, *a):
            return False
    monkeypatch.setattr(shared_cache, "SessionLocal", lambda: Broken())
    s = shared_cache.Store("t", 60)
    assert s.get("k") is shared_cache.MISS
    s.put("k", [1])                                # no exception
    assert s.get("k") == [1]                       # memory still works
    s.clear()


def test_daad_finds_a_course_from_a_cached_search_read_back_as_a_list():
    from datetime import date
    from app.services import daad
    raw = {"id": 4242, "courseName": "MSc Data Science", "academy": "TU Example", "city": "Berlin"}
    daad._cache.put("s|data science", [1, [raw]])          # what a JSON round trip gives back (tuple -> list)
    try:
        card = daad.find_course(4242, None, date(2026, 12, 10))
        assert card["id"] == 4242
    finally:
        daad.clear_cache()

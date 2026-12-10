import os
from collections.abc import Generator
from datetime import datetime, timezone

from sqlalchemy import create_engine, event
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker
from sqlalchemy.pool import NullPool, StaticPool

from app.core.config import settings


class Base(DeclarativeBase):
    pass


def _sqlite_utc_datetimes() -> None:
    """SQLite has no time zones: it stored "00:30+05:30" and "19:00 UTC" as plain text, so between midnight and 05:30 in
    Colombo a record saved "now" (UTC) fell into yesterday's range. Store every datetime as UTC and read it back as
    UTC, the way PostgreSQL's timestamptz behaves in production. Only SQLite (local dev and tests) is affected."""
    from sqlalchemy import types as sqltypes
    from sqlalchemy.dialects.sqlite import base as sqlite_base
    from sqlalchemy.dialects.sqlite import pysqlite

    class UTCDateTime(sqlite_base.DATETIME):
        def bind_processor(self, dialect):
            inner = super().bind_processor(dialect)

            def process(value):
                if isinstance(value, datetime) and value.tzinfo is not None:
                    value = value.astimezone(timezone.utc).replace(tzinfo=None)
                return inner(value) if inner else value
            return process

        def result_processor(self, dialect, coltype):
            inner = super().result_processor(dialect, coltype)
            aware = bool(getattr(self, "timezone", False))

            def process(value):
                value = inner(value) if inner else value
                if aware and isinstance(value, datetime) and value.tzinfo is None:
                    value = value.replace(tzinfo=timezone.utc)
                return value
            return process

    for dialect in (sqlite_base.SQLiteDialect, pysqlite.SQLiteDialect_pysqlite):
        dialect.colspecs = {**dialect.colspecs, sqltypes.DateTime: UTCDateTime}


def _engine():
    url = settings.database_url
    if url.startswith("sqlite"):
        _sqlite_utc_datetimes()
        return create_engine(
            url,
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
    if os.getenv("DB_NULLPOOL", "").lower() in {"1", "true", "yes"}:
        # Serverless (Vercel): no idle pooled connections per instance; the Supabase pooler does the pooling.
        # prepare_threshold=None keeps psycopg compatible with transaction-mode poolers too.
        return create_engine(url, poolclass=NullPool, connect_args={"prepare_threshold": None})
    return create_engine(url, pool_pre_ping=True)


engine = _engine()


@event.listens_for(engine, "connect")
def _sqlite_foreign_keys(dbapi_connection, _connection_record) -> None:
    if engine.dialect.name == "sqlite":
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()


SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)


def get_db() -> Generator[Session, None, None]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()

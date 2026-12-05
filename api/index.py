"""Vercel entrypoint: the Sakuna API and the MCP server (/mcp) as one Python function.

Used only by the *backend* Vercel project (Root Directory = repository root). The web frontend is a
separate Vercel project with Root Directory = apps/web.
"""
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "backend"))        # the backend package is named "app"
sys.path.insert(0, str(ROOT / "infra" / "render"))

os.environ.setdefault("SAKUNA_MCP_MAIN", str(ROOT / "mcp-service" / "app" / "main.py"))
os.environ.setdefault("DB_NULLPOOL", "true")      # serverless: open a DB connection per request, keep none idle
# The MCP server validates tokens by calling the API over HTTP: on Vercel that is this project's public URL.
_host = os.getenv("VERCEL_PROJECT_PRODUCTION_URL") or os.getenv("VERCEL_URL")
if _host:
    os.environ.setdefault("BACKEND_URL", f"https://{_host}")

from combined import app  # noqa: E402,F401

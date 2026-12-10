"""The Vercel backend's requirements.txt (repo root) must list every runtime package the API and MCP server need."""
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DEV_ONLY = {"pytest"}


def _names(path: Path) -> set[str]:
    out = set()
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.split("#", 1)[0].strip()
        if line and not line.startswith("-"):
            out.add(re.split(r"[\[<>=!~; ]", line, maxsplit=1)[0].lower().replace("_", "-"))
    return out


def test_vercel_requirements_cover_backend_and_mcp():
    vercel = _names(ROOT / "requirements.txt")
    needed = (_names(ROOT / "backend" / "requirements.txt") | _names(ROOT / "mcp-service" / "requirements.txt")) - DEV_ONLY
    assert not needed - vercel, f"add to requirements.txt (repo root): {sorted(needed - vercel)}"
    assert not any(line.strip().startswith("-r") for line in (ROOT / "requirements.txt").read_text(encoding="utf-8").splitlines()), \
        "Vercel can't parse -r includes"


def _pins(path: Path) -> dict[str, str]:
    out = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.split("#", 1)[0].strip()
        if line:
            name = re.split(r"[\[<>=!~; ]", line, maxsplit=1)[0].lower().replace("_", "-")
            out[name] = line.split("==", 1)[1].strip() if "==" in line else ""
    return out


def test_versions_are_pinned_and_the_same_everywhere():
    files = [ROOT / "requirements.txt", ROOT / "backend" / "requirements.txt", ROOT / "mcp-service" / "requirements.txt"]
    seen: dict[str, str] = {}
    for f in files:
        for name, version in _pins(f).items():
            assert version, f"{f.name}: pin {name} with == (a deploy must not pull an untested release)"
            assert seen.setdefault(name, version) == version, f"{name} is {version} in {f} but {seen[name]} elsewhere"

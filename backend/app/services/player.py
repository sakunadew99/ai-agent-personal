"""Sakuna's own YouTube player page, so videos play inside the app instead of jumping to the YouTube app.

The page lives on the API's own origin (`/api/v1/player/<id>`). YouTube embeds now refuse to play ("Error 153") when the
page that embeds them has no web origin, which is what an app's built-in viewer gives a bare embed link. Here the
embed sits inside a real https page, so it plays. The page holds no personal data and needs no login.

Feeds keep the real YouTube link in `youtube_url`; links coming back to us (save, add to My videos) are turned back
into the normal YouTube link before they are stored, so nothing in the database points at the player page.
"""
import html
import re

from starlette.requests import Request

ID = re.compile(r"^[A-Za-z0-9_-]{11}$")
_FIND = re.compile(r"(?:youtube(?:-nocookie)?\.com/(?:watch\?(?:[^#\s]*&)?v=|shorts/|embed/|live/)|youtu\.be/|/api/v1/player/)([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])")
_SEARCH = re.compile(r"youtube\.com/results", re.I)
_HOST = re.compile(r"^[A-Za-z0-9.-]{1,253}(:\d{1,5})?$")
PATH = "/api/v1/player/"


def video_id(url: str | None) -> str | None:
    """The 11-character video id in a YouTube watch / shorts / youtu.be / embed link (or our player link)."""
    if not url or _SEARCH.search(url):
        return None
    m = _FIND.search(url)
    return m.group(1) if m else None


def canonical(url: str) -> str:
    """Our player link back to the normal YouTube link; anything else unchanged."""
    if PATH in (url or ""):
        vid = video_id(url)
        if vid:
            return f"https://www.youtube.com/watch?v={vid}"
    return url


def base(request: Request) -> str:
    """https://<the host this request came to>, e.g. https://sakuna-api.vercel.app (http only for local dev)."""
    host = (request.headers.get("x-forwarded-host") or request.headers.get("host") or "").split(",")[0].strip()
    if not _HOST.match(host):
        return str(request.base_url).rstrip("/")
    local = host.split(":")[0] in ("localhost", "127.0.0.1", "testserver") or host.startswith(("10.", "192.168."))
    if not local:
        return f"https://{host}"                       # hosted: always https (the phone's viewer only opens https pages)
    proto = (request.headers.get("x-forwarded-proto") or "").split(",")[0].strip()
    return f"{proto if proto in ('http', 'https') else request.url.scheme}://{host}"


def link(root: str, vid: str) -> str:
    return f"{root}{PATH}{vid}"


def playable(obj, root: str, keys: tuple[str, ...] = ("url",)):
    """A copy of `obj` where every YouTube video link under `keys` opens our player; the real link goes to `youtube_url`.
    Search links and other sites are left alone. Never changes `obj` itself (feeds may be cached and shared)."""
    if isinstance(obj, list):
        return [playable(x, root, keys) for x in obj]
    if not isinstance(obj, dict):
        return obj
    out = {k: playable(v, root, keys) if isinstance(v, (dict, list)) else v for k, v in obj.items()}
    for k in keys:
        v = out.get(k)
        vid = video_id(v) if isinstance(v, str) else None
        if vid:
            out.setdefault("youtube_url", f"https://www.youtube.com/watch?v={vid}")
            out[k] = link(root, vid)
    return out


def page(vid: str) -> str:
    v = html.escape(vid, quote=True)
    return f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="referrer" content="strict-origin-when-cross-origin">
<title>Sakuna player</title>
<style>
html,body{{margin:0;height:100%;background:#000;color:#cfd8d3;font:14px system-ui,-apple-system,Segoe UI,Roboto,sans-serif}}
.wrap{{display:flex;flex-direction:column;min-height:100%}}
.frame{{position:relative;width:100%;aspect-ratio:16/9;max-height:100vh;background:#000}}
iframe{{position:absolute;inset:0;width:100%;height:100%;border:0}}
.bar{{display:flex;gap:10px;flex-wrap:wrap;justify-content:center;padding:14px 12px}}
a{{color:#39d98a;text-decoration:none;border:1px solid #2a3a32;border-radius:99px;padding:9px 14px;font-weight:700}}
p{{text-align:center;color:#7d8b84;font-size:12px;margin:0 16px 16px}}
@media (orientation:landscape){{.frame{{aspect-ratio:auto;height:100vh}}.bar,p{{display:none}}}}
</style></head>
<body><div class="wrap">
<div class="frame"><iframe src="https://www.youtube.com/embed/{v}?autoplay=1&playsinline=1&rel=0&modestbranding=1"
 title="YouTube video" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen
 referrerpolicy="strict-origin-when-cross-origin"></iframe></div>
<div class="bar"><a href="https://www.youtube.com/watch?v={v}" target="_top" rel="noopener">youtube.com</a>
<a href="vnd.youtube:{v}" rel="noopener">YouTube app</a></div>
<p>Playing inside Sakuna. Turn the phone sideways for full screen.</p>
</div></body></html>"""


HEADERS = {
    "Content-Security-Policy": "default-src 'none'; frame-src https://www.youtube.com https://www.youtube-nocookie.com; "
                               "style-src 'unsafe-inline'; img-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors *",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "public, max-age=86400",
}

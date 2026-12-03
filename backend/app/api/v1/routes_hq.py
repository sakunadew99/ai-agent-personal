"""Sakuna HQ (3D office): the scene page (static, no personal data), the office data and its dashboard, decorations, theme."""
from functools import lru_cache
from pathlib import Path

from fastapi import APIRouter, Depends
from fastapi.responses import HTMLResponse
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.deps import get_current_user
from app.models.entities import User
from app.schemas import dto

router = APIRouter()
SCENE = Path(__file__).resolve().parents[2] / "static" / "hq_scene.html"


@lru_cache(maxsize=1)
def _scene() -> str:
    return SCENE.read_text(encoding="utf-8")


@router.get("/hq/scene", response_class=HTMLResponse, include_in_schema=False)
def hq_scene():
    """The 3D office page. It holds no personal data: the app sends your numbers to it as messages."""
    return HTMLResponse(_scene(), headers={"Cache-Control": "public, max-age=600"})


@router.get("/hq")
def hq_data(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Everything the office shows (tasks, water, habits, sleep, mood, money level, roadmap, mail, learning, gym, points) + dashboard tiles."""
    from app.services import hq
    out = hq.data(db, user); db.commit(); return out


@router.get("/hq/shop")
def hq_shop(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    from app.services import hq
    return hq.shop(db, user.id)


@router.post("/hq/buy")
def hq_buy(data: dto.HqBuyIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Buy an office decoration with your points (no real money)."""
    from app.services import hq
    out = hq.buy(db, user.id, data.item); db.commit(); return out


@router.put("/hq/theme")
def hq_theme(data: dto.HqThemeIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    from app.services import hq
    out = hq.set_theme(db, user.id, data.theme); db.commit(); return out


@router.put("/hq/avatar")
def hq_avatar(data: dto.HqAvatarIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Your robot's colour (free) and the accessories it wears (bought with points)."""
    from app.services import hq
    out = hq.set_avatar(db, user.id, data.color, data.wear); db.commit(); return out


@router.get("/hq/replay")
def hq_replay(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Your last 7 days as a camera tour of the office (one line per room, from your own records)."""
    from app.services import hq
    return hq.replay(db, user)


ASSETS = {"furniture.glb": "model/gltf-binary", "robot.glb": "model/gltf-binary", "CREDITS.txt": "text/plain; charset=utf-8"}


@router.get("/hq/assets/{name}", include_in_schema=False)
def hq_asset(name: str):
    """CC0 3D models for the office (public, no personal data). Only the known files are served."""
    from fastapi import HTTPException
    from fastapi.responses import FileResponse
    if name not in ASSETS:
        raise HTTPException(404, "Not found")
    return FileResponse(SCENE.parent / "hq" / name, media_type=ASSETS[name],
                        headers={"Cache-Control": "public, max-age=604800", "Access-Control-Allow-Origin": "*"})

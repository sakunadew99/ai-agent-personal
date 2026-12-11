"""Today's sounds: sleep, positive and energy music plus Sinhala affirmations (YouTube), a new pick each day. Plain code."""
from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.clock import now_utc, zone
from app.core.database import get_db
from app.core.deps import get_current_user
from app.models.entities import User, UserProfile
from app.schemas import dto

router = APIRouter()


@router.get("/music/today")
def music_today(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Today's pick per category (sleep, positive, energy, Sinhala affirmations), more picks, new uploads, your favourites."""
    from app.services import music
    p = db.scalar(select(UserProfile).where(UserProfile.user_id == user.id))
    now = now_utc().astimezone(zone(p.timezone if p and p.timezone else "Asia/Colombo"))
    return music.today_view(db, user.id, now)


@router.post("/music/favourites", status_code=201)
def music_like(data: dto.MusicItemIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    from app.services import music
    out = music.like(db, user.id, data.model_dump()); db.commit(); return out


@router.delete("/music/favourites/{video_id}")
def music_unlike(video_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    from app.services import music
    out = music.unlike(db, user.id, video_id); db.commit(); return out


@router.post("/music/hidden/{video_id}")
def music_hide(video_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """"Not for me": never pick this video again."""
    from app.services import music
    out = music.hide(db, user.id, video_id); db.commit(); return out


@router.delete("/music/hidden")
def music_unhide(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    from app.services import music
    out = music.unhide_all(db, user.id); db.commit(); return out

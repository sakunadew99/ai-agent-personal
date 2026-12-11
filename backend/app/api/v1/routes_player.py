"""Sakuna's YouTube player page: a video plays inside the app's viewer instead of jumping to the YouTube app.
Public on purpose (the viewer has no login): the page holds only the video id from its address, no personal data."""
from fastapi import APIRouter, HTTPException
from fastapi.responses import HTMLResponse

from app.services import player

router = APIRouter()


@router.get("/player/{video_id}", response_class=HTMLResponse, include_in_schema=False)
def player_page(video_id: str):
    if not player.ID.match(video_id):
        raise HTTPException(404, "Not found")
    return HTMLResponse(player.page(video_id), headers=player.HEADERS)

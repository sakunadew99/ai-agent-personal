"""Life coach routes: journal -> suggestions, "how to do this well", weekly patterns, think-it-through, feedback.
Suggestions only: the phone creates things with the normal endpoints when you tap ＋."""
import uuid
from datetime import date

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.deps import get_current_user
from app.models.entities import User
from app.schemas import dto

router = APIRouter()


@router.get("/lifecoach/journal/{day}")
def coach_journal(day: date, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Things noticed in that day's journal entry: tasks, habits, routines, screens to open (suggestions only)."""
    from app.services import life_coach
    out = life_coach.journal_suggestions(db, user, day); db.commit(); return out


@router.post("/lifecoach/howto")
def coach_howto(data: dto.HowToIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """How to do a task or routine step well: steps, time, 2-minute start, best tip, mistakes, a creative way."""
    from app.services import life_coach
    out = life_coach.howto(db, user, data.title, data.context, data.lang); db.commit(); return out


@router.post("/lifecoach/howto/save")
def coach_howto_save(data: dto.HowToSaveIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Save the guide's steps as a checklist on your task, or as how-to text on your routine step."""
    from app.services import life_coach
    out = life_coach.save_howto(db, user.id, data.target, uuid.UUID(str(data.id)), data.steps); db.commit(); return out


@router.post("/lifecoach/feedback")
def coach_feedback(data: dto.CoachFeedbackIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    from app.services import life_coach
    out = life_coach.feedback(db, user.id, data.useful, data.style); db.commit(); return out


@router.get("/lifecoach/patterns")
def coach_patterns(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """This week's patterns from your journal, sleep, phone use, workouts and tasks, each with a small experiment."""
    from app.services import life_coach
    return {"patterns": life_coach.patterns(db, user.id)}


@router.post("/lifecoach/think")
def coach_think(data: dto.ThinkIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    from app.services import life_coach
    out = life_coach.think(db, user, data.problem, data.method); db.commit(); return out


# ---------------- weekly experiment: one small change for 7 days, ticked daily, then reviewed

def _today(db: Session, user: User):
    from app.services.wellbeing import _today as today
    return today(db, user.id)


@router.get("/experiment")
def experiment_view(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """The running experiment (days ticked, before/during numbers) or ideas for one, and past results."""
    from app.services import experiments
    return experiments.view(db, user.id, _today(db, user))


@router.post("/experiment", status_code=201)
def experiment_start(data: dto.ExperimentIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    from app.services import experiments
    out = experiments.start(db, user.id, _today(db, user), data.title, data.why, data.target_days); db.commit(); return out


@router.post("/experiment/check")
def experiment_check(data: dto.ExperimentCheckIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    from app.services import experiments
    out = experiments.check(db, user.id, _today(db, user), data.day, data.done); db.commit(); return out


@router.post("/experiment/finish")
def experiment_finish(data: dto.ExperimentFinishIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Keep / tweak / drop. "Keep" with make_habit adds it to your habits (your tap is the approval)."""
    from app.services import experiments
    out = experiments.finish(db, user.id, _today(db, user), data.verdict, data.note, data.make_habit); db.commit(); return out

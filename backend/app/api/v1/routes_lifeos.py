"""Life OS phases: routines and meals, exam coach, AI workers, about you, news, investing, compass, journal."""
import uuid
from datetime import date


from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Request, UploadFile, File
from sqlalchemy import select, func
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.deps import get_current_user, owned
from app.models.entities import (
    User,
)
from app.schemas import dto
from app.services.audit import audit
from app.core.clock import as_utc, now_utc

from app.api.v1.router import profile_for  # noqa: E402  (shared helpers)

router = APIRouter()


# ---------- Life OS Phase 1: routines, checklists, meals, day / week / month ----------
# Static paths come before /routines/{routine_id} so "today", "week" etc. are never read as an id.

from app.services import routines as routine_svc  # noqa: E402


def _day_or_today(db: Session, user: User, day: date | None) -> date:
    return day or routine_svc.today_for(db, user.id)


@router.get("/routines/today")
def routines_today(day: date | None = None, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    return routine_svc.day_view(db, user.id, _day_or_today(db, user, day))


@router.get("/routines/week")
def routines_week(start: date | None = None, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    from app.core import cache
    return cache.cached(user.id, f"week:{start}", lambda: routine_svc.week_view(db, user.id, start))


@router.get("/routines/month")
def routines_month(month: str | None = Query(None, pattern=r"^\d{4}-\d{2}$"), db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    from app.core import cache
    return cache.cached(user.id, f"month:{month}", lambda: routine_svc.month_view(db, user.id, month))


@router.post("/routines/starter", status_code=201)
def routines_starter(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    added = routine_svc.load_starter(db, user.id); db.commit()
    return {"added": len(added), "routines": [routine_svc.routine_out(db, r) for r in routine_svc._routines(db, user.id, active_only=False)]}


@router.get("/routines")
def routines_list(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    return [routine_svc.routine_out(db, r) for r in routine_svc._routines(db, user.id, active_only=False)]


@router.post("/routines", status_code=201)
def routines_create(data: dto.RoutineIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    row = routine_svc.save_routine(db, user.id, data); db.commit(); return routine_svc.routine_out(db, row)


@router.patch("/routines/{routine_id}")
def routines_update(routine_id: uuid.UUID, data: dto.RoutineUpdate, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    row = routine_svc.save_routine(db, user.id, data, routine_svc.owned_routine(db, user.id, routine_id)); db.commit()
    return routine_svc.routine_out(db, row)


@router.delete("/routines/{routine_id}")
def routines_delete(routine_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    row = routine_svc.owned_routine(db, user.id, routine_id)
    audit(db, user.id, "routine.delete", "routine", row.id); db.delete(row); db.commit(); return {"deleted": True}


@router.get("/routines/templates")
def routines_templates(user: User = Depends(get_current_user)):
    """Ready-made guided routines: brushing, bath, breakfast, skin care, quick workout, breathing, wind-down…"""
    from app.services import guided
    return guided.templates_out()


@router.post("/routines/templates/{key}", status_code=201)
def routines_from_template(key: str, data: dto.TemplateIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """A new routine from a template, or (routine_id) its steps added to one of your routines."""
    from app.services import guided
    row = guided.add_template(db, user.id, key, data.routine_id); db.commit(); return routine_svc.routine_out(db, row)


@router.get("/routines/{routine_id}/fit")
def routines_fit(routine_id: uuid.UUID, minutes: int = Query(ge=1, le=600), db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Which steps fit into N minutes (essential steps first, using your real step times)."""
    from app.services import guided
    return guided.fit(db, routine_svc.owned_routine(db, user.id, routine_id), minutes)


@router.post("/routines/steps/{step_id}/time", status_code=201)
def routines_step_time(step_id: uuid.UUID, data: dto.StepTimeIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """How long a guided step took (Play mode sends this), so Sakuna learns your real times."""
    from app.services import guided
    out = guided.log_time(db, user.id, step_id, data.seconds, data.day or routine_svc.today_for(db, user.id)); db.commit(); return out


@router.get("/routines/hand-today")
def routines_hand(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    from app.services import guided
    return {"hand": guided.hand_today(routine_svc.today_for(db, user.id))}


@router.post("/routines/{routine_id}/days/{day}/steps/{step_id}")
def routines_tick(routine_id: uuid.UUID, day: date, step_id: uuid.UUID, data: dto.StepTickIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    out = routine_svc.tick(db, routine_svc.owned_routine(db, user.id, routine_id), day, step_id, data.done); db.commit(); return out


@router.post("/routines/{routine_id}/days/{day}/mode")
def routines_mode(routine_id: uuid.UUID, day: date, data: dto.RunModeIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    out = routine_svc.set_mode(db, routine_svc.owned_routine(db, user.id, routine_id), day, data.mode); db.commit(); return out


@router.post("/routines/{routine_id}/days/{day}/skip")
def routines_skip(routine_id: uuid.UUID, day: date, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    out = routine_svc.skip(db, routine_svc.owned_routine(db, user.id, routine_id), day); db.commit(); return out


@router.post("/meals/photo")
def meals_photo(data: dto.MealPhotoIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """What's on the plate, from a photo (a suggestion for the meal form; nothing is saved and the photo isn't kept)."""
    from app.services import meal_photo
    out = meal_photo.estimate(db, user.id, data.image_base64, data.mime); db.commit(); return out


@router.post("/meals", status_code=201)
def meals_create(data: dto.MealIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    row = routine_svc.log_meal(db, user.id, data); db.commit(); return routine_svc.meal_out(row)


@router.delete("/meals/{meal_id}")
def meals_delete(meal_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    from app.models.entities import MealLog
    row = owned(db, MealLog, user.id, meal_id); db.delete(row); db.commit(); return {"deleted": True}


@router.get("/meals")
def meals_list(day: date | None = None, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    from app.models.entities import MealLog
    selected = _day_or_today(db, user, day)
    rows = db.scalars(select(MealLog).where(MealLog.user_id == user.id, MealLog.local_date == selected).order_by(MealLog.created_at)).all()
    return [routine_svc.meal_out(r) for r in rows]


# ---------- Life OS Phase 3: exam coach (IELTS, Goethe German) ----------

from app.services import exams as exam_svc  # noqa: E402


@router.get("/exams")
def exams_list(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    from app.core import cache
    plans = exam_svc.ensure_defaults(db, user.id); db.commit()
    return cache.cached(user.id, "exams", lambda: [exam_svc.plan_out(db, p) for p in plans])


@router.get("/exams/status")
def exams_status(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    text = exam_svc.status_text(db, user.id); db.commit(); return {"text": text}


@router.patch("/exams/{plan_id}")
def exams_update(plan_id: uuid.UUID, data: dto.ExamPlanUpdate, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    plan = exam_svc.update_plan(db, exam_svc.owned_plan(db, user.id, plan_id), data.model_dump(exclude_unset=True)); db.commit()
    return exam_svc.plan_out(db, plan)


@router.post("/exams/{plan_id}/log", status_code=201)
def exams_log(plan_id: uuid.UUID, data: dto.ExamLogIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    plan = exam_svc.owned_plan(db, user.id, plan_id)
    exam_svc.log_study(db, plan, data.skill, data.minutes, data.kind, data.note, data.local_date); db.commit()
    return exam_svc.plan_out(db, plan)


@router.post("/exams/{plan_id}/scores", status_code=201)
def exams_score(plan_id: uuid.UUID, data: dto.ExamScoreIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    plan = exam_svc.owned_plan(db, user.id, plan_id)
    exam_svc.add_score(db, plan, data.skill, data.score, data.taken_on, data.source, data.note); db.commit()
    return exam_svc.plan_out(db, plan)


@router.get("/exams/{plan_id}/scores")
def exams_scores(plan_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Every score you saved for this plan (newest first), so a wrong one can be deleted."""
    from app.models.entities import ExamScore
    plan = exam_svc.owned_plan(db, user.id, plan_id)
    rows = db.scalars(select(ExamScore).where(ExamScore.plan_id == plan.id).order_by(ExamScore.taken_on.desc(), ExamScore.created_at.desc()).limit(100)).all()
    return [{"id": r.id, "skill": r.skill, "score": r.score, "taken_on": r.taken_on, "source": r.source, "note": r.note} for r in rows]


@router.delete("/exams/{plan_id}/scores/{score_id}")
def exams_score_delete(plan_id: uuid.UUID, score_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    from app.models.entities import ExamScore
    plan = exam_svc.owned_plan(db, user.id, plan_id)
    row = db.get(ExamScore, score_id)
    if row is None or row.plan_id != plan.id: raise HTTPException(404, "Score not found")
    db.delete(row); db.commit(); return exam_svc.plan_out(db, plan)


@router.post("/exams/{plan_id}/feedback", status_code=201)
def exams_feedback(plan_id: uuid.UUID, data: dto.ExamFeedbackIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    plan = exam_svc.owned_plan(db, user.id, plan_id)
    out = exam_svc.feedback(db, plan, data.mode, data.prompt, data.answer, data.task, data.seconds, data.grammar_check); db.commit(); return out


@router.get("/exams/{plan_id}/practice")
def exams_practice(plan_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    from app.models.entities import ExamLog
    plan = exam_svc.owned_plan(db, user.id, plan_id)
    rows = db.scalars(select(ExamLog).where(ExamLog.plan_id == plan.id, ExamLog.kind.in_(("writing", "speaking")))
                      .order_by(ExamLog.created_at.desc()).limit(15)).all()
    return [{"id": r.id, "kind": r.kind, "skill": r.skill, "local_date": r.local_date, "prompt": r.prompt, "answer": r.answer,
             "feedback": r.feedback, "estimated_score": r.estimated_score, "used_ai": r.used_ai} for r in rows]


@router.delete("/exams/practice/{log_id}")
def exams_practice_delete(log_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    from app.models.entities import ExamLog
    row = db.get(ExamLog, log_id)
    if row is None or row.user_id != user.id: raise HTTPException(404, "Practice not found")
    db.delete(row); db.commit(); return {"deleted": True}


# ---------- Life OS Phase 4: AI workers ----------

from app.services import ai_workers as worker_svc  # noqa: E402


@router.get("/workers")
def workers_list(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    rows = worker_svc.ensure_workers(db, user.id); tz = worker_svc._tz(db, user.id); db.commit()
    return [worker_svc.worker_out(db, w, tz) for w in rows]


@router.get("/workers/today")
def workers_today(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    out = worker_svc.today_view(db, user.id); db.commit(); return out


@router.patch("/workers/{key}")
def workers_update(key: str, data: dto.WorkerUpdate, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    w = worker_svc.update_worker(db, worker_svc.owned_worker(db, user.id, key), data.model_dump(exclude_unset=True)); db.commit()
    return worker_svc.worker_out(db, w, worker_svc._tz(db, user.id))


@router.post("/workers/{key}/run")
def workers_run(key: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    note = worker_svc.run_worker(db, worker_svc.owned_worker(db, user.id, key), notify=False); db.commit()
    return worker_svc.note_out(note)


@router.post("/workers/notes/{note_id}/act")
def workers_note_act(note_id: uuid.UUID, data: dto.WorkerActIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    out = worker_svc.act(db, worker_svc.owned_note(db, user.id, note_id), data.action_id); db.commit(); return out


@router.post("/workers/notes/{note_id}/feedback")
def workers_note_feedback(note_id: uuid.UUID, data: dto.WorkerFeedbackIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    note = worker_svc.owned_note(db, user.id, note_id)
    note.feedback = data.feedback; note.updated_at = now_utc()
    audit(db, user.id, "worker.feedback", "worker_note", note.id, {"feedback": data.feedback}); db.commit()
    return worker_svc.note_out(note)


# ---------- Life OS Phase 5: learns you ----------

from app.services import you as you_svc  # noqa: E402


@router.get("/you")
def you_view(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    from app.core import cache
    return cache.cached(user.id, "you", lambda: _you_compute(db, user))


def _you_compute(db: Session, user: User) -> dict:
    from app.models.entities import InsightReport
    from app.services.ai_client import cache_stats
    p = you_svc.profile(db, user.id)
    found = you_svc.findings(p)
    latest = db.scalar(select(InsightReport).where(InsightReport.user_id == user.id).order_by(InsightReport.week_start.desc()).limit(1))
    return {"profile": p, "findings": found, "change": you_svc.one_change(p, found), "preferences": you_svc.preferences_text(db, user.id),
            "latest_report": you_svc.report_out(latest) if latest else None, "cache": cache_stats(db, user.id)}


@router.post("/you/report", status_code=201)
def you_report(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    row = you_svc.build_report(db, user.id); db.commit(); return you_svc.report_out(row)


@router.get("/you/reports")
def you_reports(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    from app.models.entities import InsightReport
    rows = db.scalars(select(InsightReport).where(InsightReport.user_id == user.id).order_by(InsightReport.week_start.desc()).limit(12)).all()
    return [you_svc.report_out(r) for r in rows]


@router.post("/you/reports/{report_id}/memory")
def you_report_memory(report_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    out = you_svc.save_to_memory(db, you_svc.owned_report(db, user.id, report_id)); db.commit(); return out


# ---------- Life OS Phase 6: news and ideas digest ----------

from app.services import news as news_svc  # noqa: E402


def _refresh_news_later(user_id) -> None:
    """Runs after the response: fetch stale feeds without making the screen wait."""
    from app.core.database import SessionLocal
    try:
        with SessionLocal() as db:
            news_svc.refresh(db, user_id)
            db.commit()
    except Exception:  # noqa: BLE001 - background refresh is best-effort
        import logging
        logging.getLogger(__name__).exception("background news refresh failed")


@router.get("/news")
def news_view(background: BackgroundTasks, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Today's digest (built from stories already fetched; refreshing the feeds is a separate call) and the ranked list."""
    from app.models.entities import NewsDigest, NewsSource
    sources = news_svc.ensure_sources(db, user.id)
    today = routine_svc.today_for(db, user.id)
    digest = db.scalar(select(NewsDigest).where(NewsDigest.user_id == user.id, NewsDigest.local_date == today))
    if digest is None:
        digest = news_svc.build_digest(db, user.id, today, use_ai=False)
    names = {s.id: s.name for s in db.scalars(select(NewsSource).where(NewsSource.user_id == user.id)).all()}
    items = [news_svc.item_out(r, s, names) for r, s in news_svc.ranked(db, user.id, hours=72, limit=30)]
    stale = any(s.active and (s.last_fetched_at is None or as_utc(s.last_fetched_at) < now_utc() - news_svc.FETCH_EVERY) for s in sources)
    out = {"digest": news_svc.digest_out(digest), "items": items, "sources": [news_svc.source_out(s) for s in sources],
           "interests": news_svc.interests(db, user.id), "refreshing": stale}
    db.commit()
    if stale:
        background.add_task(_refresh_news_later, user.id)
    return out


@router.post("/news/refresh")
def news_refresh(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    result = news_svc.refresh(db, user.id, force=True)
    digest = news_svc.build_digest(db, user.id)
    db.commit(); return {**result, "digest": news_svc.digest_out(digest)}


@router.put("/news/interests")
def news_interests(data: dto.NewsInterestsIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    profile = profile_for(db, user)
    profile.news_interests = sorted({i.strip() for i in data.interests if i.strip()}, key=str.lower)
    profile.updated_at = now_utc()
    db.commit(); return {"interests": profile.news_interests}


@router.post("/news/sources", status_code=201)
def news_source_add(data: dto.NewsSourceIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    news_svc.ensure_sources(db, user.id)
    src = news_svc.add_source(db, user.id, data.name, data.url, data.topic); db.commit(); return news_svc.source_out(src)


@router.patch("/news/sources/{source_id}")
def news_source_update(source_id: uuid.UUID, data: dto.NewsSourceUpdate, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    src = news_svc.owned_source(db, user.id, source_id); src.active = data.active; db.commit(); return news_svc.source_out(src)


@router.delete("/news/sources/{source_id}")
def news_source_delete(source_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    src = news_svc.owned_source(db, user.id, source_id)
    audit(db, user.id, "news.source_delete", "news_source", src.id); db.delete(src); db.commit(); return {"deleted": True}


@router.post("/news/items/{item_id}/{action}")
def news_item_action(item_id: uuid.UUID, action: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    if action not in ("save", "task", "dismiss"): raise HTTPException(404, "Unknown action")
    out = news_svc.item_action(db, news_svc.owned_item(db, user.id, item_id), action); db.commit(); return out


# ---------- Life OS Phase 7: CSE investing assistant ----------

from app.services import invest as invest_svc  # noqa: E402


def _invest_view(db: Session, user: User) -> dict:
    from app.models.entities import StockAlert, StockPrice
    last = db.scalar(select(func.max(StockPrice.trade_date)).where(StockPrice.user_id == user.id))
    alerts = db.scalars(select(StockAlert).where(StockAlert.user_id == user.id).order_by(StockAlert.created_at.desc()).limit(20)).all()
    return {"portfolio": invest_svc.holdings(db, user.id), "watchlist": invest_svc.watch_out(db, user.id),
            "alerts": [{"id": a.id, "symbol": a.symbol, "rule": a.rule, "date": a.trade_date, "message": a.message, "status": a.status} for a in alerts],
            "last_price_date": last, "disclaimer": invest_svc.DISCLAIMER}


@router.get("/invest")
def invest_view(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    from app.core import cache
    return cache.cached(user.id, "invest", lambda: _invest_view(db, user))


@router.post("/invest/fetch")
def invest_fetch(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    out = invest_svc.fetch_cse(db, user.id); alerts = invest_svc.evaluate(db, user.id); db.commit()
    return {**out, "new_alerts": len(alerts), **_invest_view(db, user)}


@router.post("/invest/upload")
async def invest_upload(file: UploadFile = File(...), kind: str = Query("auto", pattern="^(auto|prices|trades)$"), trade_date: date | None = None,
                        db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    content = await file.read(invest_svc.MAX_UPLOAD + 1)
    out = invest_svc.import_table(db, user.id, content, file.filename or "upload.csv", kind, trade_date)
    alerts = invest_svc.evaluate(db, user.id); db.commit()
    return {**out, "new_alerts": len(alerts)}


@router.post("/invest/portfolio/preview")
async def invest_portfolio_preview(file: UploadFile = File(...), user: User = Depends(get_current_user)):
    """Read an ATrad 'Client Portfolio' PDF (or CSV / text) and show the holdings found. Nothing is saved yet."""
    from app.services import portfolio_ai
    content = await file.read(5 * 1024 * 1024 + 1)
    if len(content) > 5 * 1024 * 1024:
        raise HTTPException(413, "File is larger than 5 MB")
    rows = portfolio_ai.read_portfolio_file(content, file.filename or "portfolio")
    return {"rows": rows, "count": len(rows), "total_cost": round(sum(r["total_cost"] or 0 for r in rows), 2)}


@router.post("/invest/portfolio/preview-json")
def invest_portfolio_preview_json(data: dto.PortfolioFileIn, user: User = Depends(get_current_user)):
    """Same as /invest/portfolio/preview, with the file as base64 JSON (more reliable from phones)."""
    import base64
    import binascii
    from app.services import portfolio_ai
    try:
        content = base64.b64decode(data.data_base64.split(",", 1)[-1], validate=False)
    except (binascii.Error, ValueError) as exc:
        raise HTTPException(422, "The file couldn't be read. Pick it again.") from exc
    if len(content) > 5 * 1024 * 1024:
        raise HTTPException(413, "File is larger than 5 MB")
    rows = portfolio_ai.read_portfolio_file(content, data.filename)
    return {"rows": rows, "count": len(rows), "total_cost": round(sum(r["total_cost"] or 0 for r in rows), 2)}


@router.post("/invest/portfolio/import")
def invest_portfolio_import(data: dto.PortfolioImportIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Save your holdings as opening positions at your average price (replaces the previous import, keeps your own trades)."""
    from app.services import portfolio_ai
    out = portfolio_ai.save_opening_positions(db, user.id, [r.model_dump(mode="json") for r in data.rows],
                                              data.as_of or routine_svc.today_for(db, user.id), data.replace)
    audit(db, user.id, "invest.portfolio_import", "stock_trades", None, {"saved": out["saved"]})
    invest_svc.evaluate(db, user.id); db.commit()
    return {**out, **_invest_view(db, user)}


@router.post("/invest/holdings", status_code=201)
def invest_add_holding(data: dto.PortfolioRowIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Add one share you already own (symbol, quantity, average cost) without its full trade history."""
    from app.services import portfolio_ai
    portfolio_ai.save_opening_positions(db, user.id, [data.model_dump(mode="json")], routine_svc.today_for(db, user.id), replace=False)
    db.commit(); return _invest_view(db, user)


@router.get("/invest/review")
def invest_review(ai: bool = False, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Daily review of every holding: trend, RSI, momentum, a 2-week statistical forecast, news, oil / rupee / ASPI context,
    and a suggestion with reasons. Not financial advice; Sakuna never trades."""
    from app.services import portfolio_ai
    out = portfolio_ai.review(db, user.id, use_ai=ai); db.commit(); return out


@router.get("/schedule/suggest")
def schedule_suggest(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Your real office, gym, wake and sleep times from the last 4 weeks of logs. A suggestion only: confirm via PATCH /profile."""
    from app.services import schedule_detect
    return schedule_detect.suggest(db, user.id)


@router.get("/invest/performance")
def invest_performance(months: int = Query(default=12, ge=3, le=12), db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Monthly % change of your current holdings against the ASPI (plain arithmetic, no AI)."""
    from app.services import portfolio_ai
    return portfolio_ai.performance(db, user.id, months)


@router.get("/invest/dividends")
def invest_dividends(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Recorded dividends: 12-month calendar, per-share totals, yield on cost and on today's value."""
    from app.services import portfolio_ai
    return portfolio_ai.dividends(db, user.id)


@router.post("/invest/import-text")
def invest_import_text(data: dto.ImportTextIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    out = invest_svc.import_table(db, user.id, data.text.encode("utf-8"), "pasted.csv", data.kind, data.trade_date)
    alerts = invest_svc.evaluate(db, user.id); db.commit()
    return {**out, "new_alerts": len(alerts)}


@router.post("/invest/prices", status_code=201)
def invest_manual_price(data: dto.ManualPriceIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    day = data.trade_date or routine_svc.today_for(db, user.id)
    invest_svc.store_prices(db, user.id, day, [{"symbol": data.symbol, "close": data.close}], "manual")
    invest_svc.evaluate(db, user.id); db.commit(); return _invest_view(db, user)


@router.get("/invest/trades")
def invest_trades(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    from app.models.entities import StockTrade
    rows = db.scalars(select(StockTrade).where(StockTrade.user_id == user.id).order_by(StockTrade.trade_date.desc(), StockTrade.created_at.desc()).limit(300)).all()
    return [{"id": t.id, "symbol": t.symbol, "date": t.trade_date, "side": t.side, "quantity": t.quantity, "price": t.price, "fees": t.fees,
             "note": t.note, "source": t.source} for t in rows]


@router.post("/invest/trades", status_code=201)
def invest_trade_add(data: dto.StockTradeIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    from app.models.entities import StockTrade
    row = StockTrade(user_id=user.id, symbol=invest_svc.norm_symbol(data.symbol), trade_date=data.trade_date, side=data.side, quantity=data.quantity,
                     price=data.price, fees=data.fees, note=data.note, source="manual")
    db.add(row); db.flush(); audit(db, user.id, "invest.trade", "stock_trade", row.id, {"side": data.side})
    invest_svc.evaluate(db, user.id); db.commit(); return _invest_view(db, user)


@router.delete("/invest/trades/{trade_id}")
def invest_trade_delete(trade_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    from app.models.entities import StockTrade
    row = owned(db, StockTrade, user.id, trade_id)
    audit(db, user.id, "invest.trade_delete", "stock_trade", row.id); db.delete(row); db.commit(); return _invest_view(db, user)


@router.put("/invest/watch/{symbol}")
def invest_watch_set(symbol: str, data: dto.WatchIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    invest_svc.upsert_watch(db, user.id, symbol, data.model_dump(exclude_unset=True)); invest_svc.evaluate(db, user.id); db.commit()
    return _invest_view(db, user)


@router.delete("/invest/watch/{symbol}")
def invest_watch_delete(symbol: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    from app.models.entities import WatchItem
    row = db.scalar(select(WatchItem).where(WatchItem.user_id == user.id, WatchItem.symbol == invest_svc.norm_symbol(symbol)))
    if row is None: raise HTTPException(404, "Not on your watchlist")
    db.delete(row); db.commit(); return _invest_view(db, user)


@router.post("/invest/alerts/seen")
def invest_alerts_seen(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    from app.models.entities import StockAlert
    for a in db.scalars(select(StockAlert).where(StockAlert.user_id == user.id, StockAlert.status == "new")).all():
        a.status = "seen"
    db.commit(); return {"ok": True}


@router.get("/invest/symbols")
def invest_symbol_search(q: str = Query(default="", max_length=40), db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Dropdown for the symbol field: every matching share class (e.g. COMB.N0000 voting and COMB.X0000 non-voting)."""
    return invest_svc.search_symbols(db, user.id, q)


@router.get("/invest/symbols/{symbol}")
def invest_symbol(symbol: str, ai: bool = False, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    out = {"history": invest_svc.history(db, user.id, symbol), "research": invest_svc.research(db, user.id, symbol, use_ai=ai)}
    db.commit(); return out


# ---------- Life Compass: the seven life areas from every feature, and the next best actions ----------

from app.services import compass as compass_svc  # noqa: E402


@router.get("/compass")
def compass_view(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    from app.core import cache
    out = cache.cached(user.id, "compass", lambda: compass_svc.view(db, user.id)); db.commit(); return out


@router.post("/compass/{area}/log", status_code=201)
def compass_log(area: str, data: dto.CompassLogIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    compass_svc.log(db, user.id, area, data.amount, data.note)
    audit(db, user.id, "compass.log", "life_area", None, {"area": area})
    out = compass_svc.view(db, user.id); db.commit(); return out



# ---------- Journal ----------

from app.services import journal as journal_svc  # noqa: E402


@router.get("/journal")
def journal_view(day: date | None = None, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    return journal_svc.view(db, user.id, day)


@router.put("/journal/{day}")
def journal_save(day: date, data: dto.JournalIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    journal_svc.save(db, user.id, day, data.model_dump(exclude_unset=True)); db.commit(); return journal_svc.view(db, user.id, day)


@router.delete("/journal/{day}")
def journal_delete(day: date, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    journal_svc.delete(db, user.id, day); db.commit(); return journal_svc.view(db, user.id, day)


@router.post("/journal/{day}/reflect")
def journal_reflect(day: date, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    row = journal_svc.reflect(db, user.id, day); db.commit(); return journal_svc.entry_out(row)



# ---------- Your video library (Google Drive / YouTube / web links), played inside the app ----------

def _media_parse(url: str) -> tuple[str, str | None, str]:
    """-> (provider, file id, playable url). Drive files play with Drive's preview player; folders open as links."""
    import re as _re
    u = url.strip()
    m = _re.search(r"drive\.google\.com/(?:file/d/|open\?id=|uc\?(?:export=\w+&)?id=)([A-Za-z0-9_-]{10,})", u)
    if m:
        return "drive", m.group(1), f"https://drive.google.com/file/d/{m.group(1)}/preview"
    if _re.search(r"drive\.google\.com/drive/(?:u/\d/)?folders/", u):
        return "drive", None, u
    m = _re.search(r"(?:youtube\.com/watch\?v=|youtu\.be/|youtube\.com/shorts/)([A-Za-z0-9_-]{11})", u)
    if m:
        return "youtube", m.group(1), f"https://www.youtube.com/embed/{m.group(1)}"
    if not _re.match(r"^https://", u):
        raise HTTPException(422, "Paste an https link (Google Drive, YouTube or a video page)")
    return "web", None, u


def _media_out(row) -> dict:
    provider, fid, play = _media_parse(row.url)
    return {"id": row.id, "title": row.title, "url": row.url, "play_url": play, "provider": row.provider, "file_id": row.file_id,
            "folder": row.folder, "is_folder": row.provider == "drive" and row.file_id is None, "minutes_watched": row.minutes_watched,
            "last_opened_at": row.last_opened_at, "created_at": row.created_at,
            "thumb": f"https://drive.google.com/thumbnail?id={row.file_id}&sz=w480" if row.provider == "drive" and row.file_id
            else f"https://i.ytimg.com/vi/{row.file_id}/mqdefault.jpg" if row.provider == "youtube" else None}


@router.get("/media")
def media_list(request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Your videos. YouTube ones play through Sakuna's player page (inside the app); the YouTube link is in `youtube_url`."""
    from app.models.entities import MediaItem
    from app.services import player
    rows = db.scalars(select(MediaItem).where(MediaItem.user_id == user.id).order_by(MediaItem.folder, MediaItem.created_at.desc())).all()
    items = player.playable([_media_out(r) for r in rows], player.base(request), ("url", "play_url"))
    return {"items": items, "folders": sorted({i["folder"] for i in items}), "minutes_total": sum(i["minutes_watched"] for i in items),
            "tip": "In Google Drive set the video to 'Anyone with the link' so it can play here. Sakuna stores only the link."}


@router.post("/media", status_code=201)
def media_add(data: dto.MediaIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    from app.models.entities import MediaItem
    from app.services import player
    url = player.canonical(data.url.strip())                 # a link from our player page is stored as the YouTube link
    provider, fid, _ = _media_parse(url)
    exists = db.scalar(select(MediaItem).where(MediaItem.user_id == user.id, MediaItem.url == url))
    if exists:
        return _media_out(exists)
    title = (data.title or "").strip() or ("Drive folder" if provider == "drive" and not fid else "Drive video" if provider == "drive" else "Video")
    row = MediaItem(user_id=user.id, title=title[:200], url=url, provider=provider, file_id=fid, folder=data.folder.strip()[:60], minutes_watched=0)
    db.add(row); db.commit(); db.refresh(row); return _media_out(row)


@router.patch("/media/{media_id}")
def media_update(media_id: uuid.UUID, data: dto.MediaUpdate, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    from app.models.entities import MediaItem
    row = owned(db, MediaItem, user.id, media_id)
    ch = data.model_dump(exclude_unset=True)
    if ch.get("title"): row.title = ch["title"].strip()
    if ch.get("folder"): row.folder = ch["folder"].strip()
    if ch.get("add_minutes") is not None:
        row.minutes_watched += ch["add_minutes"]; row.last_opened_at = now_utc()
    db.commit(); db.refresh(row); return _media_out(row)


@router.delete("/media/{media_id}", status_code=204)
def media_delete(media_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    from app.models.entities import MediaItem
    db.delete(owned(db, MediaItem, user.id, media_id)); db.commit()

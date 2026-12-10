"""Money plan routes: real numbers, debt, income streams, payday split, sprint, money hour, check-in, idea check, roadmap.
Everything is your own records; nothing here moves, pays or invests money."""
import uuid
from datetime import date, datetime
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.clock import now_utc, zone
from app.core.database import get_db
from app.core.deps import get_current_user, owned
from app.models.entities import IncomeStream, Liability, RoadmapItem, StreamLog, User, UserProfile
from app.schemas import dto

router = APIRouter()


def _today(db: Session, user: User):
    p = db.scalar(select(UserProfile).where(UserProfile.user_id == user.id))
    return datetime.now(zone(p.timezone if p else "Asia/Colombo")).date()


@router.get("/money/plan")
def money_plan(usd_lkr: float | None = Query(default=None, gt=1, lt=10000), db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Your whole money picture and plan: net worth to $1M, savings rate, emergency fund, leaks, debt payoff, payday split, income,
    skills and salary ladder, investing steps, rupee view, freedom number, milestones, check-in, sprint and the life roadmap."""
    from app.services import money_plan as mp
    out = mp.plan(db, user, usd_lkr); db.commit(); return out


@router.post("/money/setup")
def money_setup(data: dto.MoneySetupIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Salary, payday, fixed costs (e.g. boarding) and debts (e.g. a credit card): saved as your own records."""
    from app.services import money_plan as mp
    out = mp.setup(db, user, data.model_dump(mode="json")); db.commit(); return out


@router.get("/money/save-more")
def save_more_get(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Save more on payday: what to move to savings this payday from your commitment (a reminder; you move it yourself)."""
    from app.services import money_plan as mp
    return mp.save_more_view(db, user.id, _today(db, user))


@router.put("/money/save-more")
def save_more_put(data: dto.SaveMoreIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Commit a share of every future raise and extra income (and optionally of today's salary) to savings."""
    from app.services import money_plan as mp
    from app.services.audit import audit
    out = mp.save_more_set(db, user.id, data.raise_pct, data.start_pct)
    audit(db, user.id, "money.save_more", "user", user.id, {"raise_pct": data.raise_pct, "start_pct": data.start_pct})
    db.commit(); return out


@router.delete("/money/save-more", status_code=204)
def save_more_delete(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    from app.services import money_plan as mp
    mp.save_more_stop(db, user.id); db.commit()


@router.post("/money/checkin")
def money_checkin(data: dto.MoneyCheckinIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    from app.services import money_plan as mp
    out = mp.checkin(db, user.id, _today(db, user), data.spent, data.income_action, data.note); db.commit(); return out


@router.post("/money/sprint")
def money_sprint(data: dto.SprintIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    from app.services import money_plan as mp
    out = mp.start_sprint(db, user.id, data.idea_id, _today(db, user)); db.commit(); return out


@router.patch("/money/sprint/week")
def money_sprint_week(data: dto.SprintWeekIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    from app.services import money_plan as mp
    out = mp.tick_sprint(db, user.id, data.week, data.done, _today(db, user)); db.commit(); return out


@router.post("/money/money-hour", status_code=201)
def money_hour(data: dto.MoneyHourIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """A weekly repeating 1-hour task for your income idea (you asked for it by pressing the button)."""
    from app.services import money_plan as mp
    out = mp.money_hour_task(db, user, data.weekday, data.time); db.commit(); return out


@router.post("/money/validate")
def money_validate(data: dto.IdeaCheckIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    from app.services import money_plan as mp
    out = mp.validate_idea(db, user.id, data.idea, data.cost_lkr, data.hours_week, data.ai); db.commit(); return out


@router.get("/money/afford")
def money_afford(price: Decimal = Query(gt=0, lt=Decimal("1000000000")), db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    from app.services import money_plan as mp
    out = {"answer": mp.afford(db, user, price)}; db.commit(); return out


# ---------------- debts: interest, minimum, due day

@router.patch("/finance/liabilities/{liability_id}")
def liability_update(liability_id: uuid.UUID, data: dto.LiabilityUpdate, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    row = owned(db, Liability, user.id, liability_id)
    for k, v in data.model_dump(exclude_unset=True).items():
        setattr(row, "balance" if k == "amount" else k, v)
    db.commit(); db.refresh(row)
    return {"id": row.id, "name": row.name, "balance": row.balance, "apr_pct": row.apr_pct, "min_payment": row.min_payment, "due_day": row.due_day}


@router.delete("/finance/liabilities/{liability_id}", status_code=204)
def liability_delete(liability_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    db.delete(owned(db, Liability, user.id, liability_id)); db.commit()


# ---------------- income streams

def _stream_out(s: IncomeStream) -> dict:
    return {"id": s.id, "name": s.name, "kind": s.kind, "status": s.status, "income_source": s.income_source, "currency": s.currency}


@router.get("/money/streams")
def streams_list(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    return [_stream_out(s) for s in db.scalars(select(IncomeStream).where(IncomeStream.user_id == user.id).order_by(IncomeStream.created_at)).all()]


@router.post("/money/streams", status_code=201)
def streams_create(data: dto.StreamIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    if db.scalar(select(IncomeStream.id).where(IncomeStream.user_id == user.id, IncomeStream.name == data.name.strip())):
        raise HTTPException(409, "You already have a stream with that name")
    row = IncomeStream(user_id=user.id, **{**data.model_dump(), "name": data.name.strip()})
    db.add(row); db.commit(); db.refresh(row); return _stream_out(row)


@router.patch("/money/streams/{stream_id}")
def streams_update(stream_id: uuid.UUID, data: dto.StreamUpdate, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    row = owned(db, IncomeStream, user.id, stream_id)
    for k, v in data.model_dump(exclude_unset=True).items():
        setattr(row, k, v)
    row.updated_at = now_utc(); db.commit(); db.refresh(row); return _stream_out(row)


@router.delete("/money/streams/{stream_id}", status_code=204)
def streams_delete(stream_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    db.delete(owned(db, IncomeStream, user.id, stream_id)); db.commit()


@router.post("/money/streams/{stream_id}/logs", status_code=201)
def streams_log(stream_id: uuid.UUID, data: dto.StreamLogIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    s = owned(db, IncomeStream, user.id, stream_id)
    row = StreamLog(user_id=user.id, stream_id=s.id, local_date=data.local_date or _today(db, user), minutes=data.minutes, earned=data.earned, note=data.note)
    db.add(row); db.commit()
    return {"id": row.id, "stream_id": s.id, "minutes": row.minutes, "earned": row.earned, "local_date": row.local_date}



# ---------------- life roadmap: saved steps, daily/weekly/monthly/yearly reports, monitor (proposals need your OK)

@router.get("/roadmap")
def roadmap_view(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Your roadmap with live progress from your records, today's focus and today's report (saved)."""
    from app.services import roadmap
    out = roadmap.refresh(db, user)
    out["today"] = roadmap.review(db, user, "daily") if out["has_roadmap"] else None
    db.commit(); return out


@router.post("/roadmap/generate")
def roadmap_generate(data: dto.RoadmapGenerateIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Create your roadmap from your money plan (rebuild keeps finished steps)."""
    from app.services import roadmap
    out = roadmap.generate(db, user, data.replace); db.commit(); return out


@router.post("/roadmap/learning-path")
def roadmap_learning_path(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Add the learning order (cards + English check daily, Sunday speaking, CS50 -> ML for Beginners, Karpathy) as steps."""
    from app.services import roadmap
    out = roadmap.add_learning_path(db, user); db.commit(); return out


@router.post("/roadmap/items", status_code=201)
def roadmap_add(data: dto.RoadmapItemIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    from app.services import roadmap
    row = RoadmapItem(user_id=user.id, source="user", position=500, **data.model_dump())
    db.add(row); db.flush()
    out = roadmap.refresh(db, user); db.commit(); return out


@router.patch("/roadmap/items/{item_id}")
def roadmap_edit(item_id: uuid.UUID, data: dto.RoadmapItemUpdate, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    from app.services import roadmap
    roadmap.update_item(db, user.id, item_id, data.model_dump(exclude_unset=True))
    out = roadmap.refresh(db, user); db.commit(); return out


@router.delete("/roadmap/items/{item_id}", status_code=204)
def roadmap_delete(item_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    db.delete(owned(db, RoadmapItem, user.id, item_id)); db.commit()


@router.get("/roadmap/review/{kind}")
def roadmap_review(kind: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """daily | weekly | monthly | yearly: numbers vs the last report of that kind, steps done, behind, focus. Saved."""
    from app.services import roadmap
    out = roadmap.review(db, user, kind)
    out["history"] = roadmap.history(db, user.id, kind)
    db.commit(); return out


@router.post("/roadmap/check")
def roadmap_check(data: dto.RoadmapCheckIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """The monitor: checks progress and proposes changes. Proposals wait in Approvals until you approve."""
    from app.services import roadmap
    out = roadmap.check(db, user, data.ai); db.commit(); return out


# ---------------- money pad

@router.get("/finance/quick-picks")
def finance_quick_picks(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Your usual spends (most repeated in the last 60 days) for one-tap adding."""
    from app.services import money_plan as mp
    return mp.quick_picks(db, user.id)


@router.get("/finance/today")
def finance_today(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Spent today vs your daily allowance, money left this month, the month calendar and your under-budget streak."""
    from app.services import money_plan as mp
    return mp.today_spend(db, user.id)


@router.get("/finance/day")
def finance_day(day: date | None = None, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Daily spending dashboard for one day (default today): vs budget, yesterday and your usual weekday, categories, hours, entries."""
    from app.services import money_plan as mp
    return mp.day_dashboard(db, user.id, day)


# ---------------- reports, CSV export, bank import, bills

@router.get("/finance/report")
def finance_report(period: str = Query(default="month", pattern="^(month|year)$"), month: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}$"),
                   year: int | None = Query(default=None, ge=2000, le=2100), db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Monthly or yearly spending report: totals, savings rate, categories, biggest items and days, daily heat / months."""
    from app.services import money_plan as mp
    return mp.report(db, user.id, period, month, year)


@router.get("/finance/export.csv")
def finance_export_csv(start: date, end: date, as_json: bool = False, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Your income and spending as CSV (for Excel / Google Sheets). as_json=true wraps it for the phone's share sheet."""
    from fastapi.responses import PlainTextResponse
    from app.services import money_plan as mp
    if end < start or (end - start).days > 1100:
        raise HTTPException(422, "Choose up to 3 years")
    text = mp.export_csv(db, user.id, start, end)
    if as_json:
        return {"filename": f"sakuna-money-{start}-{end}.csv", "csv": text}
    return PlainTextResponse(text, media_type="text/csv",
                             headers={"Content-Disposition": f'attachment; filename="sakuna-money-{start}-{end}.csv"'})


@router.post("/finance/import/preview")
def finance_import_preview(data: dto.ImportPreviewIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Read a bank statement CSV and show the rows with suggested categories. Nothing is saved yet."""
    from app.services import money_plan as mp
    return mp.import_preview(db, user.id, data.text)


@router.post("/finance/import/confirm")
def finance_import_confirm(data: dto.ImportConfirmIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Save the rows you ticked."""
    from app.services import money_plan as mp
    out = mp.import_confirm(db, user.id, [r.model_dump() for r in data.rows]); db.commit(); return out


@router.get("/finance/bills")
def finance_bills(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """This month's bills from your setup, renewals and debts, ready to mark paid."""
    from app.services import money_plan as mp
    return mp.bills(db, user.id)


@router.get("/finance/coach")
def finance_coach(ai: bool = False, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Weekly money coach: last 7 days in plain language with one tip (ai=true lets your AI model reword it)."""
    from app.services import money_plan as mp
    out = mp.week_coach(db, user, ai); db.commit(); return out


@router.get("/finance/export")
def finance_export_json(start: date, end: date, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Same CSV wrapped in JSON (for the phone's share sheet)."""
    from app.services import money_plan as mp
    if end < start or (end - start).days > 1100:
        raise HTTPException(422, "Choose up to 3 years")
    return {"filename": f"sakuna-money-{start}-{end}.csv", "csv": mp.export_csv(db, user.id, start, end)}

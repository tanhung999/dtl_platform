import base64
import json
from datetime import date, datetime, time, timedelta, timezone

from fastapi import HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import and_, or_

VIETNAM_TIME = timezone(timedelta(hours=7))


class LogFilters(BaseModel):
    q: str = Field('', max_length=120)
    application: str | None = Field(None, max_length=80)
    from_date: date | None = None
    to_date: date | None = None
    before: str | None = Field(None, max_length=256)
    limit: int = Field(20, ge=1, le=50)


def filter_log(statement, created_at, application, filters: LogFilters, *names):
    start, end = filters.from_date, filters.to_date
    if start and end and start > end:
        raise HTTPException(422, 'Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.')
    try:
        if start:
            statement = statement.where(created_at >= datetime.combine(start, time.min, VIETNAM_TIME).astimezone(timezone.utc))
        if end:
            statement = statement.where(created_at <= datetime.combine(end, time.max, VIETNAM_TIME).astimezone(timezone.utc))
    except (OverflowError, ValueError) as exc:
        raise HTTPException(422, 'Khoảng thời gian không hợp lệ.') from exc
    if filters.application:
        statement = statement.where(application == filters.application)
    if filters.q.strip():
        term = '%' + filters.q.strip().replace('\\', '\\\\').replace('%', '\\%').replace('_', '\\_') + '%'
        statement = statement.where(or_(*(name.ilike(term, escape='\\') for name in names)))
    return statement


async def read_log_page(db, statement, model, filters: LogFilters):
    if filters.before:
        try:
            stamp, identifier = json.loads(base64.urlsafe_b64decode(filters.before.encode()))
            stamp = datetime.fromisoformat(stamp)
            if stamp.utcoffset() is None or not isinstance(identifier, str) or not 1 <= len(identifier) <= 36:
                raise ValueError()
            stamp = stamp.astimezone(timezone.utc)
        except (ValueError, TypeError, UnicodeError, OverflowError) as exc:
            raise HTTPException(422, 'Mốc lịch sử không hợp lệ.') from exc
        statement = statement.where(or_(model.created_at < stamp, and_(model.created_at == stamp, model.id < identifier)))
    rows = (await db.scalars(statement.order_by(model.created_at.desc(), model.id.desc()).limit(filters.limit + 1))).all()
    cursor_row = rows[filters.limit - 1] if len(rows) > filters.limit else None
    cursor = None
    if cursor_row:
        cursor = base64.urlsafe_b64encode(json.dumps([cursor_row.created_at.isoformat(), cursor_row.id]).encode()).decode()
    return rows[:filters.limit], cursor

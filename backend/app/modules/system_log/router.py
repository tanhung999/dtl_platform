from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Response
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, IPvAnyAddress
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.db.applications import Application
from app.db.models import User
from app.db.system_log import UserActivityEvent
from app.modules.access.service import MANAGE, require
from app.modules.applications.integration import _authorize
from app.modules.auth.dependencies import get_current_user
from .client import normalize_ip, normalize_user_agent
from .events import ActivityAction, ActivityOutcome, SessionEventAction, activity
from .query import LogFilters, filter_log, read_log_page

router = APIRouter(prefix='/api/admin/system-log', tags=['System log'])
integration_router = APIRouter(prefix='/api/integrations/applications', tags=['Application integrations'])
Database = Annotated[AsyncSession, Depends(get_db, scope='function')]
CurrentUser = Annotated[User, Depends(get_current_user)]


class ActivityFilters(LogFilters):
    action: ActivityAction | None = None
    outcome: ActivityOutcome | None = None


@router.get('/user-events')
async def user_events(user: CurrentUser, db: Database, response: Response, filters: Annotated[ActivityFilters, Query()]):
    await require(db, user.id, MANAGE)
    event = UserActivityEvent
    statement = filter_log(select(event), event.created_at, event.application_key, filters, event.username, event.full_name)
    if filters.action:
        statement = statement.where(event.action == filters.action)
    if filters.outcome:
        statement = statement.where(event.outcome == filters.outcome)
    rows, cursor = await read_log_page(db, statement, event, filters)
    response.headers['Cache-Control'] = 'private, no-store'
    fields = ('id', 'created_at', 'user_id', 'username', 'full_name', 'actor_username', 'application_key', 'action',
              'outcome', 'source', 'reason', 'client_ip', 'user_agent')
    return {'items': [{field: getattr(row, field) for field in fields} for row in rows], 'next_cursor': cursor}


class SessionEventReport(BaseModel):
    model_config = ConfigDict(extra='forbid')

    event_id: UUID
    subject: str = Field(min_length=1, max_length=255)
    action: SessionEventAction
    reason: Literal['platform_revocation', 'access_revoked'] | None = None
    occurred_at: AwareDatetime | None = None
    client_ip: IPvAnyAddress | None = None
    user_agent: str | None = Field(None, max_length=512)


@integration_router.post('/{application_key}/session-events', status_code=204)
async def report_session_event(
    application_key: Literal['bookingreports', 'workflows', 'itam', 'hrm'],
    payload: SessionEventReport,
    db: Database,
    secret: Annotated[str | None, Header(alias='X-DTL-Integration-Secret')] = None,
):
    """Accept an application-confirmed session event."""
    _authorize(application_key, secret)
    if payload.action == 'app_session_revoked' and (application_key != 'hrm' or payload.reason is None):
        raise HTTPException(422, 'Cần sự kiện thu hồi phiên hợp lệ từ DT HRM.')
    if payload.action != 'app_session_revoked' and payload.reason is not None:
        raise HTTPException(422, 'Lý do này chỉ áp dụng cho sự kiện thu hồi phiên.')
    if not await db.get(Application, application_key):
        raise HTTPException(404, 'Ứng dụng không tồn tại.')
    if payload.subject.startswith('platform:'):
        account = await db.get(User, payload.subject.removeprefix('platform:'))
    else:
        account = await db.scalar(select(User).where(User.identity_subject == payload.subject))
    if not account:
        raise HTTPException(404, 'Không tìm thấy tài khoản Platform.')

    entry = activity(payload.action, 'success', account, application_key=application_key, source='application', reason=payload.reason)
    entry.report_id = str(payload.event_id)
    entry.client_ip = normalize_ip(str(payload.client_ip)) if payload.client_ip else None
    entry.user_agent = normalize_user_agent(payload.user_agent)
    if payload.occurred_at:
        entry.created_at = payload.occurred_at
    try:
        async with db.begin_nested():
            db.add(entry)
            await db.flush()
    except IntegrityError as exc:
        existing = await db.scalar(select(UserActivityEvent).where(
            UserActivityEvent.application_key == application_key, UserActivityEvent.report_id == str(payload.event_id),
        ))
        if not existing:
            raise
        if existing.action != payload.action or existing.user_id != account.id or existing.reason != payload.reason:
            raise HTTPException(409, 'Mã sự kiện đã được sử dụng cho hoạt động khác.') from exc

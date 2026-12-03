"""Deliver HRM employee events to Platform account administrators."""

from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.db.applications import Application
from app.db.models import User
from app.db.notifications import HrmEmployeeEvent, Notification
from app.modules.access.service import MANAGE, permission_users
from app.modules.applications.integration import _authorize
from .service import changed, fingerprint, insert_unique


HRM_EMPLOYEE_RESOURCE = 'hrm_employee_event'
EmployeeEventKind = Literal['employee_created', 'employee_terminated']
router = APIRouter(prefix='/api/integrations/applications/hrm', tags=['HRM employee notifications'])
Database = Annotated[AsyncSession, Depends(get_db, scope='function')]


class EmployeeEventReport(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)

    event_id: UUID
    kind: EmployeeEventKind
    employee_code: str = Field(max_length=50)
    full_name: str = Field(max_length=120)
    occurred_at: AwareDatetime


@router.post('/employee-events', status_code=204)
async def receive_employee_event(
    payload: EmployeeEventReport, db: Database,
    secret: Annotated[str | None, Header(alias='X-DTL-Integration-Secret')] = None,
):
    _authorize('hrm', secret)
    app = await db.get(Application, 'hrm')
    if not app or not app.is_active:
        raise HTTPException(503, 'DT HRM chưa sẵn sàng nhận tích hợp.')

    event_id = str(payload.event_id)
    digest = fingerprint(payload.model_dump(mode='json'))
    inserted = await insert_unique(db, HrmEmployeeEvent, [
        dict(id=event_id, kind=payload.kind, fingerprint=digest),
    ], ['id'], returning=(HrmEmployeeEvent.id,))
    if not inserted:
        existing = await db.get(HrmEmployeeEvent, event_id)
        if existing.fingerprint != digest:
            raise HTTPException(409, 'Mã sự kiện HRM đã được dùng cho nội dung khác.')
        return

    recipients = (await db.scalars(select(User.id).where(User.is_active.is_(True),
        User.id.in_(permission_users(MANAGE))))).all()
    if not recipients:
        raise HTTPException(503, 'Chưa có quản trị viên Platform đang hoạt động để nhận thông báo.')

    subject = f'{payload.full_name} ({payload.employee_code})'
    if payload.kind == 'employee_created':
        title = 'DT HRM · Nhân viên mới'
        body = f'{subject} có hồ sơ mới. Mở để kiểm tra thông tin tạo tài khoản.'
    else:
        title = 'DT HRM · Nhân viên nghỉ việc'
        body = f'{subject} đã nghỉ việc. Mở để kiểm tra tài khoản Platform.'
    rows = [dict(user_id=user_id, source='platform', event_key=f'hrm:employee:{event_id}', fingerprint=digest,
                 kind=f'hrm.{payload.kind}', title=title, body=body, resource_type=HRM_EMPLOYEE_RESOURCE,
                 resource_id=event_id, occurred_at=payload.occurred_at) for user_id in recipients]
    deliveries = await insert_unique(db, Notification, rows, ['user_id', 'source', 'event_key'],
        returning=(Notification.user_id,))
    for (user_id,) in deliveries:
        changed(db, user_id)

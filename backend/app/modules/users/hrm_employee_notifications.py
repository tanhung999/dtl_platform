"""Resolve a recipient's employee notification against the current HRM profile and link."""

from fastapi import HTTPException
from pydantic import BaseModel, ValidationError
from sqlalchemy import func, select

from app.db.applications import ApplicationPolicyOwnership, ApplicationProvisioningPolicy
from app.db.models import User
from app.db.notifications import HrmEmployeeEvent, Notification
from app.modules.applications.policy_linking import remote
from app.modules.notifications.hrm_employee_events import EmployeeEventKind, HRM_EMPLOYEE_RESOURCE


class EmployeeSummary(BaseModel):
    full_name: str
    employee_code: str
    email: str = ''


class LinkedAccount(BaseModel):
    id: str
    identity_subject: str
    operation_id: str
    hrm_user_id: str


class EmployeeEventReview(BaseModel):
    kind: EmployeeEventKind
    employee: EmployeeSummary
    account: LinkedAccount | None = None


async def review_notification(db, actor_id, notification_id, *, kind=None, lock=False):
    notice = await db.scalar(select(Notification).where(
        Notification.id == str(notification_id), Notification.user_id == actor_id,
        Notification.source == 'platform', Notification.resource_type == HRM_EMPLOYEE_RESOURCE,
    ))
    if not notice:
        raise HTTPException(404, 'Không tìm thấy thông báo nhân viên HRM.')
    event = await db.get(HrmEmployeeEvent, notice.resource_id, with_for_update=lock, populate_existing=lock)
    if not event or (kind and event.kind != kind):
        raise HTTPException(409, 'Thông báo này không phù hợp với thao tác tài khoản.')
    if event.created_account_id:
        raise HTTPException(409, 'Một quản trị viên đã tạo tài khoản từ thông báo này.')

    review = await remote('hrm', 'GET', f'/employee-events/{event.id}')
    try:
        detail = EmployeeEventReview.model_validate(review)
    except ValidationError:
        raise HTTPException(502, 'HRM trả về thông tin hồ sơ chưa hợp lệ.') from None
    if detail.kind != event.kind:
        raise HTTPException(409, 'Sự kiện nhân viên HRM đã thay đổi. Hãy đối chiếu lại.')

    if detail.kind == 'employee_created':
        email = detail.employee.email.strip().lower()
        if email and await db.scalar(select(User.id).where(func.lower(User.email) == email)):
            raise HTTPException(409, 'Email nhân viên đã có trên Platform. Hãy kiểm tra tài khoản hiện có.')
        return event, detail.employee, None

    account = detail.account
    if not account:
        raise HTTPException(409, 'Hồ sơ HRM chưa có tài khoản Platform đã liên kết.')
    target = await db.get(User, account.id)
    ownership = await db.get(ApplicationPolicyOwnership, (account.id, 'hrm'))
    provisioning = await db.get(ApplicationProvisioningPolicy, (account.id, 'hrm'))
    if (not target or target.identity_subject != account.identity_subject or not ownership
            or ownership.operation_id != account.operation_id or ownership.external_user_id != account.hrm_user_id
            or (provisioning and provisioning.unlink_operation_id)):
        raise HTTPException(409, 'Liên kết tài khoản HRM không còn khớp trên Platform. Hãy đối chiếu lại.')
    return event, detail.employee, target

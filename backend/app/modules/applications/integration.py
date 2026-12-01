"""Private application entitlement contract used by trusted DTL services."""

import secrets
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, Header, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.database import get_db
from app.db.applications import (
    Application,
    ApplicationPolicyOwnership,
    UserApplicationAccess,
    ApplicationProvisioningPolicy,
)
from app.db.models import User


router = APIRouter(prefix="/api/integrations", tags=["Application integrations"])
Database = Annotated[AsyncSession, Depends(get_db, scope="function")]


class EntitlementView(BaseModel):
    session_version: int = 0
    grant_revision: str | None = None
    policy_version: int | None = None
    provisioning_policy_enforced: bool = True
    auto_provision_allowed: bool = False
    allowed: bool
    application: str
    subject: str
    user_id: str | None = None
    username: str | None = None
    email: str | None = None
    full_name: str | None = None
    department: str | None = None
    role_key: str | None = None
    role_keys: list[str] = Field(default_factory=list)
    policy_import_id: str | None = None
    permission_keys: list[str] = Field(default_factory=list)
    project_names: list[str] = Field(default_factory=list)


class AuthenticationPolicyView(BaseModel):
    application: str
    legacy_login_enabled: bool


def _authorize(application_key: str, secret: str | None) -> None:
    application_secrets = {
        "bookingreports": settings.INTEGRATION_BOOKINGREPORTS_SECRET,
        "workflows": settings.INTEGRATION_WORKFLOWS_SECRET,
        "itam": settings.INTEGRATION_ITAM_SECRET,
        "hrm": settings.INTEGRATION_HRM_SECRET,
    }
    expected = application_secrets.get(application_key, "")
    if application_key != "hrm" and not expected and (settings.APP_ENV.lower() != "production" or settings.ALLOW_INSECURE_LOCAL_CONFIG):
        expected = settings.INTEGRATION_SHARED_SECRET
    if not expected:
        raise HTTPException(503, "Kênh kiểm tra quyền ứng dụng chưa được cấu hình.")
    if not secret or not secrets.compare_digest(secret, expected):
        raise HTTPException(401, "Thông tin xác thực tích hợp không hợp lệ.")


@router.get("/applications/{application_key}/auth-policy", response_model=AuthenticationPolicyView)
async def application_authentication_policy(
    application_key: str,
    db: Database,
    integration_secret: Annotated[str | None, Header(alias="X-DTL-Integration-Secret")] = None,
):
    _authorize(application_key, integration_secret)
    application = await db.get(Application, application_key)
    if application is None or not application.is_active:
        raise HTTPException(404, "Ứng dụng không tồn tại hoặc chưa hoạt động.")
    return AuthenticationPolicyView(
        application=application_key,
        legacy_login_enabled=application.legacy_login_enabled,
    )


@router.get("/applications/{application_key}/subjects/{subject}", response_model=EntitlementView)
async def check_subject_entitlement(
    application_key: str,
    subject: str,
    db: Database,
    integration_secret: Annotated[str | None, Header(alias="X-DTL-Integration-Secret")] = None,
):
    _authorize(application_key, integration_secret)
    local_user_id = subject.removeprefix("platform:") if subject.startswith("platform:") else None
    row = (
        await db.execute(
            select(User, UserApplicationAccess)
            .join(
                UserApplicationAccess,
                UserApplicationAccess.user_id == User.id,
            )
            .join(Application, Application.key == UserApplicationAccess.application_key)
            .where(
                or_(
                    User.identity_subject == subject,
                    User.id == local_user_id if local_user_id else User.id.is_(None),
                ),
                User.is_active.is_(True),
                UserApplicationAccess.application_key == application_key,
                UserApplicationAccess.enabled.is_(True),
                Application.is_active.is_(True),
            )
        )
    ).one_or_none()
    if not row:
        return EntitlementView(allowed=False, application=application_key, subject=subject)
    user, grant = row
    creation = await db.get(ApplicationProvisioningPolicy, (user.id, application_key))
    if creation and creation.unlink_operation_id:
        return EntitlementView(allowed=False, application=application_key, subject=subject)
    if application_key == "hrm":
        from .hrm_policy import policy_snapshot

        ownership = await db.get(ApplicationPolicyOwnership, (user.id, application_key))
        return EntitlementView(
            **await policy_snapshot(db, user.id),
            allowed=True,
            application=application_key,
            subject=subject,
            session_version=user.external_session_version,
            grant_revision=grant.updated_at.isoformat(),
            policy_import_id=ownership.operation_id if ownership else None,
            auto_provision_allowed=bool(
                creation and creation.enabled and creation.pending_enabled is None
                and not ownership
                and creation.identity_subject == user.identity_subject == subject
            ),
        )
    from .router import _access_view
    policy = await _access_view(db, await db.get(Application, application_key), grant)
    return EntitlementView(
        allowed=True,
        session_version=user.external_session_version,
        auto_provision_allowed=bool(creation and creation.enabled and creation.pending_enabled is None
            and creation.identity_subject == user.identity_subject and not policy.policy_import_id),
        application=application_key,
        subject=subject,
        user_id=user.id,
        username=user.username,
        email=user.email,
        full_name=user.full_name,
        department=user.department,
        role_key=policy.role_key,
        role_keys=policy.role_keys,
        policy_import_id=policy.policy_import_id,
        permission_keys=policy.permission_keys,
        project_names=sorted(grant.project_names or []),
    )

class HrmPolicyUpdate(BaseModel):
    actor_subject: str = Field(min_length=1, max_length=255)
    expected_version: int = Field(ge=0)
    grant_revision: str = Field(min_length=1, max_length=64)
    request_id: UUID
    role_keys: list[str] = Field(max_length=10)
    permission_keys: list[str] | None = Field(default=None, max_length=200)


@router.put("/applications/hrm/subjects/{subject}/policy")
async def update_hrm_policy(
    subject: str,
    payload: HrmPolicyUpdate,
    db: Database,
    background_tasks: BackgroundTasks,
    integration_secret: Annotated[str | None, Header(alias="X-DTL-Integration-Secret")] = None,
):
    from .hrm_policy import apply_policy, policy_snapshot
    from .policy_notifications import notify_hrm_policy_changed

    _authorize("hrm", integration_secret)
    users = (await db.scalars(select(User).where(
        User.identity_subject.in_([subject, payload.actor_subject]),
        User.is_active.is_(True),
    ).order_by(User.id).with_for_update())).all()
    by_subject = {user.identity_subject: user for user in users}
    actor = by_subject.get(payload.actor_subject)
    target = by_subject.get(subject)
    application = await db.get(Application, "hrm")
    if not actor or not target or not application or not application.is_active:
        raise HTTPException(403, "Ứng dụng hoặc tài khoản Platform không còn hoạt động.")
    actor_grant = await db.get(UserApplicationAccess, (actor.id, "hrm"))
    policy = await policy_snapshot(db, actor.id)
    if not actor_grant or not actor_grant.enabled or "hrm.access.manage" not in policy["permission_keys"]:
        raise HTTPException(403, "Tài khoản không có quyền quản lý phân quyền HRM.")
    grant = await db.get(UserApplicationAccess, (target.id, "hrm"), with_for_update=True)
    if not grant or not grant.enabled or grant.updated_at.isoformat() != payload.grant_revision:
        raise HTTPException(409, "Quyền vào HRM vừa thay đổi. Hãy tải lại.")
    result = await apply_policy(
        db, target, actor, payload.expected_version, payload.role_keys, payload.permission_keys,
        origin="hrm", request_id=str(payload.request_id),
    )
    background_tasks.add_task(notify_hrm_policy_changed, subject)
    return {**result, "grant_revision": payload.grant_revision}

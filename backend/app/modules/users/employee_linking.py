"""Platform administration of the HRM-owned employee link."""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.db.applications import ApplicationPolicyOwnership, ApplicationProvisioningPolicy
from app.db.models import User
from app.modules.access.service import MANAGE, require
from app.modules.applications.policy_linking import remote
from app.modules.applications.provisioning import identity
from app.modules.auth.dependencies import get_current_user


router = APIRouter(prefix="/api/admin/users", tags=["HRM employee links"])
Database = Annotated[AsyncSession, Depends(get_db, scope="function")]
CurrentUser = Annotated[User, Depends(get_current_user)]


class EmployeeLinkChange(BaseModel):
    model_config = ConfigDict(extra="forbid")

    employee_id: UUID | None
    expected_revision: str = Field(pattern=r"^[0-9a-f]{64}$")
    employee_revision: str | None = Field(default=None, pattern=r"^[0-9a-f]{64}$")

    @model_validator(mode="after")
    def require_employee_review(self):
        if (self.employee_id is None) != (self.employee_revision is None):
            raise ValueError("Cần đối chiếu hồ sơ nhân viên trước khi xác nhận.")
        return self


async def _target(db, target_id, *, lock=False):
    target = await db.get(User, target_id, with_for_update=lock, populate_existing=lock)
    if target is None:
        raise HTTPException(404, "Không tìm thấy tài khoản Platform.")
    if not target.identity_subject or target.identity_subject.startswith("platform:"):
        raise HTTPException(409, "Cần định danh Keycloak để gắn hồ sơ HRM.")
    policy = await db.get(ApplicationProvisioningPolicy, (target_id, "hrm"))
    if policy and policy.unlink_operation_id:
        raise HTTPException(409, "Hãy hoàn tất hủy liên kết tài khoản HRM trước.")
    owner = await db.get(ApplicationPolicyOwnership, (target_id, "hrm"))
    payload = identity(target)
    if owner is not None:
        payload["link_operation_id"] = owner.operation_id
    return payload


@router.get("/hrm-employee-candidates")
async def candidates(
    user: CurrentUser, db: Database, response: Response,
    q: Annotated[str, Query(max_length=100)] = "",
    offset: Annotated[int, Query(ge=0, le=100000)] = 0,
):
    response.headers["Cache-Control"] = "no-store"
    await require(db, user.id, MANAGE)
    return await remote("hrm", "GET", "/employee-link/candidates", params={"q": q, "offset": offset})


@router.get("/{target_id}/hrm-employee-link")
async def status(target_id: str, user: CurrentUser, db: Database, response: Response):
    response.headers["Cache-Control"] = "no-store"
    await require(db, user.id, MANAGE)
    return await remote("hrm", "GET", "/employee-link", params=await _target(db, target_id))


@router.put("/{target_id}/hrm-employee-link")
async def change(target_id: str, payload: EmployeeLinkChange, user: CurrentUser, db: Database, response: Response):
    response.headers["Cache-Control"] = "no-store"
    await require(db, user.id, MANAGE)
    target = await _target(db, target_id, lock=True)
    return await remote("hrm", "PUT", "/employee-link", body={
        **target, **payload.model_dump(mode="json"), "actor_id": user.id,
    })

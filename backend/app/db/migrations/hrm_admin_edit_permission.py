"""Add HRM's administrator-only record edit permission to Platform."""

from sqlalchemy import select

from app.db.applications import (
    Application,
    ApplicationPermission,
    ApplicationRole,
    ApplicationRolePermission,
)


async def migrate_hrm_admin_edit_permission(conn) -> None:
    app_key = "hrm"
    code = "hrm.records.admin_edit"

    if not await conn.scalar(select(Application.key).where(Application.key == app_key)):
        raise RuntimeError("Register the HRM application before seeding its authorization catalog.")

    role_id = await conn.scalar(
        select(ApplicationRole.id).where(
            ApplicationRole.application_key == app_key,
            ApplicationRole.key == "admin",
        )
    )
    if role_id is None:
        raise RuntimeError("Seed the HRM admin role before assigning its authorization catalog.")

    permission_id = await conn.scalar(
        select(ApplicationPermission.id).where(
            ApplicationPermission.application_key == app_key,
            ApplicationPermission.code == code,
        )
    )
    if permission_id is None:
        permission_id = f"{app_key}:{code}"
        await conn.execute(
            ApplicationPermission.__table__.insert().values(
                id=permission_id,
                application_key=app_key,
                code=code,
                display_name="Chỉnh sửa toàn bộ bản ghi trên mọi màn hình (Quản trị viên)",
                group_name="Chức năng",
                sort_order=78,
            )
        )

    has_grant = await conn.scalar(
        select(ApplicationRolePermission.role_id).where(
            ApplicationRolePermission.role_id == role_id,
            ApplicationRolePermission.permission_id == permission_id,
        )
    )
    if has_grant is None:
        await conn.execute(
            ApplicationRolePermission.__table__.insert().values(
                role_id=role_id,
                permission_id=permission_id,
            )
        )

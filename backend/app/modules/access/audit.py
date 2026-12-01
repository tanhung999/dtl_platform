"""Nhật ký quyền ghi thay đổi, tài khoản và kết nối đã thực hiện thao tác."""
from sqlalchemy import or_, select

from app.db.access import AccessAuditLog
from app.db.applications import ApplicationPermission, ApplicationRole
from app.modules.system_log.client import audit_client

def record(db, actor, subject, action, changes):
    if action.startswith('application_'):
        from app.core.realtime import mark_changed
        mark_changed(db, subject.id, 'notifications')
    client = audit_client.get()
    db.add(AccessAuditLog(actor_id=actor.id, subject_id=subject.id, actor_name=actor.full_name,
        subject_name=subject.full_name, actor_username=actor.username, subject_username=subject.username,
        action=action, changes=changes, client_ip=client.ip, user_agent=client.user_agent))


async def history_labels(db, rows):
    """Resolve labels for application roles and permissions referenced on this page."""
    requested = {}
    for row in rows:
        changes = row.changes
        application = changes.get('application') if isinstance(changes, dict) else None
        if not isinstance(application, str) or not application:
            continue
        names = requested.setdefault(application, {'roles': set(), 'permissions': set()})
        for snapshot in (changes.get('before'), changes.get('after'), changes):
            if not isinstance(snapshot, dict):
                continue
            for field in ('role_id', 'role_key'):
                if isinstance(snapshot.get(field), str):
                    names['roles'].add(snapshot[field])
            for field, group in (('role_keys', 'roles'), ('permissions', 'permissions'),
                                 ('permission_keys', 'permissions'), ('permission_ids', 'permissions')):
                if isinstance(snapshot.get(field), list):
                    names[group].update(value for value in snapshot[field] if isinstance(value, str))
            if isinstance(snapshot.get('permission_overrides'), dict):
                names['permissions'].update(snapshot['permission_overrides'])

    labels = {application: {'roles': {}, 'permissions': {}} for application in requested}
    for model, code, group in ((ApplicationRole, ApplicationRole.key, 'roles'),
                              (ApplicationPermission, ApplicationPermission.code, 'permissions')):
        applications = [key for key, names in requested.items() if names[group]]
        if not applications:
            continue
        identifiers = set().union(*(requested[key][group] for key in applications))
        result = await db.execute(select(model.application_key, model.id, code, model.display_name)
                                  .where(model.application_key.in_(applications),
                                         or_(model.id.in_(identifiers), code.in_(identifiers))))
        for key, identifier, code_value, name in result:
            for value in (identifier, code_value):
                if value in requested[key][group]:
                    labels[key][group][value] = name
    return labels

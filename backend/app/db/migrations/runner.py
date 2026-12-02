"""Versioned schema upgrades and workspace order data cleanup."""
from sqlalchemy import inspect, text
from app.core.config import settings
from app.core.database import Base, engine
from app.db import models, calendar, organization  # noqa: F401 - register model tables before migrations
from app.db import note_scheduling  # noqa: F401 - register model tables before migrations
from app.db import create_requests  # noqa: F401 - register model tables before migrations
from app.db import access  # noqa: F401 - register model tables before migrations
from app.db import notifications  # noqa: F401 - register model tables before migrations
from app.db import calendar_exceptions  # noqa: F401 - register model tables before migrations
from app.db import applications  # noqa: F401 - register model tables before migrations
from app.db import task_history  # noqa: F401 - register model tables before migrations
from app.db import workspace_versions
from app.db import schedule_changes
from app.db import system_log  # noqa: F401 - register user activity before create_all
from .sharing_reliability import migrate_sharing_reliability
from .calendar_sharing import migrate_calendar_privacy, migrate_access_catalog
from .notifications import migrate_notifications
from .task_deadlines import migrate_task_deadlines
from .note_versions import migrate_note_versions
from .remove_note_event_links import migrate_remove_note_event_links
from .note_scheduling import migrate_note_scheduling
from .note_reliability import migrate_note_reliability
from .collection_scaling import migrate_collection_scaling
from .collection_reliability import migrate_collection_reliability
from .system_log_client import migrate_system_log_client

TABLES = ('tasks', 'calendar_events')

async def task_calendar_schema(conn):
    if conn.dialect.name == 'postgresql':
        for column, datatype in [('due_date', 'DATE'), ('due_time', 'TIME WITHOUT TIME ZONE')]:
            await conn.execute(text(f"ALTER TABLE tasks ALTER COLUMN {column} TYPE {datatype} USING NULLIF({column}::text, '')::{datatype}"))
        for name in TABLES:
            table = Base.metadata.tables[name]
            old = await conn.run_sync(lambda sync, name=name: {c['name']: c for c in inspect(sync).get_columns(name)})
            for column in table.columns:
                if column.name in old and not column.nullable and old[column.name]['nullable']:
                    default = column.default.arg if column.default is not None else None
                    if callable(default):
                        await conn.execute(text(f'UPDATE {name} SET {column.name} = CURRENT_TIMESTAMP WHERE {column.name} IS NULL'))
                    elif default is not None:
                        await conn.execute(text(f'UPDATE {name} SET {column.name} = :value WHERE {column.name} IS NULL'), {'value': default})
                    await conn.execute(text(f'ALTER TABLE {name} ALTER COLUMN {column.name} SET NOT NULL'))
            checks = await conn.run_sync(lambda sync, name=name: {c['name'] for c in inspect(sync).get_check_constraints(name)})
            for constraint in table.constraints:
                if getattr(constraint, 'sqltext', None) is not None and constraint.name not in checks:
                    await conn.execute(text(f'ALTER TABLE {name} ADD CONSTRAINT {constraint.name} CHECK ({constraint.sqltext})'))
    for name in TABLES:
        for index in Base.metadata.tables[name].indexes:
            await conn.run_sync(lambda sync, index=index: index.create(sync, checkfirst=True))

async def upgrade(conn):
    if conn.dialect.name == 'postgresql':
        await conn.execute(text('SELECT pg_advisory_xact_lock(721042026)'))
    from .linked_account_security import migrate_linked_account_security
    await migrate_linked_account_security(conn)
    await migrate_task_deadlines(conn)
    await migrate_calendar_privacy(conn)
    # Add the timestamp before older upgrades inspect timestamp columns.
    from .note_pin_time import migrate_note_pin_time
    await migrate_note_pin_time(conn)
    await conn.run_sync(Base.metadata.create_all)
    from .calendar_recurrence import migrate_calendar_recurrence
    await migrate_calendar_recurrence(conn)
    # workspace_versions is additive; existing accounts begin at zero until their next write.
    await conn.execute(text('CREATE TABLE IF NOT EXISTS schema_migrations (version VARCHAR(80) PRIMARY KEY, applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)'))
    await conn.execute(text("INSERT INTO schema_migrations (version) VALUES ('calendar_001_recurrence') ON CONFLICT (version) DO NOTHING"))
    await conn.execute(text("INSERT INTO schema_migrations (version) VALUES ('calendar_003_occurrence_exceptions') ON CONFLICT (version) DO NOTHING"))
    await conn.execute(text("INSERT INTO schema_migrations (version) VALUES ('calendar_004_scoped_recurrence') ON CONFLICT (version) DO NOTHING"))
    await conn.execute(text("INSERT INTO schema_migrations (version) VALUES ('system_log_001_user_activity_events') ON CONFLICT (version) DO NOTHING"))
    await migrate_system_log_client(conn)
    version = 'task_calendar_001_native_deadlines'
    applied = await conn.scalar(text('SELECT version FROM schema_migrations WHERE version=:version'), {'version': version})
    if not applied:
        await task_calendar_schema(conn)
        await conn.execute(text('INSERT INTO schema_migrations (version) VALUES (:version)'), {'version': version})

    version = 'calendar_notes_001_links_and_version'
    applied = await conn.scalar(text('SELECT version FROM schema_migrations WHERE version=:version'), {'version': version})
    if not applied:
        await migrate_note_versions(conn)
        await conn.execute(text('INSERT INTO schema_migrations (version) VALUES (:version)'), {'version': version})

    version = 'notes_001_reliable_creation_search'
    applied = await conn.scalar(text('SELECT version FROM schema_migrations WHERE version=:version'), {'version': version})
    if not applied:
        await migrate_note_reliability(conn)
        await conn.execute(text('INSERT INTO schema_migrations (version) VALUES (:version)'), {'version': version})

    version = 'collections_001_versions_order_search'
    applied = await conn.scalar(text('SELECT version FROM schema_migrations WHERE version=:version'), {'version': version})
    if not applied:
        await migrate_collection_scaling(conn)
        await conn.execute(text('INSERT INTO schema_migrations (version) VALUES (:version)'), {'version': version})

    version = 'collections_002_reliability_sorted_tasks'
    applied = await conn.scalar(text('SELECT version FROM schema_migrations WHERE version=:version'), {'version': version})
    if not applied:
        await migrate_collection_reliability(conn)
        await conn.execute(text('INSERT INTO schema_migrations (version) VALUES (:version)'), {'version': version})

    version = 'notifications_001_persistent_inbox'
    applied = await conn.scalar(text('SELECT version FROM schema_migrations WHERE version=:version'), {'version': version})
    if not applied:
        await migrate_notifications(conn)
        await conn.execute(text('INSERT INTO schema_migrations (version) VALUES (:version)'), {'version': version})

    version = 'calendar_notes_002_note_schedules'
    applied = await conn.scalar(text('SELECT version FROM schema_migrations WHERE version=:version'), {'version': version})
    if not applied:
        await migrate_note_scheduling(conn)
        await conn.execute(text('INSERT INTO schema_migrations (version) VALUES (:version)'), {'version': version})

    version = 'notes_002_remove_event_links'
    applied = await conn.scalar(text('SELECT version FROM schema_migrations WHERE version=:version'), {'version': version})
    if not applied:
        await migrate_remove_note_event_links(conn)
        await conn.execute(text('INSERT INTO schema_migrations (version) VALUES (:version)'), {'version': version})

    version = 'access_001_readonly_calendar_sharing'
    if not await conn.scalar(text('SELECT version FROM schema_migrations WHERE version=:version'), {'version': version}):
        await migrate_access_catalog(conn)
        await conn.execute(text('INSERT INTO schema_migrations (version) VALUES (:version)'), {'version': version})

    version = 'access_002_sharing_reliability_audit'
    if not await conn.scalar(text('SELECT version FROM schema_migrations WHERE version=:version'), {'version': version}):
        await migrate_sharing_reliability(conn)
        await conn.execute(text('INSERT INTO schema_migrations (version) VALUES (:version)'), {'version': version})

    version = 'applications_001_dynamic_registry'
    if not await conn.scalar(text('SELECT version FROM schema_migrations WHERE version=:version'), {'version': version}):
        from .application_registry import migrate_application_registry
        await migrate_application_registry(conn)
        await conn.execute(text('INSERT INTO schema_migrations (version) VALUES (:version)'), {'version': version})

    version = 'identity_001_external_subject'
    if not await conn.scalar(text('SELECT version FROM schema_migrations WHERE version=:version'), {'version': version}):
        from .external_identity import migrate_external_identity
        await migrate_external_identity(conn)
        await conn.execute(text('INSERT INTO schema_migrations (version) VALUES (:version)'), {'version': version})

    version = 'applications_002_workflows_oidc'
    if not await conn.scalar(text('SELECT version FROM schema_migrations WHERE version=:version'), {'version': version}):
        await conn.execute(text("""
            UPDATE applications
            SET launch_url = :launch_url, callback_path = '/api/auth/oidc/login'
            WHERE key = 'workflows'
              AND callback_path = '/sso-callback'
              AND launch_url IN ('http://localhost:8080', 'http://localhost:8082')
        """), {'launch_url': settings.WORKFLOWS_URL})
        await conn.execute(text('INSERT INTO schema_migrations (version) VALUES (:version)'), {'version': version})

    version = 'applications_003_bookingreports_oidc'
    if not await conn.scalar(text('SELECT version FROM schema_migrations WHERE version=:version'), {'version': version}):
        await conn.execute(text("""
            UPDATE applications
            SET launch_url = :launch_url, callback_path = '/api/auth/oidc/login'
            WHERE key = 'bookingreports'
        """), {'launch_url': settings.BOOKING_REPORTS_URL})
        await conn.execute(text('INSERT INTO schema_migrations (version) VALUES (:version)'), {'version': version})

    version = 'applications_004_per_application_authorization'
    if not await conn.scalar(text('SELECT version FROM schema_migrations WHERE version=:version'), {'version': version}):
        from .application_authorization import migrate_application_authorization
        await migrate_application_authorization(conn)
        await conn.execute(text('INSERT INTO schema_migrations (version) VALUES (:version)'), {'version': version})

    version = 'applications_005_workflow_authorization'
    if not await conn.scalar(text('SELECT version FROM schema_migrations WHERE version=:version'), {'version': version}):
        from .workflow_authorization import migrate_workflow_authorization
        await migrate_workflow_authorization(conn)
        await conn.execute(text('INSERT INTO schema_migrations (version) VALUES (:version)'), {'version': version})

    version = 'applications_006_asset_authorization'
    if not await conn.scalar(text('SELECT version FROM schema_migrations WHERE version=:version'), {'version': version}):
        from .asset_authorization import migrate_asset_authorization
        await migrate_asset_authorization(conn)
        await conn.execute(text("UPDATE applications SET launch_url=:url, callback_path='/api/auth/oidc/login', oidc_client_id='asset-manager', oidc_audience='asset-manager' WHERE key='itam'"), {'url': settings.ASSET_MANAGER_URL})
        await conn.execute(text('INSERT INTO schema_migrations (version) VALUES (:version)'), {'version': version})

    version = 'applications_007_asset_role_key_repair'
    if not await conn.scalar(text('SELECT version FROM schema_migrations WHERE version=:version'), {'version': version}):
        from .asset_authorization import migrate_asset_authorization
        await migrate_asset_authorization(conn)
        await conn.execute(text('INSERT INTO schema_migrations (version) VALUES (:version)'), {'version': version})

    version = 'applications_008_backend_sso'
    if not await conn.scalar(text('SELECT version FROM schema_migrations WHERE version=:version'), {'version': version}):
        await conn.execute(text("""
            UPDATE applications
            SET callback_path = '/api/auth/platform/callback'
            WHERE key IN ('bookingreports', 'workflows', 'itam')
        """))
        await conn.execute(text('INSERT INTO schema_migrations (version) VALUES (:version)'), {'version': version})

    version = 'applications_009_development_apps'
    if not await conn.scalar(text('SELECT version FROM schema_migrations WHERE version=:version'), {'version': version}):
        from .development_applications import migrate_development_applications
        await migrate_development_applications(conn)
        await conn.execute(text('INSERT INTO schema_migrations (version) VALUES (:version)'), {'version': version})

    version = 'applications_010_legacy_login_policy'
    if not await conn.scalar(text('SELECT version FROM schema_migrations WHERE version=:version'), {'version': version}):
        application_columns = await conn.run_sync(
            lambda sync: {column['name'] for column in inspect(sync).get_columns('applications')}
        )
        if 'legacy_login_enabled' not in application_columns:
            await conn.execute(text(
                'ALTER TABLE applications ADD COLUMN legacy_login_enabled BOOLEAN NOT NULL DEFAULT FALSE'
            ))
        await conn.execute(text("""
            UPDATE applications
            SET legacy_login_enabled = TRUE
            WHERE key IN ('bookingreports', 'workflows', 'itam')
        """))
        await conn.execute(text('INSERT INTO schema_migrations (version) VALUES (:version)'), {'version': version})

    version = 'realtime_001_scope_versions'
    if not await conn.scalar(text('SELECT version FROM schema_migrations WHERE version=:version'), {'version': version}):
        await conn.run_sync(lambda sync: workspace_versions.WorkspaceVersion.__table__.create(sync, checkfirst=True))
        await conn.execute(text('INSERT INTO schema_migrations (version) VALUES (:version)'), {'version': version})

    version = 'workspace_003_remove_drag_and_drop'
    if not await conn.scalar(text('SELECT version FROM schema_migrations WHERE version=:version'), {'version': version}):
        from .remove_drag_and_drop import migrate_remove_drag_and_drop
        await migrate_remove_drag_and_drop(conn)
        await conn.execute(text('INSERT INTO schema_migrations (version) VALUES (:version)'), {'version': version})

    version = 'tasks_001_server_search'
    if not await conn.scalar(text('SELECT version FROM schema_migrations WHERE version=:version'), {'version': version}):
        from .task_search import migrate_task_search
        await migrate_task_search(conn)
        await conn.execute(text('INSERT INTO schema_migrations (version) VALUES (:version)'), {'version': version})

    version = 'sharing_003_task_note_privacy'
    if not await conn.scalar(text('SELECT version FROM schema_migrations WHERE version=:version'), {'version': version}):
        from .item_privacy import migrate_item_privacy
        await migrate_item_privacy(conn)
        await conn.execute(text('INSERT INTO schema_migrations (version) VALUES (:version)'), {'version': version})

    version = 'scheduling_001_change_history'
    if not await conn.scalar(text('SELECT version FROM schema_migrations WHERE version=:version'), {'version': version}):
        await conn.run_sync(lambda sync: schedule_changes.ScheduleChange.__table__.create(sync, checkfirst=True))
        await conn.execute(text('INSERT INTO schema_migrations (version) VALUES (:version)'), {'version': version})

    version = 'maintenance_001_retention_receipts'
    if not await conn.scalar(text('SELECT version FROM schema_migrations WHERE version=:version'), {'version': version}):
        from .retention import migrate_retention
        await migrate_retention(conn)
        await conn.execute(text('INSERT INTO schema_migrations (version) VALUES (:version)'), {'version': version})

    version = 'notifications_002_user_selected_reminders'
    if not await conn.scalar(text('SELECT version FROM schema_migrations WHERE version=:version'), {'version': version}):
        from .user_reminders import migrate_user_reminders
        await migrate_user_reminders(conn)
        await conn.execute(text('INSERT INTO schema_migrations (version) VALUES (:version)'), {'version': version})

    version = 'notifications_003_retire_implicit_receipts'
    if not await conn.scalar(text('SELECT version FROM schema_migrations WHERE version=:version'), {'version': version}):
        from .retire_reminder_receipts import migrate_retire_reminder_receipts
        await migrate_retire_reminder_receipts(conn)
        await conn.execute(text('INSERT INTO schema_migrations (version) VALUES (:version)'), {'version': version})

    version = 'notifications_004_shared_calendar_reminders'
    if not await conn.scalar(text('SELECT version FROM schema_migrations WHERE version=:version'), {'version': version}):
        from .shared_notifications import migrate_shared_notifications
        await migrate_shared_notifications(conn)
        await conn.execute(text('INSERT INTO schema_migrations (version) VALUES (:version)'), {'version': version})

    version = 'notifications_005_standalone_note_reminders'
    if not await conn.scalar(text('SELECT version FROM schema_migrations WHERE version=:version'), {'version': version}):
        from .standalone_reminders import migrate_standalone_reminders
        await migrate_standalone_reminders(conn)
        await conn.execute(text('INSERT INTO schema_migrations (version) VALUES (:version)'), {'version': version})

    version = 'calendar_002_server_search'
    if not await conn.scalar(text('SELECT version FROM schema_migrations WHERE version=:version'), {'version': version}):
        from .event_search import migrate_event_search
        await migrate_event_search(conn)
        await conn.execute(text('INSERT INTO schema_migrations (version) VALUES (:version)'), {'version': version})

    version = 'tasks_003_three_priority_levels'
    if not await conn.scalar(text('SELECT version FROM schema_migrations WHERE version=:version'), {'version': version}):
        from .task_priorities import migrate_task_priorities
        await migrate_task_priorities(conn)
        await conn.execute(text('INSERT INTO schema_migrations (version) VALUES (:version)'), {'version': version})

    version = 'tasks_004_resolved_legacy_dates'
    if not await conn.scalar(text('SELECT version FROM schema_migrations WHERE version=:version'), {'version': version}):
        from .resolved_legacy_dates import migrate_resolved_legacy_dates
        await migrate_resolved_legacy_dates(conn)
        await conn.execute(text('INSERT INTO schema_migrations (version) VALUES (:version)'), {'version': version})

    version = 'tasks_005_delegation_and_followers'
    if not await conn.scalar(text('SELECT version FROM schema_migrations WHERE version=:version'), {'version': version}):
        from .task_delegation_and_followers import migrate_task_delegation_and_followers
        await migrate_task_delegation_and_followers(conn)
        await conn.execute(text('INSERT INTO schema_migrations (version) VALUES (:version)'), {'version': version})

    version = 'organization_004_department_delegation'
    if not await conn.scalar(text('SELECT version FROM schema_migrations WHERE version=:version'), {'version': version}):
        from .department_delegation import migrate_department_delegation
        await migrate_department_delegation(conn)
        await conn.execute(text('INSERT INTO schema_migrations (version) VALUES (:version)'), {'version': version})

    version = 'organization_001_catalog'
    if not await conn.scalar(text('SELECT version FROM schema_migrations WHERE version=:version'), {'version': version}):
        from .organization_catalog import migrate_organization_catalog
        await migrate_organization_catalog(conn)
        await conn.execute(text('INSERT INTO schema_migrations (version) VALUES (:version)'), {'version': version})

    version = 'organization_002_hierarchy_locations'
    if not await conn.scalar(text('SELECT version FROM schema_migrations WHERE version=:version'), {'version': version}):
        from .organization_hierarchy_locations import migrate_organization_hierarchy_locations
        await migrate_organization_hierarchy_locations(conn)
        await conn.execute(text('INSERT INTO schema_migrations (version) VALUES (:version)'), {'version': version})

    version = 'organization_003_multiple_report_targets'
    if not await conn.scalar(text('SELECT version FROM schema_migrations WHERE version=:version'), {'version': version}):
        await conn.execute(text('INSERT INTO schema_migrations (version) VALUES (:version)'), {'version': version})

    version = 'notes_002_pin_time'
    if not await conn.scalar(text('SELECT version FROM schema_migrations WHERE version=:version'), {'version': version}):
        await migrate_note_pin_time(conn)
        await conn.execute(text('INSERT INTO schema_migrations (version) VALUES (:version)'), {'version': version})

    version = 'applications_011_booking360_rebranding'
    if not await conn.scalar(text('SELECT version FROM schema_migrations WHERE version=:version'), {'version': version}):
        await conn.execute(text("""
            UPDATE applications
            SET display_name = 'DT Booking 360',
                icon_key = 'booking'
            WHERE key = 'bookingreports'
        """))
        from .development_applications import migrate_development_applications
        await migrate_development_applications(conn)
        await conn.execute(text('INSERT INTO schema_migrations (version) VALUES (:version)'), {'version': version})

    version = 'applications_012_sort_alphabetical'
    if not await conn.scalar(text('SELECT version FROM schema_migrations WHERE version=:version'), {'version': version}):
        await conn.execute(text("UPDATE applications SET sort_order = 10, display_name = 'DT Assets' WHERE key = 'itam'"))
        await conn.execute(text("UPDATE applications SET sort_order = 20, display_name = 'DT Booking 360' WHERE key = 'bookingreports'"))
        await conn.execute(text("UPDATE applications SET sort_order = 30, display_name = 'DT HRM' WHERE key = 'hrm'"))
        await conn.execute(text("UPDATE applications SET sort_order = 40, display_name = 'DT Income Statement' WHERE key = 'income-statement'"))
        await conn.execute(text("UPDATE applications SET sort_order = 50, display_name = 'DT Sales Commission' WHERE key = 'sales-commission'"))
        await conn.execute(text("UPDATE applications SET sort_order = 60, display_name = 'DT Workflow' WHERE key = 'workflows'"))
        await conn.execute(text('INSERT INTO schema_migrations (version) VALUES (:version)'), {'version': version})

    version = 'tasks_006_personal_reminders_completion'
    if not await conn.scalar(text('SELECT version FROM schema_migrations WHERE version=:version'), {'version': version}):
        from .task_personal_reminders import migrate_task_personal_reminders
        await migrate_task_personal_reminders(conn)
        await conn.execute(text('INSERT INTO schema_migrations (version) VALUES (:version)'), {'version': version})

    version = 'calendar_005_repeating_reminders'
    if not await conn.scalar(text('SELECT version FROM schema_migrations WHERE version=:version'), {'version': version}):
        from .repeating_reminders import migrate_repeating_reminders
        await migrate_repeating_reminders(conn)
        await conn.execute(text('INSERT INTO schema_migrations (version) VALUES (:version)'), {'version': version})

    version = 'tasks_007_result_history'
    if not await conn.scalar(text('SELECT version FROM schema_migrations WHERE version=:version'), {'version': version}):
        from .task_result_history import migrate_task_result_history
        await migrate_task_result_history(conn)
        await conn.execute(text('INSERT INTO schema_migrations (version) VALUES (:version)'), {'version': version})

    version = 'access_003_platform_permissions'
    if not await conn.scalar(text('SELECT version FROM schema_migrations WHERE version=:version'), {'version': version}):
        from .platform_permissions import migrate_platform_permissions
        await migrate_platform_permissions(conn)
        await conn.execute(text('INSERT INTO schema_migrations (version) VALUES (:version)'), {'version': version})

    version = 'access_004_unified_administration'
    if not await conn.scalar(text('SELECT version FROM schema_migrations WHERE version=:version'), {'version': version}):
        from .platform_permissions import migrate_platform_permissions
        await migrate_platform_permissions(conn)
        await conn.execute(text('INSERT INTO schema_migrations (version) VALUES (:version)'), {'version': version})

    version = 'applications_011_policy_ownership'
    if not await conn.scalar(text('SELECT version FROM schema_migrations WHERE version=:version'), {'version': version}):
        from .application_policy_ownership import migrate_application_policy_ownership
        await migrate_application_policy_ownership(conn)
        await conn.execute(text('INSERT INTO schema_migrations (version) VALUES (:version)'), {'version': version})

    version = 'applications_012_per_user_provisioning'
    if not await conn.scalar(text('SELECT version FROM schema_migrations WHERE version=:version'), {'version': version}):
        from .per_user_provisioning import migrate_per_user_provisioning
        await migrate_per_user_provisioning(conn)
        await conn.execute(text('INSERT INTO schema_migrations (version) VALUES (:version)'), {'version': version})

    version = 'notifications_006_external_read_sync'
    if not await conn.scalar(text('SELECT version FROM schema_migrations WHERE version=:version'), {'version': version}):
        from .notification_sync import migrate_notification_sync
        await migrate_notification_sync(conn)
        await conn.execute(text('INSERT INTO schema_migrations (version) VALUES (:version)'), {'version': version})
    version = "notifications_007_source_bridge"
    if not await conn.scalar(
        text("SELECT version FROM schema_migrations WHERE version=:version"),
        {"version": version},
    ):
        from .notification_bridge import migrate_notification_bridge

        await migrate_notification_bridge(conn)
        await conn.execute(
            text("INSERT INTO schema_migrations (version) VALUES (:version)"),
            {"version": version},
        )

    await conn.execute(text("INSERT INTO schema_migrations (version) VALUES ('applications_013_linked_security') ON CONFLICT (version) DO NOTHING"))
    version = 'access_005_follower_department_scope'
    if not await conn.scalar(text('SELECT version FROM schema_migrations WHERE version=:version'), {'version': version}):
        from .follower_department_scope import migrate_follower_department_scope
        await migrate_follower_department_scope(conn)
        await conn.execute(text('INSERT INTO schema_migrations (version) VALUES (:version)'), {'version': version})

    version = "applications_014_hrm_authorization"
    if not await conn.scalar(
        text("SELECT version FROM schema_migrations WHERE version=:version"),
        {"version": version},
    ):
        from .hrm_authorization import migrate_hrm_authorization

        await migrate_hrm_authorization(conn)
        await conn.execute(
            text("INSERT INTO schema_migrations (version) VALUES (:version)"),
            {"version": version},
        )

    version = "applications_015_hrm_admin_edit_permission"
    if not await conn.scalar(
        text("SELECT version FROM schema_migrations WHERE version=:version"),
        {"version": version},
    ):
        from .hrm_admin_edit_permission import migrate_hrm_admin_edit_permission

        await migrate_hrm_admin_edit_permission(conn)
        await conn.execute(
            text("INSERT INTO schema_migrations (version) VALUES (:version)"),
            {"version": version},
        )

async def run():
    try:
        async with engine.begin() as conn:
            await upgrade(conn)
    finally:
        await engine.dispose()

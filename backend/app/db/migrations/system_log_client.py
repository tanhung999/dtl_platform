"""Attach connection details to new audit entries and preserve older entries."""
from sqlalchemy import inspect, text


async def migrate_system_log_client(conn):
    version = 'system_log_002_client_details'
    if await conn.scalar(text('SELECT version FROM schema_migrations WHERE version=:version'), {'version': version}):
        return

    for table in ('user_activity_events', 'access_audit_logs'):
        columns = await conn.run_sync(lambda sync: {column['name'] for column in inspect(sync).get_columns(table)})
        for column, length in (('client_ip', 45), ('user_agent', 512)):
            if column not in columns:
                await conn.execute(text(f'ALTER TABLE {table} ADD COLUMN {column} VARCHAR({length})'))
    await conn.execute(text('INSERT INTO schema_migrations (version) VALUES (:version)'), {'version': version})

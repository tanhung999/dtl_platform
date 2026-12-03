from datetime import datetime, timedelta, timezone
from hashlib import sha256
from unittest.mock import AsyncMock, patch
from uuid import uuid4

import httpx
from sqlalchemy import text

from tests.support.api_case import ApiTestCase

from app.core.config import settings
from app.db.access import AccessAuditLog, AccessPermission, AccessRole, RolePermission, UserRole
from app.db.applications import Application, ApplicationPermission, ApplicationRole, OidcSession, UserApplicationAccess
from app.db.migrations.system_log_client import migrate_system_log_client
from app.db.models import User
from app.modules.access.service import MANAGE


ACTIVITY = '/api/admin/system-log/user-events'
REPORT = '/api/integrations/applications/bookingreports/session-events'


class SystemLogTests(ApiTestCase):
    async def asyncSetUp(self):
        await super().asyncSetUp()
        async with self.sessions() as db:
            db.add_all([
                AccessRole(id='log-admin', name='Log administrator'),
                AccessPermission(code=MANAGE, name='Manage'),
                Application(key='bookingreports', display_name='Booking', launch_url='https://booking.test', permission_prefix='bookingreports'),
            ])
            await db.flush()
            db.add_all([
                RolePermission(role_id='log-admin', permission_code=MANAGE),
                UserRole(user_id='alice', role_id='log-admin'),
                UserApplicationAccess(user_id='alice', application_key='bookingreports', enabled=True),
            ])
            await db.commit()

    async def test_sign_in_failure_and_sign_out_are_private(self):
        agent = 'Mozilla/5.0 (Windows NT 10.0) Chrome/131.0.0.0 Edg/131.0.0.0'
        request_headers = {'User-Agent': agent, 'X-Forwarded-For': '198.51.100.22'}
        status, _ = await self.request('POST', '/api/auth/login', user=None, headers_extra=request_headers,
            payload={'username': 'bob', 'password': 'wrong-private-input'})
        self.assertEqual(status, 401)
        status, _ = await self.request('POST', '/api/auth/login', user=None, payload={'username': 'unrecognized-private-input', 'password': 'wrong-private-input'})
        self.assertEqual(status, 401)
        status, _ = await self.request('POST', '/api/auth/login', user=None, payload={'username': 'bob', 'password': 'test-password'})
        self.assertEqual(status, 200)
        status, _ = await self.request('POST', '/api/auth/logout', user='bob')
        self.assertEqual(status, 204)
        status, _ = await self.request('GET', ACTIVITY, user='bob')
        self.assertEqual(status, 403)
        status, page = await self.request('GET', ACTIVITY, query={'q': 'bob', 'limit': 2})
        self.assertEqual(status, 200)
        self.assertEqual([row['action'] for row in page['items']], ['sign_out', 'sign_in'])
        status, denied = await self.request('GET', ACTIVITY, query={'q': 'bob', 'before': page['next_cursor']})
        self.assertEqual(status, 200)
        self.assertEqual([(row['username'], row['outcome'], row['reason']) for row in denied['items']], [('bob', 'denied', 'invalid_credentials')])
        self.assertEqual((denied['items'][0]['client_ip'], denied['items'][0]['user_agent']), ('127.0.0.1', agent))
        status, all_entries = await self.request('GET', ACTIVITY)
        self.assertEqual(status, 200)
        self.assertNotIn('private-input', str(all_entries))
        self.assertNotIn('test-password', str(all_entries))
        self.assertEqual(sum(row['username'] is None for row in all_entries['items']), 1)
        self.assertIn('unknown_account', [row['reason'] for row in all_entries['items']])

    async def test_keycloak_connection_error_records_specific_reason(self):
        with patch.object(settings, 'OIDC_ENABLED', True), patch.object(settings, 'OIDC_CLIENT_SECRET', 'fixture-only'), patch(
            'app.modules.auth.oidc.httpx.AsyncClient.post', new=AsyncMock(side_effect=httpx.ConnectError('private service error')),
        ):
            headers = {'X-Platform-Request': '1', 'Origin': settings.OIDC_FRONTEND_URL}
            status, _ = await self.request('POST', '/api/auth/login', user=None, headers_extra=headers,
                payload={'username': 'bob', 'password': 'test-password'})
            self.assertEqual(status, 503)
        status, page = await self.request('GET', ACTIVITY)
        self.assertEqual(status, 200)
        self.assertEqual([(row['source'], row['outcome'], row['reason']) for row in page['items']], [
            ('keycloak', 'failure', 'identity_unreachable'),
        ])
        self.assertNotIn('private service error', str(page))

    async def test_sso_verification_has_its_own_outcome(self):
        status, _ = await self.request('POST', '/api/sso/launch', user='bob', payload={'target_app': 'bookingreports'})
        self.assertEqual(status, 403)
        status, issued = await self.request('POST', '/api/sso/launch', payload={'target_app': 'bookingreports'})
        self.assertEqual(status, 200)
        redeem = {'ticket': issued['ticket'], 'expected_app': 'bookingreports'}
        status, _ = await self.request('POST', '/api/sso/verify', user=None, payload=redeem)
        self.assertEqual(status, 200)
        status, _ = await self.request('POST', '/api/sso/verify', user=None, payload=redeem)
        self.assertEqual(status, 409)
        status, result = await self.request('GET', ACTIVITY, query={'application': 'bookingreports'})
        self.assertEqual(status, 200)
        self.assertEqual([(row['action'], row['outcome']) for row in result['items']], [
            ('sso_verify', 'denied'), ('sso_verify', 'success'), ('sso_launch', 'success'), ('sso_launch', 'denied'),
        ])
        self.assertNotIn(issued['ticket'], str(result))
        self.assertIsNone(result['items'][0]['client_ip'])
        self.assertEqual(result['items'][2]['client_ip'], '127.0.0.1')

    async def test_cookie_logout_is_recorded_once(self):
        token = 'opaque-test-session-for-audit'
        async with self.sessions() as db:
            db.add(OidcSession(token_hash=sha256(token.encode()).hexdigest(), user_id='bob',
                expires_at=datetime.now(timezone.utc) + timedelta(hours=1)))
            await db.commit()
        headers = {'Cookie': f'{settings.OIDC_SESSION_COOKIE_NAME}={token}',
            'X-Platform-Request': '1', 'Origin': settings.OIDC_FRONTEND_URL}
        with patch.object(settings, 'OIDC_ENABLED', True):
            for _ in range(2):
                status, _ = await self.request('POST', '/api/auth/oidc/logout', user=None, headers_extra=headers)
                self.assertEqual(status, 200)
        status, result = await self.request('GET', ACTIVITY, query={'action': 'sign_out'})
        self.assertEqual(status, 200)
        self.assertEqual([(row['username'], row['source']) for row in result['items']], [('bob', 'keycloak')])
        self.assertNotIn(token, str(result))

    async def test_report_requires_app_credentials_and_is_idempotent(self):
        report = {'event_id': str(uuid4()), 'subject': 'platform:bob', 'action': 'app_sign_in', 'occurred_at': '2026-11-29T17:00:00Z',
            'client_ip': '2001:db8::17', 'user_agent': 'Mozilla/5.0 (iPhone) Version/18.0 Mobile/15E148 Safari/604.1'}
        with patch.object(settings, 'INTEGRATION_BOOKINGREPORTS_SECRET', 'test-booking-credentials'):
            status, _ = await self.request('POST', REPORT, user=None, payload=report, headers_extra={'X-DTL-Integration-Secret': 'incorrect'})
            self.assertEqual(status, 401)
            header = {'X-DTL-Integration-Secret': 'test-booking-credentials'}
            for _ in range(2):
                status, _ = await self.request('POST', REPORT, user=None, payload=report, headers_extra=header)
                self.assertEqual(status, 204)
            status, _ = await self.request('POST', REPORT, user=None, payload={**report, 'action': 'app_sign_out'}, headers_extra=header)
            self.assertEqual(status, 409)
        status, result = await self.request('GET', ACTIVITY, query={'from_date': '2026-11-30', 'to_date': '2026-11-30'})
        self.assertEqual(status, 200)
        self.assertEqual([(row['action'], row['username'], row['source']) for row in result['items']], [('app_sign_in', 'bob', 'application')])
        self.assertEqual((result['items'][0]['client_ip'], result['items'][0]['user_agent']), (report['client_ip'], report['user_agent']))

    async def test_hrm_session_lifecycle_is_visible_and_scoped_to_hrm(self):
        async with self.sessions() as db:
            db.add(Application(key='hrm', display_name='DT HRM', launch_url='https://hrm.test', permission_prefix='hrm'))
            (await db.get(User, 'bob')).identity_subject = 'keycloak-bob'
            await db.commit()

        endpoint = '/api/integrations/applications/hrm/session-events'
        header = {'X-DTL-Integration-Secret': 'test-hrm-credentials'}
        recorded = [('app_sign_in', None), ('app_sign_out', None), ('app_session_revoked', 'platform_revocation')]
        with patch.object(settings, 'INTEGRATION_HRM_SECRET', 'test-hrm-credentials'), patch.object(
            settings, 'INTEGRATION_BOOKINGREPORTS_SECRET', 'test-booking-credentials',
        ):
            for action, reason in recorded:
                report = {'event_id': str(uuid4()), 'subject': 'keycloak-bob', 'action': action, 'reason': reason}
                for _ in range(2):
                    status, _ = await self.request('POST', endpoint, user=None, payload=report, headers_extra=header)
                    self.assertEqual(status, 204)
            booking_header = {'X-DTL-Integration-Secret': 'test-booking-credentials'}
            status, _ = await self.request('POST', endpoint, user=None, payload=report, headers_extra=booking_header)
            self.assertEqual(status, 401)
            status, _ = await self.request('POST', REPORT, user=None, payload=report, headers_extra=booking_header)
            self.assertEqual(status, 422)

        status, result = await self.request('GET', ACTIVITY, query={'application': 'hrm'})
        self.assertEqual(status, 200)
        self.assertEqual([(row['action'], row['reason']) for row in result['items']], recorded[::-1])
        self.assertTrue(all(row['username'] == 'bob' and row['source'] == 'application' for row in result['items']))
        status, result = await self.request('GET', ACTIVITY, query={'application': 'hrm', 'action': 'app_session_revoked'})
        self.assertEqual(status, 200)
        self.assertEqual(len(result['items']), 1)

    async def test_permission_history_uses_existing_rows_and_filters(self):
        async with self.sessions() as db:
            db.add(ApplicationRole(id='bookingreports:manager', application_key='bookingreports', key='manager', display_name='Booking manager'))
            db.add(ApplicationPermission(id='bookingreports:approve', application_key='bookingreports', code='booking.approve', display_name='Approve bookings'))
            for scope in ('bookingreports', None):
                db.add(AccessAuditLog(actor_id='alice', actor_name='Alice', actor_username='alice',
                    subject_id='bob', subject_name='Bob', subject_username='bob', action='application_access_updated',
                    changes={'application': scope, 'before': {'enabled': False}, 'after': {
                        'enabled': True, 'role_id': 'bookingreports:manager', 'permission_overrides': {'booking.approve': True},
                    }},
                    created_at=datetime(2026, 11, 30, tzinfo=timezone.utc)))
            await db.commit()
        status, page = await self.request('GET', '/api/access/history', query={'target_id': 'bob', 'q': 'alice', 'application': 'bookingreports', 'labels': 'true'})
        self.assertEqual(status, 200)
        self.assertEqual(len(page['items']), 1)
        self.assertTrue(page['items'][0]['changes']['after']['enabled'])
        self.assertEqual(page['labels']['bookingreports'], {
            'roles': {'bookingreports:manager': 'Booking manager'}, 'permissions': {'booking.approve': 'Approve bookings'},
        })
        status, _ = await self.request('GET', '/api/access/history', user='bob')
        self.assertEqual(status, 403)

    async def test_permission_change_records_client(self):
        status, _ = await self.request('PATCH', '/api/admin/applications/bookingreports/legacy-login', payload={'enabled': True},
            headers_extra={'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) Firefox/135.0'})
        self.assertEqual(status, 200)
        status, page = await self.request('GET', '/api/access/history', query={'application': 'bookingreports'})
        self.assertEqual(status, 200)
        self.assertEqual([(row['client_ip'], row['user_agent']) for row in page['items']], [
            ('127.0.0.1', 'Mozilla/5.0 (X11; Linux x86_64) Firefox/135.0'),
        ])

    async def test_client_details_migration_preserves_existing_activity(self):
        async with self.engine.begin() as conn:
            await conn.execute(text('CREATE TABLE IF NOT EXISTS schema_migrations (version VARCHAR(80) PRIMARY KEY)'))
            for table in ('user_activity_events', 'access_audit_logs'):
                await conn.execute(text(f'ALTER TABLE {table} DROP COLUMN client_ip'))
                await conn.execute(text(f'ALTER TABLE {table} DROP COLUMN user_agent'))
            await conn.execute(text("INSERT INTO user_activity_events (id, created_at, action, outcome, source) VALUES ('existing-log', '2026-11-30', 'sign_in', 'success', 'platform')"))
            await migrate_system_log_client(conn)
            await migrate_system_log_client(conn)
            row = (await conn.execute(text("SELECT action, client_ip, user_agent FROM user_activity_events WHERE id='existing-log'"))).one()
            self.assertEqual(tuple(row), ('sign_in', None, None))

"""HRM employee notifications use the private inbox and normal account actions."""

from unittest.mock import AsyncMock, patch
from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import delete

from tests.support.api_case import ApiTestCase

from app.core.config import settings
from app.core.security import create_access_token
from app.db.access import AccessPermission, AccessRole, RolePermission, UserRole
from app.db.applications import Application, ApplicationPolicyOwnership
from app.db.models import User
from app.modules.access.service import MANAGE


REPORT = '/api/integrations/applications/hrm/employee-events'
INBOX = '/api/notifications'
USERS = '/api/admin/users'
REVIEW = USERS + '/hrm-notifications/'
REVIEW_REMOTE = 'app.modules.users.hrm_employee_notifications.remote'


class HrmEmployeeNotificationTests(ApiTestCase):
    async def asyncSetUp(self):
        await super().asyncSetUp()
        self.enterContext(patch.object(settings, 'INTEGRATION_HRM_SECRET', 'fixture-only-hrm-secret'))
        self.secret = {'X-DTL-Integration-Secret': 'fixture-only-hrm-secret'}
        async with self.sessions() as db:
            db.add_all([
                Application(key='hrm', display_name='DT HRM', launch_url='https://hrm.test', permission_prefix='hrm', is_active=True),
                AccessRole(id='hrm-notice-admin', name='Fixture account manager'),
                AccessPermission(code=MANAGE, name='Manage Platform'),
                User(id='carol', username='carol', email='carol@example.test', full_name='Carol', password_hash='fixture-only'),
            ])
            await db.flush()
            db.add_all([RolePermission(role_id='hrm-notice-admin', permission_code=MANAGE),
                        UserRole(user_id='alice', role_id='hrm-notice-admin')])
            await db.commit()
        self.tokens['carol'] = create_access_token({'sub': 'carol'})

    async def send(self, kind='employee_created'):
        event = dict(event_id=str(uuid4()), kind=kind, employee_code='HRM-012', full_name='HRM Fixture',
                     occurred_at='2026-11-30T01:00:00Z')
        self.assertEqual((await self.request('POST', REPORT, user=None, payload=event, headers_extra=self.secret))[0], 204)
        _, inbox = await self.request('GET', INBOX)
        return event, inbox['items'][0]['id']

    async def test_only_active_account_admins_receive_events_and_replays_are_idempotent(self):
        event, notice = await self.send()
        self.assertEqual((await self.request('POST', REPORT, user=None, payload=event,
            headers_extra={'X-DTL-Integration-Secret': 'incorrect'}))[0], 401)
        self.assertEqual((await self.request('POST', REPORT, user=None, payload=event, headers_extra=self.secret))[0], 204)
        self.assertEqual((await self.request('POST', REPORT, user=None, payload={**event, 'full_name': 'Different'},
            headers_extra=self.secret))[0], 409)
        self.assertEqual((await self.request('POST', REPORT, user=None, payload={**event, 'action_path': 'invalid'},
            headers_extra=self.secret))[0], 422)

        _, inbox = await self.request('GET', INBOX)
        self.assertEqual(len(inbox['items']), 1)
        self.assertEqual((await self.request('GET', INBOX, user='bob'))[1]['items'], [])
        self.assertEqual((await self.request('GET', f'{INBOX}/{notice}/destination'))[1],
                         {'hrm_employee_notification_id': notice})
        self.assertEqual((await self.request('GET', REVIEW + notice, user='bob'))[0], 403)

        async with self.sessions() as db:
            await db.execute(delete(UserRole).where(UserRole.user_id == 'alice'))
            db.add(UserRole(user_id='carol', role_id='hrm-notice-admin'))
            await db.commit()
        self.assertEqual((await self.request('GET', INBOX))[1]['items'], [])
        self.assertEqual((await self.request('GET', INBOX + '/summary'))[1]['unread_count'], 0)
        self.assertEqual((await self.request('GET', f'{INBOX}/{notice}/destination'))[0], 404)
        self.assertEqual((await self.request('GET', REVIEW + notice, user='carol'))[0], 404)

    async def test_delivery_retries_when_no_active_admin_is_available(self):
        async with self.sessions() as db:
            await db.execute(delete(UserRole).where(UserRole.user_id == 'alice'))
            await db.commit()
        event = {'event_id': str(uuid4()), 'kind': 'employee_created', 'employee_code': 'HRM-013',
                 'full_name': 'Fixture waiting', 'occurred_at': '2026-11-30T01:00:00Z'}
        result, _ = await self.request('POST', REPORT, user=None, payload=event, headers_extra=self.secret)
        self.assertEqual(result, 503)
        async with self.sessions() as db:
            db.add(UserRole(user_id='alice', role_id='hrm-notice-admin'))
            await db.commit()
        result, _ = await self.request('POST', REPORT, user=None, payload=event, headers_extra=self.secret)
        self.assertEqual(result, 204)
        self.assertEqual(len((await self.request('GET', INBOX))[1]['items']), 1)

    async def test_create_notice_prefills_without_a_password_and_creates_only_on_confirm(self):
        _, notice = await self.send()
        detail = {'kind': 'employee_created', 'employee': {'full_name': 'HRM Fixture', 'employee_code': 'HRM-012',
                  'email': 'fixture.hr@example.test'}}
        create = AsyncMock(return_value='kc-fixture-employee')
        with patch(REVIEW_REMOTE, new=AsyncMock(return_value=detail)), patch(
            'app.modules.users.router.keycloak_user_admin.create_user', new=create,
        ):
            code, review = await self.request('GET', REVIEW + notice)
            self.assertEqual(code, 200)
            self.assertEqual(review['fields'], {'username': 'fixture.hr', 'email': 'fixture.hr@example.test',
                                               'employee_code': 'HRM-012', 'full_name': 'HRM Fixture'})
            create.assert_not_awaited()
            payload = {**review['fields'], 'hrm_notification_id': notice, 'password': 'fixture-password'}
            code, account = await self.request('POST', USERS, payload=payload)
            self.assertEqual(code, 201, account)
            self.assertTrue(account['is_active'])
            retry = {**payload, 'username': 'different', 'email': 'different@example.test'}
            self.assertEqual((await self.request('POST', USERS, payload=retry))[0], 409)
            create.assert_awaited_once()
            self.assertEqual((await self.request('GET', REVIEW + notice))[0], 409)

    async def test_create_notice_respects_duplicate_email_and_stale_profile(self):
        _, notice = await self.send()
        employee = {'full_name': 'HRM Fixture', 'employee_code': 'HRM-012', 'email': 'BOB@example.com'}
        with patch(REVIEW_REMOTE, new=AsyncMock(return_value={'kind': 'employee_created', 'employee': employee})):
            self.assertEqual((await self.request('GET', REVIEW + notice))[0], 409)
        with patch(REVIEW_REMOTE, new=AsyncMock(side_effect=HTTPException(409, 'Hồ sơ đã thay đổi.'))), patch(
            'app.modules.users.router.keycloak_user_admin.create_user', new=AsyncMock(),
        ) as create:
            response, _ = await self.request('POST', USERS, payload={
                'full_name': 'HRM Fixture', 'email': 'fixture.hr@example.test', 'username': 'fixture.hr',
                'password': 'fixture-password', 'hrm_notification_id': notice,
            })
            self.assertEqual(response, 409)
            create.assert_not_awaited()

    async def test_offboarding_rechecks_target_and_link_before_disabling_an_account(self):
        operation = str(uuid4())
        async with self.sessions() as db:
            (await db.get(User, 'bob')).identity_subject = 'kc-bob'
            (await db.get(User, 'carol')).identity_subject = 'kc-carol'
            db.add(ApplicationPolicyOwnership(user_id='bob', application_key='hrm', operation_id=operation,
                external_user_id='hrm-bob', imported_snapshot={}))
            await db.commit()
        _, notification = await self.send('employee_terminated')
        report = {'kind': 'employee_terminated', 'employee': {'full_name': 'HRM Fixture', 'employee_code': 'HRM-012'},
                  'account': {'id': 'bob', 'identity_subject': 'kc-bob', 'hrm_user_id': 'hrm-bob', 'operation_id': operation}}
        update = AsyncMock()
        edit = {'full_name': 'Bob', 'email': 'bob@example.com', 'is_active': False, 'hrm_notification_id': notification}
        with patch('app.modules.users.router.keycloak_user_admin.update_user', new=update), patch(
            'app.modules.auth.oidc.end_user_sessions', new=AsyncMock(),
        ) as revoke:
            with patch(REVIEW_REMOTE, new=AsyncMock(return_value=report)):
                code, review = await self.request('GET', REVIEW + notification)
                self.assertEqual(code, 200, review)
                self.assertEqual(review['account']['id'], 'bob')
                self.assertTrue(review['account']['is_active'])
                wrong = {**edit, 'full_name': 'Carol', 'email': 'carol@example.test'}
                self.assertEqual((await self.request('PUT', USERS + '/carol', payload=wrong))[0], 409)

            stale = {**report, 'account': {**report['account'], 'operation_id': str(uuid4())}}
            with patch(REVIEW_REMOTE, new=AsyncMock(return_value=stale)):
                self.assertEqual((await self.request('PUT', USERS + '/bob', payload=edit))[0], 409)
            update.assert_not_awaited()
            revoke.assert_not_awaited()

            with patch(REVIEW_REMOTE, new=AsyncMock(return_value=report)):
                code, updated = await self.request('PUT', USERS + '/bob', payload=edit)
                self.assertEqual(code, 200, updated)
                self.assertFalse(updated['is_active'])
            update.assert_awaited_once()
            revoke.assert_awaited_once()

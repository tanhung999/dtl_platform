"""Record known authentication outcomes using account snapshots and reason codes."""
import logging
from typing import Literal

from sqlalchemy import or_, select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import User
from app.db.system_log import UserActivityEvent
from .client import AuditClient, audit_client

SessionEventAction = Literal['app_sign_in', 'app_sign_out', 'app_session_revoked']
ActivityAction = Literal['sign_in', 'sign_out', 'session_revoked', 'sso_launch', 'sso_verify', SessionEventAction]
ActivityOutcome = Literal['success', 'denied', 'failure']
logger = logging.getLogger(__name__)


def activity(
    action: ActivityAction,
    outcome: ActivityOutcome,
    user: User | None = None,
    *,
    application_key: str | None = 'platform',
    source: str = 'platform',
    reason: str | None = None,
    actor: User | None = None,
) -> UserActivityEvent:
    client = AuditClient() if source == 'application' or action == 'sso_verify' else audit_client.get()
    return UserActivityEvent(
        user_id=user.id if user else None,
        username=user.username if user else None,
        full_name=user.full_name if user else None,
        actor_username=actor.username if actor else None,
        application_key=application_key,
        action=action,
        outcome=outcome,
        reason=reason,
        source=source,
        client_ip=client.ip,
        user_agent=client.user_agent,
    )


async def find_login_account(db: AsyncSession, login: str) -> User | None:
    identifier = login.strip().lower()
    rows = (await db.scalars(select(User).where(or_(
        User.username == identifier, User.email == identifier,
    )).limit(2))).all()
    return rows[0] if len(rows) == 1 else None


async def record_rejection(db: AsyncSession, entry: UserActivityEvent) -> None:
    # The rejected request's changes would be rolled back by get_db. Persist
    # only its audit event before raising the original error to the client.
    await db.rollback()
    try:
        db.add(entry)
        await db.commit()
    except SQLAlchemyError:
        await db.rollback()
        logger.warning('Could not persist a rejected authentication event')

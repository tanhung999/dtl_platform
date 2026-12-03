"""Private persistent inbox, delivery queue and versioned recipient preferences."""
import uuid
from sqlalchemy import Boolean, CheckConstraint, Column, ForeignKey, Index, Integer, String, UniqueConstraint, text
from app.db.types import UTCDateTime
from app.core.database import Base
from app.db.models import utcnow


class Notification(Base):
    __tablename__ = 'notifications'
    __table_args__ = (
        UniqueConstraint('user_id', 'source', 'event_key', name='uq_notification_delivery'),
        CheckConstraint("source IN ('platform','bookingreports','workflows','itam')", name='ck_notification_source'),
        Index('ix_notifications_feed', 'user_id', 'dismissed_at', 'created_at', 'id'),
        Index('ix_notifications_unread', 'user_id', 'created_at', 'id', postgresql_where=text('read_at IS NULL AND dismissed_at IS NULL'), sqlite_where=text('read_at IS NULL AND dismissed_at IS NULL')),
    )
    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    user_id = Column(String(36), ForeignKey('users.id', ondelete='CASCADE'), nullable=False)
    # Only shared deliveries carry an owner; NULL preserves existing personal history.
    calendar_owner_id = Column(String(36), ForeignKey('users.id', ondelete='CASCADE'), nullable=True, index=True)
    source = Column(String(20), nullable=False)
    event_key = Column(String(200), nullable=False)
    fingerprint = Column(String(64), nullable=False)
    kind = Column(String(40), nullable=False)
    title = Column(String(255), nullable=False)
    body = Column(String(1200), nullable=False, default='')
    resource_type = Column(String(40), nullable=False, default='')
    resource_id = Column(String(128), nullable=False, default='')
    action_path = Column(String(500), nullable=False, default='')
    note_id = Column(String(36), ForeignKey('notes.id', ondelete='SET NULL'), nullable=True, index=True)
    task_id = Column(String(36), ForeignKey('tasks.id', ondelete='SET NULL'), nullable=True, index=True)
    event_id = Column(String(36), ForeignKey('calendar_events.id', ondelete='SET NULL'), nullable=True, index=True)
    reminder_version = Column(Integer, nullable=True)
    deadline_version = Column(Integer, nullable=True)
    due_at = Column(UTCDateTime(), nullable=True)
    occurred_at = Column(UTCDateTime(), nullable=False)
    created_at = Column(UTCDateTime(), nullable=False, default=utcnow)
    read_at = Column(UTCDateTime(), nullable=True)
    dismissed_at = Column(UTCDateTime(), nullable=True)
    snoozed_until = Column(UTCDateTime(), nullable=True)


class HrmEmployeeEvent(Base):
    __tablename__ = 'hrm_employee_events'

    id = Column(String(36), primary_key=True)
    kind = Column(String(40), nullable=False)
    fingerprint = Column(String(64), nullable=False)
    # Retain the outcome so a retry cannot create another account after deletion.
    created_account_id = Column(String(36), nullable=True)


class NotificationJob(Base):
    __tablename__ = 'notification_jobs'
    __table_args__ = (
        Index('ix_notification_jobs_due', 'available_at', 'id', postgresql_where=text('processed_at IS NULL'), sqlite_where=text('processed_at IS NULL')),
        Index('ix_notification_jobs_retention', 'processed_at', 'id', postgresql_where=text('processed_at IS NOT NULL'), sqlite_where=text('processed_at IS NOT NULL')),
    )
    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    note_id = Column(String(36), ForeignKey('notes.id', ondelete='CASCADE'), nullable=True, index=True)
    task_id = Column(String(36), ForeignKey('tasks.id', ondelete='CASCADE'), nullable=True, index=True)
    event_id = Column(String(36), ForeignKey('calendar_events.id', ondelete='CASCADE'), nullable=True, index=True)
    reminder_version = Column(Integer, nullable=True)
    user_id = Column(String(36), ForeignKey('users.id', ondelete='CASCADE'), nullable=False)
    recipient_id = Column(String(36), ForeignKey('users.id', ondelete='CASCADE'), nullable=True)
    deadline_version = Column(Integer, nullable=False)
    kind = Column(String(20), nullable=False)
    event_key = Column(String(200), nullable=False, unique=True)
    scheduled_at = Column(UTCDateTime(), nullable=False)
    available_at = Column(UTCDateTime(), nullable=False)
    processed_at = Column(UTCDateTime(), nullable=True)


class NotificationPreference(Base):
    __tablename__ = 'notification_preferences'
    user_id = Column(String(36), ForeignKey('users.id', ondelete='CASCADE'), primary_key=True)
    task_reminders = Column(Boolean, nullable=False, default=True, server_default=text('true'))
    bookingreports = Column(Boolean, nullable=False, default=True, server_default=text('true'))
    workflows = Column(Boolean, nullable=False, default=True, server_default=text('true'))
    itam = Column(Boolean, nullable=False, default=True, server_default=text('true'))
    version = Column(Integer, nullable=False, default=0, server_default='0')


class TaskReminderPreference(Base):
    """A missing row inherits the creator; a null selection is an explicit opt-out."""
    __tablename__ = 'task_reminder_preferences'
    task_id = Column(String(36), ForeignKey('tasks.id', ondelete='CASCADE'), primary_key=True)
    user_id = Column(String(36), ForeignKey('users.id', ondelete='CASCADE'), primary_key=True)
    reminder_minutes = Column(Integer, nullable=True)
    reminder_at = Column(UTCDateTime(), nullable=True)
    version = Column(Integer, nullable=False, default=0, server_default='0')
    updated_at = Column(UTCDateTime(), nullable=False, default=utcnow)


class ExternalNotificationState(Base):
    """Bind an external delivery to one confirmed account link and read revision."""
    __tablename__ = 'external_notification_states'
    __table_args__ = (
        Index("ix_external_notification_link_id", "link_operation_id", "external_id"),
    )
    notification_id = Column(String(36), ForeignKey('notifications.id', ondelete='CASCADE'), primary_key=True)
    external_id = Column(String(160), nullable=False)
    identity_subject = Column(String(255), nullable=False)
    external_user_id = Column(String(100), nullable=False)
    link_operation_id = Column(String(36), nullable=False)
    read_version = Column(Integer, nullable=False, default=0, server_default='0')
    source_read_version = Column(Integer, nullable=False, default=0, server_default="0")
    source_visible = Column(
        Boolean, nullable=False, default=True, server_default=text("true")
    )


class NotificationReadOutbox(Base):
    """Latest local read state survives restarts until the source acknowledges it."""
    __tablename__ = 'notification_read_outbox'
    __table_args__ = (Index('ix_notification_read_outbox_pending', 'updated_at', 'notification_id',
        postgresql_where=text('acknowledged_revision < revision'), sqlite_where=text('acknowledged_revision < revision')), )
    notification_id = Column(String(36), ForeignKey('external_notification_states.notification_id', ondelete='CASCADE'), primary_key=True)
    revision = Column(Integer, nullable=False)
    acknowledged_revision = Column(Integer, nullable=False, default=0, server_default='0')
    updated_at = Column(UTCDateTime(), nullable=False, default=utcnow)

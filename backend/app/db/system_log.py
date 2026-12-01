from uuid import uuid4

from sqlalchemy import Column, Index, String, UniqueConstraint

from app.core.database import Base
from app.db.models import UTCDateTime, utcnow


class UserActivityEvent(Base):
    __tablename__ = 'user_activity_events'
    __table_args__ = (
        Index('ix_user_activity_recent', 'created_at', 'id'),
        Index('ix_user_activity_application_recent', 'application_key', 'created_at', 'id'),
        UniqueConstraint('application_key', 'report_id', name='uq_user_activity_application_report'),
    )

    id = Column(String(36), primary_key=True, default=lambda: str(uuid4()))
    created_at = Column(UTCDateTime(), nullable=False, default=utcnow)
    # Account names are snapshots so the entry remains readable after renaming.
    user_id = Column(String(36), nullable=True)
    username = Column(String(80), nullable=True)
    full_name = Column(String(120), nullable=True)
    actor_username = Column(String(80), nullable=True)
    application_key = Column(String(80), nullable=True)
    action = Column(String(32), nullable=False)
    outcome = Column(String(16), nullable=False)
    reason = Column(String(40), nullable=True)
    source = Column(String(24), nullable=False)
    report_id = Column(String(36), nullable=True)
    client_ip = Column(String(45), nullable=True)
    user_agent = Column(String(512), nullable=True)

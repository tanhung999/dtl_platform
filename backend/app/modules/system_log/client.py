"""Request metadata for audit records written by endpoint and service code."""
from contextvars import ContextVar
from dataclasses import dataclass
from ipaddress import ip_address

from starlette.datastructures import Headers
from starlette.types import ASGIApp, Receive, Scope, Send


@dataclass(frozen=True, slots=True)
class AuditClient:
    ip: str | None = None
    user_agent: str | None = None


audit_client = ContextVar('audit_client', default=AuditClient())


def normalize_ip(value: str | None) -> str | None:
    if not value:
        return None
    try:
        return str(ip_address(value.split('%', 1)[0]))
    except ValueError:
        return None


def normalize_user_agent(value: str | None) -> str | None:
    return ''.join(char for char in (value or '')[:512] if char.isprintable()).strip() or None


class AuditClientMiddleware:
    def __init__(self, app: ASGIApp):
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send):
        if scope['type'] != 'http' or scope['path'].startswith('/api/integrations/'):
            await self.app(scope, receive, send)
            return
        # Uvicorn resolves forwarded addresses only when the proxy is trusted.
        peer = scope.get('client')
        client = AuditClient(normalize_ip(peer[0] if peer else None),
                             normalize_user_agent(Headers(scope=scope).get('user-agent')))
        token = audit_client.set(client)
        try:
            await self.app(scope, receive, send)
        finally:
            audit_client.reset(token)

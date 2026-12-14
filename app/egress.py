"""SSRF-safe outbound HTTP: resolve once, enforce egress policy, pin the connection IP."""

from __future__ import annotations

import http.client
import ipaddress
import os
import socket
import ssl
import time
import urllib.request
from urllib.parse import urlsplit

_LOCAL_HOSTS = frozenset({"localhost", "127.0.0.1", "::1"})
_DEV_INTERNAL_HOSTS = frozenset({"host.docker.internal"})

class EgressBlocked(OSError):
    """Raised when an outbound target resolves outside the allowed network."""

def _env_allowlist() -> frozenset[str]:
    raw = os.environ.get("MARKETSTUDIO_AI_EGRESS_ALLOW") or ""
    return frozenset(part.strip().lower().rstrip(".") for part in raw.split(",") if part.strip())

def _is_forbidden(ip: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    return (
        not ip.is_global or ip.is_multicast
    )

def resolve_connect_ip(host: str, port: int, *, public_only: bool = False) -> str:
    """Resolve host once and return a pinned IP after enforcing the egress policy.

    Loopback hosts may resolve to loopback only. Explicitly allowlisted hosts
    (MARKETSTUDIO_AI_EGRESS_ALLOW) may use private addresses. Every other host
    must resolve exclusively to public addresses, so a DNS answer that changes
    between validation and connect cannot redirect the socket to an internal IP.
    """
    clean = (host or "").strip().lower().rstrip(".")
    if not clean:
        raise EgressBlocked("Host kosong.")
    is_dev = (os.environ.get("MARKETSTUDIO_ENV") or "").strip().lower() == "development"
    allowlisted = not public_only and clean in _env_allowlist()
    is_production = (os.environ.get("MARKETSTUDIO_ENV") or "").strip().lower() == "production"
    local = not public_only and (clean in _LOCAL_HOSTS and (not is_production or allowlisted)
             or (is_dev and clean in _DEV_INTERNAL_HOSTS))
    try:
        infos = socket.getaddrinfo(clean, port, type=socket.SOCK_STREAM)
    except OSError as exc:
        raise EgressBlocked(f"Host tidak dapat di-resolve: {clean}.") from exc
    addresses: list[str] = []
    for info in infos:
        address = str(info[4][0])
        if address not in addresses:
            addresses.append(address)
    if not addresses:
        raise EgressBlocked(f"Host tidak memiliki alamat: {clean}.")
    for address in addresses:
        try:
            ip = ipaddress.ip_address(address)
        except ValueError:
            raise EgressBlocked("Alamat hasil resolusi tidak valid.") from None
        if local:
            if not (ip.is_loopback or (is_dev and clean in _DEV_INTERNAL_HOSTS and _is_forbidden(ip))):
                raise EgressBlocked("Host lokal mengarah ke alamat non-lokal.")
            continue
        if allowlisted:
            continue
        if _is_forbidden(ip):
            raise EgressBlocked(f"Tujuan {clean} mengarah ke jaringan privat atau terlarang.")
    return addresses[0]

def _host_port(authority: str, default_port: int) -> tuple[str, int]:
    split = urlsplit("//" + authority)
    if not split.hostname:
        raise EgressBlocked("Host tidak valid.")
    return split.hostname, split.port or default_port

class _PinnedHTTPConnection(http.client.HTTPConnection):
    pinned_ip = ""

    def connect(self) -> None:
        self.sock = socket.create_connection((self.pinned_ip, self.port), self.timeout)

class _PinnedHTTPSConnection(http.client.HTTPSConnection):
    pinned_ip = ""

    def connect(self) -> None:
        sock = socket.create_connection((self.pinned_ip, self.port), self.timeout)
        self.sock = self._context.wrap_socket(sock, server_hostname=self.host)

class _PinnedHTTPHandler(urllib.request.HTTPHandler):
    def __init__(self, *, public_only: bool = False):
        super().__init__()
        self._public_only = public_only

    def http_open(self, req):
        host, port = _host_port(req.host, 80)
        pinned = resolve_connect_ip(host, port, public_only=True) if self._public_only else resolve_connect_ip(host, port)

        class Connection(_PinnedHTTPConnection):
            pinned_ip = pinned

        return self.do_open(Connection, req)

class _PinnedHTTPSHandler(urllib.request.HTTPSHandler):
    def __init__(self, *, public_only: bool = False, deadline: float | None = None):
        super().__init__()
        self._public_only = public_only
        self._deadline = deadline

    def https_open(self, req):
        host, port = _host_port(req.host, 443)
        pinned = resolve_connect_ip(host, port, public_only=True) if self._public_only else resolve_connect_ip(host, port)
        if self._deadline is not None:
            remaining = self._deadline - time.monotonic()
            if remaining <= 0:
                raise TimeoutError("Outbound deadline exceeded")
            req.timeout = remaining
        context = self._context or ssl._create_default_https_context()

        class Connection(_PinnedHTTPSConnection):
            pinned_ip = pinned

            def __init__(self, hostname, **kwargs):
                kwargs["context"] = context
                super().__init__(hostname, **kwargs)

        return self.do_open(Connection, req)

def build_opener(*handlers: urllib.request.BaseHandler, public_only: bool = False, deadline: float | None = None) -> urllib.request.OpenerDirector:
    """Opener that blocks redirects-agnostic SSRF: direct, pinned connections only."""
    return urllib.request.build_opener(
        urllib.request.ProxyHandler({}),
        _PinnedHTTPHandler(public_only=public_only),
        _PinnedHTTPSHandler(public_only=public_only, deadline=deadline),
        *handlers,
    )

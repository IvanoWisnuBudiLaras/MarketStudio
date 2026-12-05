"""TOTP verification for the single provisioned production administrator."""
from __future__ import annotations

import base64
import binascii
import hashlib
import hmac
import os
import re
import time

from app.domain import DomainError


def admin_totp_secret() -> bytes | None:
    encoded = os.environ.get("MARKETSTUDIO_ADMIN_TOTP_SECRET", "").strip().upper()
    if not re.fullmatch(r"[A-Z2-7]{32,128}", encoded):
        return None
    try:
        return base64.b32decode(encoded + "=" * (-len(encoded) % 8))
    except binascii.Error:
        return None


def _totp(secret: bytes, counter: int) -> str:
    digest = hmac.new(secret, counter.to_bytes(8, "big"), hashlib.sha1).digest()
    offset = digest[-1] & 15
    return f"{(int.from_bytes(digest[offset:offset + 4], 'big') & 0x7fffffff) % 1000000:06d}"


def verified_counter(code: object) -> int:
    secret = admin_totp_secret()
    if secret is None:
        raise DomainError(503, "admin_mfa_unconfigured", "Verifikasi administrator belum dikonfigurasi.")
    if isinstance(code, str) and re.fullmatch(r"[0-9]{6}", code):
        current = int(time.time()) // 30
        for counter in (current, current - 1, current + 1):
            if hmac.compare_digest(_totp(secret, counter), code):
                return counter
    raise DomainError(403, "admin_mfa_required", "Masukkan kode authenticator administrator yang berlaku.")

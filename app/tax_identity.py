"""Protect tax identifiers with a dedicated encryption and lookup key."""

from __future__ import annotations

import base64
import hashlib
import hmac
import os

from cryptography.fernet import Fernet, InvalidToken

from app.domain import DomainError

PREFIX = "fernet:v1:"


def _keys() -> tuple[Fernet, bytes]:
    raw = os.environ.get("MARKETSTUDIO_TAX_IDENTITY_KEY", "").strip()
    try:
        key = raw.encode("ascii")
        cipher = Fernet(key)
        secret = base64.urlsafe_b64decode(key)
    except (ValueError, UnicodeError):
        raise DomainError(503, "tax_identity_key_unavailable", "Kunci identitas pajak belum tersedia atau tidak valid.") from None
    lookup_key = hmac.digest(secret, b"marketstudio/tax-identity/lookup/v1", "sha256")
    return cipher, lookup_key


def _digest(digits: str, key: bytes) -> str:
    return hmac.new(key, digits.encode("ascii"), hashlib.sha256).hexdigest()


def assert_ready(conn) -> tuple[Fernet, bytes]:
    """Reject missing keys, legacy rows, and keys that cannot read existing data."""
    cipher, key = _keys()
    if conn.execute("SELECT 1 FROM tax_identities WHERE npwp_encrypted NOT LIKE ? LIMIT 1", (PREFIX + "%",)).fetchone():
        raise DomainError(503, "tax_identity_migration_required", "Migrasi identitas pajak diperlukan sebelum menyimpan identitas baru.")
    sample = conn.execute("SELECT npwp_encrypted, npwp_digest FROM tax_identities LIMIT 1").fetchone()
    if sample:
        _verify(sample["npwp_encrypted"], sample["npwp_digest"], cipher, key)
    return cipher, key


def protect(conn, digits: str) -> tuple[str, str]:
    """Require migration before writing and serialize duplicate checks."""
    conn.acquire_write_lock("tax-identity")
    cipher, key = assert_ready(conn)
    digest = _digest(digits, key)
    if conn.execute("SELECT 1 FROM tax_identities WHERE npwp_digest = ?", (digest,)).fetchone():
        raise DomainError(409, "npwp_already_registered", "NPWP sudah terdaftar pada akun lain.", {"npwp": "NPWP sudah terdaftar."})
    return PREFIX + cipher.encrypt(digits.encode("ascii")).decode("ascii"), digest


def _verify(encrypted: str, digest: str, cipher: Fernet, key: bytes) -> str:
    try:
        if not encrypted.startswith(PREFIX):
            raise ValueError
        digits = cipher.decrypt(encrypted[len(PREFIX):].encode("ascii")).decode("ascii")
        if len(digits) not in (15, 16) or not digits.isdigit() or not hmac.compare_digest(_digest(digits, key), digest):
            raise ValueError
        return digits
    except (InvalidToken, ValueError, UnicodeError):
        raise DomainError(503, "tax_identity_integrity_error", "Kunci atau data identitas pajak tidak valid.") from None


def migrate(conn) -> int:
    """Migrate legacy Base64 rows atomically inside the caller's transaction."""
    cipher, key = _keys()
    conn.acquire_write_lock("tax-identity")
    if conn.dialect == "postgres" and conn.execute(
        "SELECT row_security_active('tax_identities'::regclass) AS active"
    ).fetchone()["active"]:
        raise DomainError(403, "tax_identity_migrator_required", "Gunakan role migrator yang dapat memeriksa seluruh identitas pajak.")
    rows = conn.execute("SELECT tax_identity_id, npwp_encrypted, npwp_digest FROM tax_identities").fetchall()
    converted = []
    seen: set[str] = set()
    for row in rows:
        encrypted, old_digest = row["npwp_encrypted"], row["npwp_digest"]
        if encrypted.startswith(PREFIX):
            digits = _verify(encrypted, old_digest, cipher, key)
        else:
            try:
                digits = base64.b64decode(encrypted, validate=True).decode("ascii")
                if len(digits) not in (15, 16) or not digits.isdigit() or not hmac.compare_digest(hashlib.sha256(digits.encode("ascii")).hexdigest(), old_digest):
                    raise ValueError
            except (ValueError, UnicodeError):
                raise DomainError(503, "tax_identity_integrity_error", "Data identitas pajak lama tidak valid.") from None
            converted.append((PREFIX + cipher.encrypt(digits.encode("ascii")).decode("ascii"), _digest(digits, key), row["tax_identity_id"]))
        digest = _digest(digits, key)
        if digest in seen:
            raise DomainError(409, "tax_identity_duplicate", "Identitas pajak duplikat memerlukan penyelesaian sebelum migrasi.")
        seen.add(digest)
    for values in converted:
        conn.execute("UPDATE tax_identities SET npwp_encrypted = ?, npwp_digest = ? WHERE tax_identity_id = ?", values)
    return len(converted)

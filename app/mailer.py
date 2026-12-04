"""Stdlib SMTP email delivery for MarketStudio production authentication flows."""

from __future__ import annotations

import os
import smtplib
import socket
import ssl
from dataclasses import dataclass
from email.message import EmailMessage
from pathlib import Path
from urllib.parse import urlsplit

from app.domain import DomainError


@dataclass(frozen=True)
class SmtpConfig:
    """Validated SMTP configuration for transactional authentication emails."""

    host: str
    port: int
    sender: str
    security: str = "starttls"
    username: str = ""
    password: str = ""
    timeout: float = 10.0
    ca_file: str | None = None
    app_base_url: str | None = None


def _reject_crlf(value: str, label: str) -> str:
    if "\r" in value or "\n" in value or "\x00" in value:
        raise ValueError(f"{label} tidak boleh mengandung karakter baris baru.")
    return value


def _validate_email_address(raw: str, label: str) -> str:
    clean = _reject_crlf(raw.strip(), label)
    if not clean or len(clean) > 254 or "@" not in clean or " " in clean:
        raise ValueError(f"{label} harus berupa alamat email yang valid.")
    local, _, domain = clean.partition("@")
    if not local or not domain or "." not in domain:
        raise ValueError(f"{label} harus berupa alamat email yang valid.")
    return clean


def _validate_app_base_url(raw: str, *, is_production: bool) -> str | None:
    clean = raw.strip()
    if not clean:
        return None
    parsed = urlsplit(clean)
    if parsed.username or parsed.password or parsed.query or parsed.fragment:
        raise ValueError("MARKETSTUDIO_APP_BASE_URL tidak boleh berisi kredensial, query, atau fragment.")
    scheme = parsed.scheme.lower()
    if is_production and scheme != "https":
        raise ValueError("MARKETSTUDIO_APP_BASE_URL wajib menggunakan skema https:// di produksi.")
    if scheme not in {"http", "https"} or not parsed.netloc:
        raise ValueError("MARKETSTUDIO_APP_BASE_URL harus berupa URL origin yang valid.")
    return f"{scheme}://{parsed.netloc}"


def resolve_registration_mode() -> str:
    """Resolve and validate registration mode ('open' or 'closed')."""
    raw = (os.environ.get("MARKETSTUDIO_REGISTRATION_MODE") or "").strip().lower()
    if not raw:
        return "open"
    if raw not in {"open", "closed", "trial"}:
        raise RuntimeError("MARKETSTUDIO_REGISTRATION_MODE harus bernilai 'open', 'closed', atau 'trial'.")
    return raw


def resolve_smtp_config(*, require_in_production: bool = False) -> SmtpConfig | None:
    """Resolve SMTP settings from environment variables, failing closed in production when required."""
    env_mode = (os.environ.get("MARKETSTUDIO_ENV") or "").strip().lower()
    is_production = env_mode == "production"

    host = (os.environ.get("MARKETSTUDIO_SMTP_HOST") or "").strip()
    if not host:
        if require_in_production:
            raise RuntimeError("Configure MARKETSTUDIO_SMTP_HOST and MARKETSTUDIO_SMTP_FROM for production auth.")
        return None

    try:
        host = _reject_crlf(host, "MARKETSTUDIO_SMTP_HOST")
        raw_port = (os.environ.get("MARKETSTUDIO_SMTP_PORT") or "").strip()
        raw_sec = (os.environ.get("MARKETSTUDIO_SMTP_SECURITY") or "").strip().lower()
        if raw_port:
            port = int(raw_port)
        elif raw_sec == "ssl":
            port = 465
        else:
            port = 587
        if not 1 <= port <= 65535:
            raise ValueError("MARKETSTUDIO_SMTP_PORT harus 1..65535.")

        security = raw_sec or ("ssl" if port == 465 else "starttls")
        if security not in {"starttls", "ssl", "none"}:
            raise ValueError("MARKETSTUDIO_SMTP_SECURITY harus 'starttls', 'ssl', atau 'none'.")
        if is_production and security == "none":
            raise ValueError("SMTP produksi wajib menggunakan TLS (starttls atau ssl).")

        sender = _validate_email_address(os.environ.get("MARKETSTUDIO_SMTP_FROM") or "", "MARKETSTUDIO_SMTP_FROM")
        username = _reject_crlf((os.environ.get("MARKETSTUDIO_SMTP_USER") or "").strip(), "MARKETSTUDIO_SMTP_USER")
        password = os.environ.get("MARKETSTUDIO_SMTP_PASSWORD") or ""
        if username and not password:
            raise ValueError("MARKETSTUDIO_SMTP_PASSWORD wajib diisi saat MARKETSTUDIO_SMTP_USER diset.")

        raw_timeout = (os.environ.get("MARKETSTUDIO_SMTP_TIMEOUT") or "10").strip()
        timeout = float(raw_timeout)
        if not (0.5 <= timeout <= 60.0):
            raise ValueError("MARKETSTUDIO_SMTP_TIMEOUT harus 0.5..60 detik.")

        raw_ca = (os.environ.get("MARKETSTUDIO_SMTP_CA_FILE") or "").strip()
        ca_file: str | None = None
        if raw_ca:
            ca_path = Path(raw_ca).expanduser().resolve()
            if not ca_path.is_file():
                raise ValueError("MARKETSTUDIO_SMTP_CA_FILE tidak ditemukan.")
            ca_file = str(ca_path)

        app_base_url = _validate_app_base_url(
            os.environ.get("MARKETSTUDIO_APP_BASE_URL") or "",
            is_production=is_production,
        )
    except ValueError as exc:
        raise RuntimeError(f"Konfigurasi SMTP tidak valid: {exc}") from exc

    return SmtpConfig(
        host=host,
        port=port,
        sender=sender,
        security=security,
        username=username,
        password=password,
        timeout=timeout,
        ca_file=ca_file,
        app_base_url=app_base_url,
    )


def send_auth_email(config: SmtpConfig, *, to_email: str, subject: str, text_body: str) -> None:
    """Send an authentication email via SMTP with TLS certificate verification."""
    clean_to = _validate_email_address(to_email, "Email tujuan")
    clean_subject = _reject_crlf(subject.strip(), "Subjek email")

    msg = EmailMessage()
    msg["From"] = config.sender
    msg["To"] = clean_to
    msg["Subject"] = clean_subject
    msg.set_content(text_body)

    ssl_ctx = ssl.create_default_context(cafile=config.ca_file) if config.security in {"starttls", "ssl"} else None
    ehlo_host = (urlsplit(config.app_base_url).hostname if config.app_base_url else None) or socket.gethostname() or "localhost"

    try:
        if config.security == "ssl":
            assert ssl_ctx is not None
            with smtplib.SMTP_SSL(config.host, config.port, local_hostname=ehlo_host, timeout=config.timeout, context=ssl_ctx) as server:
                if config.username:
                    server.login(config.username, config.password)
                server.send_message(msg)
        else:
            with smtplib.SMTP(config.host, config.port, local_hostname=ehlo_host, timeout=config.timeout) as server:
                server.ehlo()
                if config.security == "starttls":
                    assert ssl_ctx is not None
                    server.starttls(context=ssl_ctx)
                    server.ehlo()
                if config.username:
                    server.login(config.username, config.password)
                server.send_message(msg)
    except (smtplib.SMTPException, OSError, ssl.SSLError, TimeoutError) as exc:
        raise DomainError(
            503,
            "email_delivery_unavailable",
            "Layanan pengiriman email sedang tidak tersedia. Silakan coba lagi.",
        ) from exc


def build_verification_email(*, full_name: str, token: str, app_base_url: str | None) -> tuple[str, str]:
    """Build verification email subject and plain-text body."""
    origin_hint = f"\nBuka aplikasi: {app_base_url}\n" if app_base_url else "\n"
    subject = "Verifikasi Email MarketStudio"
    body = (
        f"Halo {full_name},\n\n"
        "Terima kasih telah mendaftar di MarketStudio.\n"
        "Masukkan kode verifikasi berikut untuk mengaktifkan akun Anda (berlaku 24 jam):\n\n"
        f"{token}\n"
        f"{origin_hint}"
        "Jika Anda tidak merasa mendaftar, abaikan email ini.\n"
    )
    return subject, body


def build_password_reset_email(*, full_name: str, token: str, app_base_url: str | None) -> tuple[str, str]:
    """Build password reset email subject and plain-text body."""
    origin_hint = f"\nBuka aplikasi: {app_base_url}\n" if app_base_url else "\n"
    subject = "Reset Kata Sandi MarketStudio"
    body = (
        f"Halo {full_name},\n\n"
        "Kami menerima permintaan untuk mengatur ulang kata sandi akun MarketStudio Anda.\n"
        "Masukkan kode reset berikut (berlaku 1 jam):\n\n"
        f"{token}\n"
        f"{origin_hint}"
        "Jika Anda tidak meminta reset kata sandi, abaikan email ini.\n"
    )
    return subject, body

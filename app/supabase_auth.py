"""Supabase Auth (GoTrue) HTTP client for MarketStudio production authentication."""

from __future__ import annotations

import json
import os
import ssl
import urllib.error
import urllib.request
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

from app.domain import DomainError, validate_password_strength


@dataclass(frozen=True)
class SupabaseAuthConfig:
    """Validated Supabase Auth (GoTrue) runtime settings."""

    url: str
    anon_key: str
    timeout: float = 10.0
    ca_file: str | None = None
    app_base_url: str | None = None


def _reject_ctrl(value: str, label: str) -> str:
    if "\r" in value or "\n" in value or "\x00" in value:
        raise ValueError(f"{label} mengandung karakter kontrol tidak valid.")
    return value


def _validate_origin(raw: str, label: str, *, require_https: bool) -> str:
    clean = _reject_ctrl(raw.strip(), label)
    parsed = urlsplit(clean)
    if (
        not clean
        or not parsed.netloc
        or parsed.username
        or parsed.password
        or parsed.path not in {"", "/"}
        or parsed.query
        or parsed.fragment
    ):
        raise ValueError(f"{label} harus berupa origin URL yang valid tanpa path/query/kredensial.")
    scheme = parsed.scheme.lower()
    if require_https and scheme != "https":
        raise ValueError(f"{label} wajib menggunakan skema https:// di produksi.")
    if scheme not in {"http", "https"}:
        raise ValueError(f"{label} harus menggunakan skema http:// atau https://.")
    return f"{scheme}://{parsed.netloc}"


def resolve_supabase_auth_config(*, require_in_production: bool = False) -> SupabaseAuthConfig | None:
    """Resolve Supabase Auth GoTrue settings from env, failing closed in production when required."""
    env_mode = (os.environ.get("MARKETSTUDIO_ENV") or "").strip().lower()
    is_production = env_mode == "production"

    raw_url = (os.environ.get("SUPABASE_URL") or os.environ.get("MARKETSTUDIO_SUPABASE_URL") or "").strip()
    raw_key = (
        os.environ.get("SUPABASE_ANON_KEY")
        or os.environ.get("SUPABASE_PUBLISHABLE_KEY")
        or os.environ.get("MARKETSTUDIO_SUPABASE_ANON_KEY")
        or ""
    ).strip()

    if not raw_url and not raw_key:
        if require_in_production or is_production:
            raise RuntimeError("Configure SUPABASE_URL and SUPABASE_ANON_KEY for production Supabase Auth.")
        return None

    if not raw_url or not raw_key:
        raise RuntimeError("SUPABASE_URL dan SUPABASE_ANON_KEY wajib keduanya diset bersamaan.")

    try:
        url = _validate_origin(raw_url, "SUPABASE_URL", require_https=is_production)
        anon_key = _reject_ctrl(raw_key, "SUPABASE_ANON_KEY")

        raw_timeout = (os.environ.get("MARKETSTUDIO_SUPABASE_TIMEOUT") or "10").strip()
        timeout = float(raw_timeout)
        if not (0.5 <= timeout <= 60.0):
            raise ValueError("MARKETSTUDIO_SUPABASE_TIMEOUT harus 0.5..60 detik.")

        raw_ca = (os.environ.get("MARKETSTUDIO_SUPABASE_CA_FILE") or "").strip()
        ca_file: str | None = None
        if raw_ca:
            ca_path = Path(raw_ca).expanduser().resolve()
            if not ca_path.is_file():
                raise ValueError("MARKETSTUDIO_SUPABASE_CA_FILE tidak ditemukan.")
            ca_file = str(ca_path)

        raw_app_url = (os.environ.get("MARKETSTUDIO_APP_BASE_URL") or "").strip()
        app_base_url = (
            _validate_origin(raw_app_url, "MARKETSTUDIO_APP_BASE_URL", require_https=is_production)
            if raw_app_url
            else None
        )
    except ValueError as exc:
        raise RuntimeError(f"Konfigurasi Supabase Auth tidak valid: {exc}") from exc

    return SupabaseAuthConfig(
        url=url,
        anon_key=anon_key,
        timeout=timeout,
        ca_file=ca_file,
        app_base_url=app_base_url,
    )


def _error_details(payload: dict[str, Any]) -> tuple[str, str]:
    code = str(payload.get("error_code") or payload.get("code") or payload.get("error") or "").strip().lower()
    msg = str(
        payload.get("msg")
        or payload.get("message")
        or payload.get("error_description")
        or payload.get("error")
        or ""
    ).strip()
    return code, msg


class SupabaseAuthClient:
    """Thin Python stdlib client for Supabase GoTrue REST API (/auth/v1/*)."""

    def __init__(self, config: SupabaseAuthConfig) -> None:
        self.config = config
        self._ssl_ctx = ssl.create_default_context(cafile=config.ca_file) if config.url.startswith("https://") else None

    def _request(
        self,
        method: str,
        path: str,
        *,
        body: dict[str, Any] | None = None,
        bearer_token: str | None = None,
    ) -> tuple[int, dict[str, Any]]:
        url = f"{self.config.url}{path}"
        headers = {
            "apikey": self.config.anon_key,
            "Accept": "application/json",
        }
        data: bytes | None = None
        if body is not None:
            headers["Content-Type"] = "application/json"
            data = json.dumps(body).encode("utf-8")
        if bearer_token:
            headers["Authorization"] = f"Bearer {bearer_token}"

        req = urllib.request.Request(url, data=data, method=method, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=self.config.timeout, context=self._ssl_ctx) as resp:
                raw = resp.read().decode("utf-8") if resp.length != 0 else ""
                parsed = json.loads(raw) if raw.strip() else {}
                return resp.status, parsed if isinstance(parsed, dict) else {}
        except urllib.error.HTTPError as exc:
            raw = exc.read().decode("utf-8", errors="replace")
            exc.close()
            try:
                parsed = json.loads(raw) if raw.strip() else {}
            except json.JSONDecodeError:
                parsed = {"msg": raw}
            return exc.code, parsed if isinstance(parsed, dict) else {}
        except (urllib.error.URLError, ssl.SSLError, TimeoutError, OSError) as exc:
            raise DomainError(
                503,
                "auth_provider_unavailable",
                "Layanan autentikasi Supabase sedang tidak tersedia. Silakan coba lagi.",
            ) from exc

    def sign_up(self, *, email: str, password: str, full_name: str) -> str:
        payload: dict[str, Any] = {
            "email": email,
            "password": password,
            "data": {"full_name": full_name},
        }
        if self.config.app_base_url:
            payload["email_redirect_to"] = self.config.app_base_url

        status, data = self._request("POST", "/auth/v1/signup", body=payload)
        code, msg = _error_details(data)
        if status == 429:
            raise DomainError(429, "rate_limited", "Terlalu banyak percobaan pendaftaran. Coba lagi nanti.")
        if status >= 400:
            if code in {"user_already_exists", "email_exists"} or "already registered" in msg.lower():
                raise DomainError(409, "email_already_registered", "Alamat email sudah terdaftar.", {"email": "Email sudah digunakan."})
            raise DomainError(422, "validation_error", msg or "Pendaftaran gagal pada penyedia autentikasi.")

        user_obj = data.get("user") if isinstance(data.get("user"), dict) else data
        identities = user_obj.get("identities") if isinstance(user_obj, dict) else None
        if isinstance(identities, list) and len(identities) == 0:
            raise DomainError(409, "email_already_registered", "Alamat email sudah terdaftar.", {"email": "Email sudah digunakan."})

        uid = str(user_obj.get("id") or "").strip() if isinstance(user_obj, dict) else ""
        if not uid:
            raise DomainError(503, "auth_provider_unavailable", "Respons pendaftaran Supabase tidak valid.")
        return uid

    def verify_email(self, *, token: str, email: str | None = None) -> tuple[str, str, str]:
        clean_token = token.strip() if isinstance(token, str) else ""
        if not clean_token:
            raise DomainError(422, "invalid_token", "Token verifikasi wajib diisi.")

        clean_email = email.strip().lower() if isinstance(email, str) and email.strip() else None
        if clean_email and len(clean_token) <= 12:
            body: dict[str, Any] = {"type": "signup", "email": clean_email, "token": clean_token}
        else:
            body = {"type": "signup", "token_hash": clean_token}

        status, data = self._request("POST", "/auth/v1/verify", body=body)
        if status >= 400 and clean_email and "token_hash" in body:
            status, data = self._request(
                "POST",
                "/auth/v1/verify",
                body={"type": "signup", "email": clean_email, "token": clean_token},
            )

        code, msg = _error_details(data)
        if status >= 400:
            if code in {"otp_expired", "token_expired"} or "expired" in msg.lower():
                raise DomainError(410, "token_expired", "Token verifikasi telah kedaluwarsa. Silakan minta token baru.")
            if code in {"otp_disabled", "flow_state_expired"}:
                raise DomainError(409, "token_consumed", "Token verifikasi sudah digunakan.")
            raise DomainError(404, "token_not_found", "Token verifikasi tidak valid atau tidak ditemukan.")

        user_obj = data.get("user") if isinstance(data.get("user"), dict) else {}
        uid = str(user_obj.get("id") or "").strip()
        user_email = str(user_obj.get("email") or clean_email or "").strip().lower()
        access_token = str(data.get("access_token") or "").strip()
        confirmed_at = user_obj.get("email_confirmed_at") or user_obj.get("confirmed_at")
        if not uid or not access_token or not confirmed_at:
            raise DomainError(401, "unauthenticated", "Verifikasi email belum menghasilkan sesi yang sah.")
        return uid, user_email, access_token

    def login(self, *, email: str, password: str) -> tuple[str, str, str]:
        status, data = self._request(
            "POST",
            "/auth/v1/token?grant_type=password",
            body={"email": email, "password": password},
        )
        code, msg = _error_details(data)
        if status == 429:
            raise DomainError(429, "rate_limited", "Terlalu banyak percobaan login. Silakan coba lagi nanti.")
        if status >= 400:
            if code == "email_not_confirmed" or "email not confirmed" in msg.lower():
                raise DomainError(
                    403,
                    "email_not_verified",
                    "Email belum diverifikasi. Periksa kotak masuk Anda untuk menyelesaikan verifikasi.",
                )
            raise DomainError(401, "invalid_credentials", "Email atau password salah.")

        user_obj = data.get("user") if isinstance(data.get("user"), dict) else {}
        uid = str(user_obj.get("id") or "").strip()
        user_email = str(user_obj.get("email") or email).strip().lower()
        access_token = str(data.get("access_token") or "").strip()
        confirmed_at = user_obj.get("email_confirmed_at") or user_obj.get("confirmed_at")
        if not confirmed_at:
            raise DomainError(
                403,
                "email_not_verified",
                "Email belum diverifikasi. Periksa kotak masuk Anda untuk menyelesaikan verifikasi.",
            )
        if not uid or not access_token:
            raise DomainError(401, "invalid_credentials", "Email atau password salah.")
        return uid, user_email, access_token

    def get_user(self, access_token: str | None) -> tuple[str, str]:
        if not access_token or not access_token.strip():
            raise DomainError(401, "unauthenticated", "Session token wajib disertakan.")
        status, data = self._request("GET", "/auth/v1/user", bearer_token=access_token.strip())
        code, msg = _error_details(data)
        if status >= 400:
            if "expired" in code or "expired" in msg.lower():
                raise DomainError(401, "session_expired", "Session telah kedaluwarsa. Silakan masuk kembali.")
            raise DomainError(401, "unauthenticated", "Session tidak valid atau telah dicabut.")

        uid = str(data.get("id") or "").strip()
        user_email = str(data.get("email") or "").strip().lower()
        confirmed_at = data.get("email_confirmed_at") or data.get("confirmed_at")
        if not uid or not confirmed_at:
            raise DomainError(401, "unauthenticated", "Session tidak valid atau akun belum terverifikasi.")
        return uid, user_email

    def logout(self, access_token: str) -> None:
        if not access_token or not access_token.strip():
            return
        try:
            self._request("POST", "/auth/v1/logout", bearer_token=access_token.strip())
        except DomainError:
            pass

    def request_password_reset(self, *, email: str) -> None:
        body: dict[str, Any] = {"email": email}
        if self.config.app_base_url:
            body["redirect_to"] = self.config.app_base_url
        status, _ = self._request("POST", "/auth/v1/recover", body=body)
        if status == 429:
            raise DomainError(429, "rate_limited", "Terlalu banyak permintaan reset password. Coba lagi nanti.")
        if status >= 500:
            raise DomainError(
                503,
                "auth_provider_unavailable",
                "Layanan reset password Supabase sedang tidak tersedia. Silakan coba lagi.",
            )

    def reset_password(self, *, token: str, new_password: str, email: str | None = None) -> None:
        clean_token = token.strip() if isinstance(token, str) else ""
        if not clean_token:
            raise DomainError(422, "validation_error", "Token reset password wajib diisi.")
        clean_password = validate_password_strength(new_password)

        if clean_token.count(".") == 2:
            recovery_token = clean_token
        else:
            clean_email = email.strip().lower() if isinstance(email, str) and email.strip() else None
            if clean_email and len(clean_token) <= 12:
                verify_body: dict[str, Any] = {"type": "recovery", "email": clean_email, "token": clean_token}
            else:
                verify_body = {"type": "recovery", "token_hash": clean_token}
            v_status, v_data = self._request("POST", "/auth/v1/verify", body=verify_body)
            if v_status >= 400 and clean_email and "token_hash" in verify_body:
                v_status, v_data = self._request(
                    "POST",
                    "/auth/v1/verify",
                    body={"type": "recovery", "email": clean_email, "token": clean_token},
                )
            v_code, v_msg = _error_details(v_data)
            if v_status >= 400:
                if v_code in {"otp_expired", "token_expired"} or "expired" in v_msg.lower():
                    raise DomainError(410, "token_expired", "Token reset password telah kedaluwarsa.")
                raise DomainError(404, "token_not_found", "Token reset password tidak valid atau tidak ditemukan.")
            recovery_token = str(v_data.get("access_token") or "").strip()
            if not recovery_token:
                raise DomainError(404, "token_not_found", "Token reset password tidak valid.")

        u_status, u_data = self._request("PUT", "/auth/v1/user", body={"password": clean_password}, bearer_token=recovery_token)
        if u_status >= 400:
            _, u_msg = _error_details(u_data)
            if u_status == 401:
                raise DomainError(410, "token_expired", "Sesi reset password telah kedaluwarsa.")
            raise DomainError(422, "validation_error", u_msg or "Gagal memperbarui kata sandi.")
        self.logout(recovery_token)

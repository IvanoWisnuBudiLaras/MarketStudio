"""Tests for MarketStudio production auth, SMTP delivery, trusted HTTPS proxy, and tenant isolation."""

from __future__ import annotations

import os
import re
import socket
import ssl
import tempfile
import threading
import unittest
from email import message_from_bytes
from pathlib import Path
from unittest.mock import MagicMock, patch

from app.domain import DomainError
from app.mailer import SmtpConfig, resolve_smtp_config, send_auth_email
from app.service import BaselineService, SYNTHETIC_PRINCIPALS


class _LoopbackSmtpServer:
    """Minimal pure-stdlib loopback SMTP server for isolated auth email tests."""

    def __init__(self) -> None:
        self._sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        self._sock.bind(("127.0.0.1", 0))
        self._sock.listen(16)
        self._sock.settimeout(0.2)
        self.port = self._sock.getsockname()[1]
        self.messages: list[dict[str, str]] = []
        self.fail_next = False
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._serve, daemon=True)
        self._thread.start()

    def _serve(self) -> None:
        while not self._stop.is_set():
            try:
                conn, _ = self._sock.accept()
            except TimeoutError:
                continue
            except OSError:
                break
            threading.Thread(target=self._handle_client, args=(conn,), daemon=True).start()

    def _handle_client(self, conn: socket.socket) -> None:
        with conn:
            conn.settimeout(3.0)
            conn.sendall(b"220 localhost ESMTP MarketStudio-Test\r\n")
            buf = b""
            rcpt_to = ""
            while True:
                while b"\r\n" not in buf:
                    chunk = conn.recv(4096)
                    if not chunk:
                        return
                    buf += chunk
                line_bytes, buf = buf.split(b"\r\n", 1)
                line = line_bytes.decode("utf-8", errors="replace")
                upper = line.upper()
                if upper.startswith("EHLO") or upper.startswith("HELO"):
                    conn.sendall(b"250-localhost\r\n250 AUTH PLAIN\r\n")
                elif upper.startswith("AUTH "):
                    conn.sendall(b"235 2.7.0 Authentication successful\r\n")
                elif upper.startswith("MAIL FROM:"):
                    if self.fail_next:
                        self.fail_next = False
                        conn.sendall(b"451 4.3.0 Temporary SMTP failure\r\n")
                    else:
                        conn.sendall(b"250 2.1.0 Ok\r\n")
                elif upper.startswith("RCPT TO:"):
                    rcpt_to = line.split(":", 1)[1].strip().strip("<>")
                    conn.sendall(b"250 2.1.5 Ok\r\n")
                elif upper == "DATA":
                    conn.sendall(b"354 End data with <CR><LF>.<CR><LF>\r\n")
                    while b"\r\n.\r\n" not in buf:
                        chunk = conn.recv(4096)
                        if not chunk:
                            return
                        buf += chunk
                    raw_msg, buf = buf.split(b"\r\n.\r\n", 1)
                    parsed = message_from_bytes(raw_msg)
                    body = parsed.get_content() if hasattr(parsed, "get_content") else parsed.get_payload(decode=True).decode("utf-8", errors="replace")
                    if isinstance(body, bytes):
                        body = body.decode("utf-8", errors="replace")
                    self.messages.append({
                        "to": rcpt_to or str(parsed["To"] or ""),
                        "subject": str(parsed["Subject"] or ""),
                        "body": str(body),
                    })
                    conn.sendall(b"250 2.0.0 Queued\r\n")
                elif upper == "QUIT":
                    conn.sendall(b"221 2.0.0 Bye\r\n")
                    return
                else:
                    conn.sendall(b"250 Ok\r\n")

    def close(self) -> None:
        self._stop.set()
        self._sock.close()
        self._thread.join(timeout=2.0)


def _extract_token(body: str) -> str:
    for line in body.splitlines():
        stripped = line.strip()
        if re.fullmatch(r"[A-Za-z0-9_-]{32,}", stripped):
            return stripped
    raise AssertionError(f"Token not found in email body: {body!r}")


class ProductionAuthServiceTests(unittest.TestCase):
    def setUp(self) -> None:
        self.enterContext(patch.dict(os.environ, {"MARKETSTUDIO_TAX_IDENTITY_KEY": "MDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDA="}))
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.db_path = str(Path(self.tmp.name) / "prod_auth.sqlite3")
        self.smtp = _LoopbackSmtpServer()
        self.addCleanup(self.smtp.close)
        self.smtp_cfg = SmtpConfig(
            host="127.0.0.1",
            port=self.smtp.port,
            sender="no-reply@marketstudio.test",
            security="none",
            username="mailer-user",
            password="mailer-test-password",
            app_base_url="https://app.marketstudio.test",
        )

    def test_login_block_persists_across_service_instances_and_recovers(self):
        from datetime import datetime, timedelta, timezone

        from app.db import init_db

        service = BaselineService(self.db_path)
        init_db(service.db_config)
        email = "rate@example.test"
        service.provision_admin_user(full_name="Rate Test", email=email, password="Correct123")
        for _ in range(4):
            with self.assertRaises(DomainError) as failure:
                service.login_user({"email": email, "password": "Wrong123"})
            self.assertEqual(failure.exception.code, "invalid_credentials")
        with self.assertRaises(DomainError) as blocked:
            service.login_user({"email": email, "password": "Wrong123"})
        self.assertEqual(blocked.exception.code, "rate_limited")
        service.close()

        restarted = BaselineService(self.db_path)
        self.addCleanup(restarted.close)
        with restarted._tx(immediate=True) as conn:
            row = conn.execute("SELECT * FROM auth_rate_limits WHERE key = ?", (f"login:{email}",)).fetchone()
            self.assertEqual(row["attempt_count"], 5)
            self.assertEqual(datetime.fromisoformat(row["blocked_until"]) - datetime.fromisoformat(row["last_attempt_at"]), timedelta(seconds=900))
        with self.assertRaises(DomainError) as still_blocked:
            restarted.login_user({"email": email, "password": "Correct123"})
        self.assertEqual(still_blocked.exception.code, "rate_limited")
        with restarted._tx(immediate=True) as conn:
            conn.execute("UPDATE auth_rate_limits SET blocked_until = ?", ((datetime.now(timezone.utc) - timedelta(seconds=1)).isoformat(),))
        self.assertTrue(restarted.login_user({"email": email, "password": "Correct123"})["token"])

    def test_password_reset_email_rate_limit(self):
        from app.db import init_db

        service = BaselineService(self.db_path, registration_mode="open", smtp_config=self.smtp_cfg)
        self.addCleanup(service.close)
        init_db(service.db_config)
        email = "mail-rate@example.test"
        service.provision_admin_user(full_name="Rate Test", email=email, password="Correct123")
        absent = service.request_password_reset({"email": "unknown@example.test"})
        for _ in range(3):
            self.assertEqual(service.request_password_reset({"email": email}), absent)
        with self.assertRaises(DomainError) as blocked:
            service.request_password_reset({"email": email})
        self.assertEqual(blocked.exception.code, "rate_limited")
        self.assertEqual(len(self.smtp.messages), 3)

    def test_trial_registration_without_npwp_and_email_verification(self):
        from app.db import init_db

        with patch.dict(os.environ, {"MARKETSTUDIO_ENV": "production"}, clear=False), patch(
            "app.service.resolve_smtp_config", return_value=None
        ):
            svc = BaselineService(self.db_path, session_principals={}, registration_mode="trial")
            self.addCleanup(svc.close)
            init_db(svc.db_config)
            svc._registration_mode = "open"
            svc._smtp_config = self.smtp_cfg
            old = {"full_name": "Old User", "email": "old@example.id", "password": "TrialPass123"}
            with patch("app.service.send_auth_email"):
                svc.register_user(old)
            svc._registration_mode = "trial"
            svc._smtp_config = None
            with self.assertRaises(DomainError) as old_login:
                svc.login_user(old)
            self.assertEqual(old_login.exception.code, "email_not_verified")

            payload = {"full_name": "Trial User", "email": "trial@example.id", "password": "TrialPass123"}
            reg = svc.register_user(payload)
            with svc._tx() as conn:
                attempts = conn.execute("SELECT attempt_count FROM auth_rate_limits WHERE key LIKE ?", ("trial_registration:%",)).fetchone()["attempt_count"]
            with self.assertRaises(DomainError):
                svc.register_user(payload)
            with svc._tx() as conn:
                self.assertEqual(conn.execute("SELECT attempt_count FROM auth_rate_limits WHERE key LIKE ?", ("trial_registration:%",)).fetchone()["attempt_count"], attempts)
            self.assertFalse(reg["is_email_verified"])
            self.assertTrue(reg["login_allowed_without_verification"])
            with svc._tx() as conn:
                self.assertIsNone(conn.execute("SELECT tax_identity_id FROM tax_identities WHERE user_id = ?", (reg["user_id"],)).fetchone())
            login = svc.login_user(payload)
            self.assertEqual(svc.resolve_session(login["token"]), reg["user_id"])
            ws = svc.complete_business_onboarding(reg["user_id"], {"business_name": "Usaha Trial"})
            other = svc.register_user({"full_name": "Other User", "email": "other@example.id", "password": "OtherPass123"})
            with self.assertRaises(DomainError):
                svc.list_offerings(ws["workspace_id"], other["user_id"])
            with self.assertRaises(RuntimeError):
                svc.register_user({"full_name": "Fail User", "email": "fail@example.id", "password": "TrialPass123"}, post_insert_hook=lambda *_: (_ for _ in ()).throw(RuntimeError("rollback")))
            with svc._tx() as conn:
                self.assertIsNone(conn.execute("SELECT user_id FROM users WHERE email = ?", ("fail@example.id",)).fetchone())
            with self.assertRaises(DomainError):
                svc.request_password_reset({"email": payload["email"]})
            with svc._tx(immediate=True) as conn:
                conn.execute("UPDATE auth_rate_limits SET attempt_count = 5 WHERE key LIKE ?", ("trial_registration:%",))
            with patch("app.service._hash_password") as hash_password:
                with self.assertRaises(DomainError) as limited:
                    svc.register_user({"full_name": "Limit User", "email": "limit@example.id", "password": "TrialPass123"})
                self.assertEqual(limited.exception.code, "rate_limited")
                hash_password.assert_not_called()
            svc._registration_mode = "open"
            with self.assertRaises(DomainError):
                svc.resolve_session(login["token"])
            with self.assertRaises(DomainError):
                svc.login_user(payload)

    def test_mailer_requires_tls_in_production_and_uses_starttls_or_ssl(self):
        with patch.dict(
            os.environ,
            {
                "MARKETSTUDIO_ENV": "production",
                "MARKETSTUDIO_SMTP_HOST": "smtp.example.com",
                "MARKETSTUDIO_SMTP_FROM": "no-reply@example.com",
                "MARKETSTUDIO_SMTP_SECURITY": "none",
            },
            clear=False,
        ):
            with self.assertRaises(RuntimeError):
                resolve_smtp_config(require_in_production=True)

        with patch.dict(os.environ, {"MARKETSTUDIO_ENV": "production"}, clear=False):
            os.environ.pop("MARKETSTUDIO_SMTP_HOST", None)
            with self.assertRaises(RuntimeError):
                resolve_smtp_config(require_in_production=True)

        with patch.dict(
            os.environ,
            {
                "MARKETSTUDIO_ENV": "production",
                "MARKETSTUDIO_SMTP_HOST": "smtp.example.com",
                "MARKETSTUDIO_SMTP_PORT": "587",
                "MARKETSTUDIO_SMTP_FROM": "no-reply@example.com",
                "MARKETSTUDIO_SMTP_USER": "user",
                "MARKETSTUDIO_SMTP_PASSWORD": "secret",
                "MARKETSTUDIO_APP_BASE_URL": "https://app.example.com",
            },
            clear=False,
        ):
            cfg = resolve_smtp_config(require_in_production=True)
            assert cfg is not None
            self.assertEqual(cfg.security, "starttls")
            with patch("smtplib.SMTP") as mock_smtp:
                srv = MagicMock()
                mock_smtp.return_value.__enter__.return_value = srv
                send_auth_email(cfg, to_email="owner@example.com", subject="Test", text_body="Token")
                srv.starttls.assert_called_once()
                ctx = srv.starttls.call_args.kwargs["context"]
                self.assertIsInstance(ctx, ssl.SSLContext)
                self.assertEqual(ctx.verify_mode, ssl.CERT_REQUIRED)
                srv.login.assert_called_once_with("user", "secret")
                srv.send_message.assert_called_once()

    def test_production_service_disables_dev_auth_and_auto_verification_with_smtp_rollback(self):
        from app.db import init_db

        with patch.dict(
            os.environ,
            {
                "MARKETSTUDIO_ENV": "production",
                "MARKETSTUDIO_EXPOSE_TEST_RESET_TOKEN": "1",
            },
            clear=False,
        ):
            svc = BaselineService(self.db_path, session_principals={}, smtp_config=self.smtp_cfg)
            self.addCleanup(svc.close)
            init_db(svc.db_config)

            # Dev identities cannot create sessions in production
            actor, secret = next(iter(SYNTHETIC_PRINCIPALS.items()))
            with self.assertRaises(DomainError) as dev_err:
                svc.create_session(actor, secret)
            self.assertEqual(dev_err.exception.code, "dev_auth_disabled")

            payload = {
                "full_name": "Siti Rahma",
                "npwp": "01.234.567.4-901.000",
                "email": "siti@tokorahma.id",
                "password": "PasswordKuat123!",
            }

            # If SMTP fails during registration, DB transaction rolls back cleanly so retry succeeds
            self.smtp.fail_next = True
            with self.assertRaises(DomainError) as smtp_err:
                svc.register_user(payload)
            self.assertEqual(smtp_err.exception.code, "email_delivery_unavailable")
            self.assertEqual(len(self.smtp.messages), 0)

            reg = svc.register_user(payload)
            self.assertNotIn("verification_token", reg)
            self.assertTrue(reg["verification_sent"])
            self.assertEqual(len(self.smtp.messages), 1)
            self.assertEqual(self.smtp.messages[0]["to"], "siti@tokorahma.id")
            v_token = _extract_token(self.smtp.messages[0]["body"])

            # Unverified user cannot login or complete onboarding
            with self.assertRaises(DomainError) as login_unverified:
                svc.login_user({"email": "siti@tokorahma.id", "password": "PasswordKuat123!"})
            self.assertEqual(login_unverified.exception.code, "email_not_verified")

            with self.assertRaises(DomainError) as onboard_unverified:
                svc.complete_business_onboarding(reg["user_id"], {"business_name": "Toko Rahma"})
            self.assertEqual(onboard_unverified.exception.code, "email_not_verified")

            # Verify via SMTP token -> unlocks login & onboarding
            verified = svc.verify_email(v_token)
            self.assertTrue(verified["verified"])

            reset_req = svc.request_password_reset({"email": "siti@tokorahma.id"})
            self.assertNotIn("reset_token", reset_req)
            self.assertEqual(len(self.smtp.messages), 2)
            r_token = _extract_token(self.smtp.messages[1]["body"])
            svc.reset_password({"token": r_token, "new_password": "PasswordBaru456!"})

            # Session created before reset is revoked; new password works
            with self.assertRaises(DomainError):
                svc.resolve_session(verified["session_token"])
            logged_in = svc.login_user({"email": "siti@tokorahma.id", "password": "PasswordBaru456!"})
            self.assertEqual(logged_in["user_id"], reg["user_id"])


try:
    from fastapi.testclient import TestClient
    import app.v3 as v3_mod
except ModuleNotFoundError:
    TestClient = None  # type: ignore[assignment]
    v3_mod = None  # type: ignore[assignment]


@unittest.skipUnless(TestClient is not None and v3_mod is not None, "Install the v3 extra to run FastAPI production auth tests.")
class ProductionFastApiAuthTests(unittest.TestCase):
    def setUp(self) -> None:
        self.enterContext(patch.dict(os.environ, {"MARKETSTUDIO_TAX_IDENTITY_KEY": "MDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDA="}))
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.db_path = Path(self.tmp.name) / "prod_v3.sqlite3"
        self.smtp = _LoopbackSmtpServer()
        self.addCleanup(self.smtp.close)
        self.smtp_cfg = SmtpConfig(
            host="127.0.0.1",
            port=self.smtp.port,
            sender="no-reply@marketstudio.test",
            security="none",
            username="mailer-user",
            password="mailer-test-password",
            app_base_url="https://app.marketstudio.test",
        )
        self.allowed_origins = frozenset({"https://app.marketstudio.test"})
        self.proxy_secret = "proxy-secret-candidate-token-24chars"

    def test_production_startup_rejects_missing_tax_key(self):
        fake_settings = ("sqlite", self.db_path, {}, None, self.allowed_origins, self.proxy_secret)
        env = {"MARKETSTUDIO_ENV": "production", "MARKETSTUDIO_PUBLIC_MODE": "1",
               "MARKETSTUDIO_REGISTRATION_MODE": "closed", "MARKETSTUDIO_TAX_IDENTITY_KEY": ""}
        with patch.dict(os.environ, env), patch.object(v3_mod, "production_settings", return_value=fake_settings):
            with self.assertRaises(DomainError) as error:
                with TestClient(v3_mod.app):
                    pass
        self.assertEqual(error.exception.code, "tax_identity_key_unavailable")

    def test_production_startup_requires_migrated_data_and_matching_tax_key(self):
        import base64
        import hashlib
        from cryptography.fernet import Fernet
        from app.db import init_db
        from app.tax_identity import migrate

        service = BaselineService(str(self.db_path))
        self.addCleanup(service.close)
        init_db(service.db_config)
        digits = b"012345674901000"
        service.provision_admin_user(full_name="Tax", email="tax-startup@example.test", password="Password123!", npwp=digits.decode())
        with service._tx(immediate=True) as conn:
            conn.execute("UPDATE tax_identities SET npwp_encrypted = ?, npwp_digest = ?",
                         (base64.b64encode(digits).decode(), hashlib.sha256(digits).hexdigest()))
        fake_settings = ("sqlite", self.db_path, {}, None, self.allowed_origins, self.proxy_secret)
        env = {"MARKETSTUDIO_ENV": "production", "MARKETSTUDIO_PUBLIC_MODE": "1", "MARKETSTUDIO_REGISTRATION_MODE": "closed"}
        with patch.dict(os.environ, env), patch.object(v3_mod, "production_settings", return_value=fake_settings):
            with self.assertRaises(DomainError) as legacy:
                with TestClient(v3_mod.app):
                    pass
            self.assertEqual(legacy.exception.code, "tax_identity_migration_required")
            with service._tx(immediate=True) as conn:
                self.assertEqual(migrate(conn), 1)
            with patch.dict(os.environ, {"MARKETSTUDIO_TAX_IDENTITY_KEY": Fernet.generate_key().decode()}):
                with self.assertRaises(DomainError) as wrong:
                    with TestClient(v3_mod.app):
                        pass
                self.assertEqual(wrong.exception.code, "tax_identity_integrity_error")
            with TestClient(v3_mod.app) as client:
                self.assertEqual(client.get("/health").status_code, 200)

    def test_production_settings_fail_closed_matrix(self):
        base = {
            "MARKETSTUDIO_ENV": "production",
            "MARKETSTUDIO_PUBLIC_MODE": "1",
            "MARKETSTUDIO_DB_BACKEND": "postgres",
            "DATABASE_URL": "postgresql://svc:pw@db.example.com:6543/postgres?sslmode=require",
            "MARKETSTUDIO_ALLOWED_ORIGINS": "https://app.marketstudio.test",
            "MARKETSTUDIO_SMTP_HOST": "smtp.example.com",
            "MARKETSTUDIO_SMTP_FROM": "no-reply@example.com",
            "MARKETSTUDIO_SMTP_SECURITY": "starttls",
            "MARKETSTUDIO_PROXY_SECRET": self.proxy_secret,
        }
        with patch.dict(os.environ, base, clear=True):
            backend, _, identities, smtp_cfg, origins, secret = v3_mod.runtime_settings()
            self.assertEqual(backend, "postgres")
            self.assertEqual(identities, {})
            self.assertIsNotNone(smtp_cfg)
            self.assertEqual(origins, frozenset({"https://app.marketstudio.test"}))
            self.assertEqual(secret, self.proxy_secret)

        for local_dsn in (
            "postgresql://ms_runtime:pw@127.0.0.1:5432/marketstudio?sslmode=disable",
            "postgresql://ms_runtime:pw@localhost:5432/marketstudio?sslmode=disable",
            "postgresql://ms_runtime:pw@postgres:5432/marketstudio?sslmode=disable",
            "postgresql://ms_runtime:pw@10.0.1.5:5432/marketstudio?sslmode=disable",
        ):
            with patch.dict(os.environ, {**base, "DATABASE_URL": local_dsn}, clear=True):
                backend, _, _, _, _, _ = v3_mod.runtime_settings()
                self.assertEqual(backend, "postgres")

        bad_cases = [
            {"MARKETSTUDIO_DB_BACKEND": "sqlite"},
            {"DATABASE_URL": "sqlite:///tmp/x.db"},
            {"DATABASE_URL": "postgresql://svc:pw@db.example.com:6543/postgres?sslmode=disable"},
            {"MARKETSTUDIO_PG_SSLMODE": "disable"},
            {"MARKETSTUDIO_REGISTRATION_MODE": "open", "MARKETSTUDIO_SMTP_HOST": ""},
            {"MARKETSTUDIO_REGISTRATION_MODE": "invalid-mode"},
            {"MARKETSTUDIO_ALLOWED_ORIGINS": "http://app.marketstudio.test"},
            {"MARKETSTUDIO_ALLOWED_ORIGINS": ""},
            {"MARKETSTUDIO_SMTP_HOST": ""},
            {"MARKETSTUDIO_SMTP_SECURITY": "none"},
            {"MARKETSTUDIO_PROXY_SECRET": "too-short"},
            {"MARKETSTUDIO_V3_IDENTITIES": "/tmp/identities.json"},
            {"MARKETSTUDIO_EXPOSE_TEST_RESET_TOKEN": "1"},
            {"MARKETSTUDIO_ENABLE_AI_STUBS": "1"},
        ]
        # Closed registration mode permits production startup without SMTP
        closed_env = {
            "MARKETSTUDIO_ENV": "production",
            "MARKETSTUDIO_PUBLIC_MODE": "1",
            "MARKETSTUDIO_REGISTRATION_MODE": "closed",
            "MARKETSTUDIO_DB_BACKEND": "postgres",
            "DATABASE_URL": "postgresql://ms_runtime:pw@127.0.0.1:5432/marketstudio?sslmode=disable",
            "MARKETSTUDIO_ALLOWED_ORIGINS": "https://app.marketstudio.test",
            "MARKETSTUDIO_PROXY_SECRET": self.proxy_secret,
        }
        with patch.dict(os.environ, closed_env, clear=True):
            backend, _, identities, smtp_cfg, origins, _ = v3_mod.runtime_settings()
            self.assertEqual(backend, "postgres")
            self.assertEqual(identities, {})
            self.assertIsNone(smtp_cfg)
            self.assertEqual(origins, frozenset({"https://app.marketstudio.test"}))

        for override in bad_cases:
            env = {**base, **override}
            with patch.dict(os.environ, env, clear=True):
                with self.assertRaises(RuntimeError, msg=f"Expected fail-closed for {override}"):
                    v3_mod.runtime_settings()

    def test_trial_registration_requires_authenticated_proxy_and_valid_client_ip(self):
        assert TestClient is not None and v3_mod is not None
        env = {"MARKETSTUDIO_ENV": "production", "MARKETSTUDIO_PUBLIC_MODE": "1", "MARKETSTUDIO_REGISTRATION_MODE": "trial"}
        fake_settings = ("sqlite", self.db_path, {}, None, self.allowed_origins, self.proxy_secret)
        payload = {"full_name": "Trial Proxy", "email": "proxy-trial@example.id", "password": "TrialPass123"}
        headers = {"X-MarketStudio-Proxy-Secret": self.proxy_secret, "X-MarketStudio-Client": "browser", "X-Forwarded-Proto": "https", "Origin": "https://app.marketstudio.test"}
        with patch.dict(os.environ, env, clear=False), patch.object(v3_mod, "production_settings", return_value=fake_settings), patch("app.service.resolve_smtp_config", return_value=None):
            with TestClient(v3_mod.app, base_url="https://app.marketstudio.test", raise_server_exceptions=False) as client:
                forged = client.post("/v1/auth/register", headers={"X-MarketStudio-Client-IP": "192.0.2.1"}, json=payload)
                self.assertEqual(forged.status_code, 403)
                self.assertEqual(forged.json()["code"], "proxy_auth_required")
                missing = client.post("/v1/auth/register", headers=headers, json=payload)
                self.assertEqual(missing.status_code, 403)
                self.assertEqual(missing.json()["code"], "client_ip_required")
                headers["X-MarketStudio-Client-IP"] = "192.0.2.1"
                reg = client.post("/v1/auth/register", headers=headers, json=payload)
                self.assertEqual(reg.status_code, 201, reg.text)
                login = client.post("/v1/auth/login", headers=headers, json=payload)
                self.assertEqual(login.status_code, 200, login.text)
                self.assertIn("ms_session", login.cookies)
                self.assertEqual(client.get("/v1/auth/session", headers=headers).status_code, 200)

    def test_production_auth_cookie_csrf_public_ai_off_and_tenant_isolation(self):
        assert TestClient is not None and v3_mod is not None
        prod_env = {
            "MARKETSTUDIO_ENV": "production",
            "MARKETSTUDIO_PUBLIC_MODE": "1",
        }
        fake_settings = ("sqlite", self.db_path, {}, self.smtp_cfg, self.allowed_origins, self.proxy_secret)
        proxy_hdrs = {
            "X-MarketStudio-Client": "browser",
            "X-MarketStudio-Proxy-Secret": self.proxy_secret,
            "X-Forwarded-Proto": "https",
            "X-Forwarded-Host": "app.marketstudio.test",
            "Origin": "https://app.marketstudio.test",
        }

        with patch.dict(os.environ, prod_env, clear=False), patch.object(v3_mod, "production_settings", return_value=fake_settings):
            with (
                TestClient(v3_mod.app, base_url="https://app.marketstudio.test", raise_server_exceptions=False) as client_a,
                TestClient(v3_mod.app, base_url="https://app.marketstudio.test", raise_server_exceptions=False) as client_b,
            ):
                # 1. Proxy secret enforced on /v1/*, /health remains reachable
                self.assertEqual(client_a.get("/health").status_code, 200)
                no_proxy = client_a.get("/v1/auth/session")
                self.assertEqual(no_proxy.status_code, 403)
                self.assertEqual(no_proxy.json()["code"], "proxy_auth_required")

                # 2. Dev sessions disabled in production
                dev_sess = client_a.post("/v1/sessions", headers=proxy_hdrs, json={"actor_id": "superadmin", "passcode": "password"})
                self.assertEqual(dev_sess.status_code, 403)
                self.assertEqual(dev_sess.json()["code"], "dev_auth_disabled")

                # 3. Register User A -> no token leaked in response; verify via SMTP email
                reg_a = client_a.post(
                    "/v1/auth/register",
                    headers=proxy_hdrs,
                    json={
                        "full_name": "Andi Pemilik",
                        "business_name": "Warung Andi",
                        "npwp": "01.234.567.4-901.000",
                        "email": "andi@warungandi.id",
                        "password": "SandiAndi123!",
                    },
                )
                self.assertEqual(reg_a.status_code, 201, reg_a.text)
                self.assertNotIn("verification_token", reg_a.json()["item"])

                # Cannot login before email verification
                pre_login = client_a.post(
                    "/v1/auth/login",
                    headers=proxy_hdrs,
                    json={"email": "andi@warungandi.id", "password": "SandiAndi123!"},
                )
                self.assertEqual(pre_login.status_code, 403)
                self.assertEqual(pre_login.json()["code"], "email_not_verified")

                tok_a = _extract_token(self.smtp.messages[-1]["body"])
                ver_a = client_a.post("/v1/auth/verify-email", headers=proxy_hdrs, json={"token": tok_a})
                self.assertEqual(ver_a.status_code, 200, ver_a.text)
                self.assertNotIn("session_token", ver_a.json()["item"])
                set_cookie_hdr = ver_a.headers.get("set-cookie", "")
                self.assertIn("ms_session=", set_cookie_hdr)
                self.assertIn("HttpOnly", set_cookie_hdr)
                self.assertIn("Secure", set_cookie_hdr)
                self.assertIn("SameSite=lax", set_cookie_hdr)

                # 4. Spoofed X-Forwarded-Host + evil Origin is rejected despite matching spoofed host
                spoof_csrf = client_a.post(
                    "/v1/auth/onboarding",
                    headers={
                        "X-MarketStudio-Client": "browser",
                        "X-MarketStudio-Proxy-Secret": self.proxy_secret,
                        "X-Forwarded-Proto": "https",
                        "X-Forwarded-Host": "evil.example",
                        "Origin": "https://evil.example",
                    },
                    json={"business_name": "Warung Andi", "business_type": "goods"},
                )
                self.assertEqual(spoof_csrf.status_code, 403)
                self.assertEqual(spoof_csrf.json()["code"], "csrf_origin_mismatch")

                # 5. Valid origin onboarding + ledger flow
                onb_a = client_a.post(
                    "/v1/auth/onboarding",
                    headers=proxy_hdrs,
                    json={"business_name": "Warung Andi", "business_type": "goods", "sector": "Kuliner"},
                )
                self.assertEqual(onb_a.status_code, 201, onb_a.text)
                ws_a = onb_a.json()["item"]["workspace_id"]

                off = client_a.post(
                    f"/v1/workspaces/{ws_a}/offerings",
                    headers=proxy_hdrs,
                    json={"name": "Kopi Tubruk", "offering_type": "goods", "unit": "gelas", "unit_price_idr": 10000},
                )
                self.assertEqual(off.status_code, 201, off.text)

                # 6. Public AI stays strictly off (403 ai_public_disabled)
                for method, path, body in (
                    ("GET", "/v1/models/chat", None),
                    ("GET", "/v1/models/image", None),
                    ("GET", f"/v1/workspaces/{ws_a}/ai-review/config", None),
                    ("POST", f"/v1/workspaces/{ws_a}/reports/daily/ai-review", {}),
                    ("POST", f"/v1/workspaces/{ws_a}/chat/completions", {"messages": [{"role": "user", "content": "hi"}]}),
                    ("POST", f"/v1/workspaces/{ws_a}/images/generations", {"prompt": "kopi"}),
                ):
                    res = client_a.request(method, path, headers=proxy_hdrs, json=body)
                    self.assertEqual(res.status_code, 403, f"{method} {path}: {res.text}")
                    self.assertEqual(res.json()["code"], "ai_public_disabled")

                # 7. Per-tenant isolation: User B registers, verifies via SMTP, onboards ws_B, cannot touch ws_A
                reg_b = client_b.post(
                    "/v1/auth/register",
                    headers=proxy_hdrs,
                    json={
                        "full_name": "Budi Tetangga",
                        "npwp": "3171010101010002",
                        "email": "budi@warungbudi.id",
                        "password": "SandiBudi123!",
                    },
                )
                self.assertEqual(reg_b.status_code, 201, reg_b.text)
                tok_b = _extract_token(self.smtp.messages[-1]["body"])
                self.assertEqual(client_b.post("/v1/auth/verify-email", headers=proxy_hdrs, json={"token": tok_b}).status_code, 200)
                onb_b = client_b.post(
                    "/v1/auth/onboarding",
                    headers=proxy_hdrs,
                    json={"business_name": "Warung Budi", "business_type": "service", "sector": "Jasa"},
                )
                self.assertEqual(onb_b.status_code, 201, onb_b.text)
                usr_b = reg_b.json()["item"]["user_id"]

                # Non-member cross-tenant access returns 404 anti-enumeration
                self.assertEqual(client_b.get(f"/v1/workspaces/{ws_a}/offerings", headers=proxy_hdrs).status_code, 404)
                self.assertEqual(client_b.get(f"/v1/workspaces/{ws_a}/reports/daily", headers=proxy_hdrs).status_code, 404)
                self.assertEqual(client_b.get(f"/v1/workspaces/{ws_a}/workbook", headers=proxy_hdrs).status_code, 404)
                self.assertEqual(
                    client_b.post(
                        f"/v1/workspaces/{ws_a}/offerings",
                        headers=proxy_hdrs,
                        json={"name": "Illegal", "offering_type": "goods", "unit": "pcs", "unit_price_idr": 1000},
                    ).status_code,
                    404,
                )

                # Viewer membership allows read, rejects write (403)
                v3_mod.app.state.service.add_membership(ws_a, usr_b, role="viewer")
                self.assertEqual(client_b.get(f"/v1/workspaces/{ws_a}/offerings", headers=proxy_hdrs).status_code, 200)
                self.assertEqual(
                    client_b.post(
                        f"/v1/workspaces/{ws_a}/offerings",
                        headers=proxy_hdrs,
                        json={"name": "Blocked", "offering_type": "goods", "unit": "pcs", "unit_price_idr": 1000},
                    ).status_code,
                    403,
                )
                self.assertEqual(
                    client_b.put(f"/v1/workspaces/{ws_a}/profile", headers=proxy_hdrs, json={"sector": "Hack"}).status_code,
                    403,
                )

                # 8. Expired session (> 7 days) is rejected cleanly in production
                with v3_mod.app.state.service._tx(immediate=True) as conn:
                    conn.execute(
                        "UPDATE sessions SET created_at = '2020-01-01T00:00:00+00:00' WHERE actor_id = ?",
                        (usr_b,),
                    )
                expired_res = client_b.get("/v1/auth/session", headers=proxy_hdrs)
                self.assertEqual(expired_res.status_code, 401)
                self.assertEqual(expired_res.json()["code"], "session_expired")

    def test_closed_registration_mode_admin_cli_no_smtp_no_public_ai_and_tenant_acl(self):
        import io
        import subprocess
        import sys
        assert TestClient is not None and v3_mod is not None

        secret_pw_a = "SandiAdminA123!"
        secret_pw_b = "SandiAdminB123!"

        # 1. --password CLI flag is rejected (never accepted in argv)
        bad_cli = subprocess.run(
            [
                sys.executable,
                "-m",
                "app.admin_cli",
                "--db-path",
                self.db_path,
                "provision-admin",
                "--email",
                "bad@admin.id",
                "--full-name",
                "Bad Arg",
                "--npwp",
                "01.234.567.4-901.000",
                "--password",
                "ShouldFail123",
            ],
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertNotEqual(bad_cli.returncode, 0)

        # 2. Provision admin A & B via --password-stdin without leaking password/hash to stdout/stderr
        prov_a = subprocess.run(
            [
                sys.executable,
                "-m",
                "app.admin_cli",
                "--db-path",
                self.db_path,
                "provision-admin",
                "--email",
                "admin-a@marketstudio.id",
                "--full-name",
                "Admin Pertama",
                "--npwp",
                "01.234.567.4-901.000",
                "--password-stdin",
            ],
            input=f"{secret_pw_a}\n",
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(prov_a.returncode, 0, prov_a.stderr)
        self.assertNotIn(secret_pw_a, prov_a.stdout)
        self.assertNotIn(secret_pw_a, prov_a.stderr)
        self.assertNotIn("pbkdf2_sha256", prov_a.stdout)
        admin_a_info = io.StringIO(prov_a.stdout).getvalue()
        self.assertIn('"is_email_verified": true', admin_a_info)

        prov_b = subprocess.run(
            [
                sys.executable,
                "-m",
                "app.admin_cli",
                "--db-path",
                self.db_path,
                "provision-admin",
                "--email",
                "admin-b@marketstudio.id",
                "--full-name",
                "Admin Kedua",
                "--workspace-name",
                "Toko Admin B",
                "--password-stdin",
            ],
            input=f"{secret_pw_b}\n",
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(prov_b.returncode, 0, prov_b.stderr)
        self.assertNotIn(secret_pw_b, prov_b.stdout)

        prod_closed_env = {
            "MARKETSTUDIO_ENV": "production",
            "MARKETSTUDIO_PUBLIC_MODE": "1",
            "MARKETSTUDIO_REGISTRATION_MODE": "closed",
        }
        fake_settings = ("sqlite", self.db_path, {}, None, self.allowed_origins, self.proxy_secret)
        proxy_hdrs = {
            "X-MarketStudio-Client": "browser",
            "X-MarketStudio-Proxy-Secret": self.proxy_secret,
            "X-Forwarded-Proto": "https",
            "X-Forwarded-Host": "app.marketstudio.test",
            "Origin": "https://app.marketstudio.test",
        }

        with patch.dict(os.environ, prod_closed_env, clear=False), patch.object(
            v3_mod, "production_settings", return_value=fake_settings
        ):
            with (
                TestClient(v3_mod.app, base_url="https://app.marketstudio.test", raise_server_exceptions=False) as client_a,
                TestClient(v3_mod.app, base_url="https://app.marketstudio.test", raise_server_exceptions=False) as client_b,
            ):
                health = client_a.get("/health")
                self.assertEqual(health.status_code, 200)
                self.assertEqual(health.json()["registration_mode"], "closed")

                # Self-registration, email verify, forgot-password, reset-password, and dev auth are blocked
                for path, payload in (
                    (
                        "/v1/auth/register",
                        {
                            "full_name": "Pendaftar Liar",
                            "npwp": "01.234.567.4-901.999",
                            "email": "liar@example.id",
                            "password": "Password123",
                        },
                    ),
                    ("/v1/auth/verify-email", {"token": "any-token"}),
                    ("/v1/auth/forgot-password", {"email": "admin-a@marketstudio.id"}),
                    ("/v1/auth/reset-password", {"token": "any-token", "new_password": "PasswordBaru123"}),
                ):
                    res = client_a.post(path, headers=proxy_hdrs, json=payload)
                    self.assertEqual(res.status_code, 403, f"{path}: {res.text}")
                    self.assertEqual(res.json()["code"], "registration_closed")

                dev_res = client_a.post(
                    "/v1/sessions",
                    headers=proxy_hdrs,
                    json={"actor_id": "superadmin", "passcode": "password"},
                )
                self.assertEqual(dev_res.status_code, 403)
                self.assertEqual(dev_res.json()["code"], "dev_auth_disabled")

                # Provisioned admin A logs in without SMTP, onboards workspace, and creates offering
                login_a = client_a.post(
                    "/v1/auth/login",
                    headers=proxy_hdrs,
                    json={"email": "admin-a@marketstudio.id", "password": secret_pw_a},
                )
                self.assertEqual(login_a.status_code, 200, login_a.text)
                self.assertNotIn("token", login_a.json()["item"])
                onb_a = client_a.post(
                    "/v1/auth/onboarding",
                    headers=proxy_hdrs,
                    json={"business_name": "Toko Admin A", "business_type": "goods", "sector": "Ritel"},
                )
                self.assertEqual(onb_a.status_code, 201, onb_a.text)
                ws_a = onb_a.json()["item"]["workspace_id"]

                # Public AI stays off
                ai_res = client_a.get("/v1/models/chat", headers=proxy_hdrs)
                self.assertEqual(ai_res.status_code, 403)
                self.assertEqual(ai_res.json()["code"], "ai_public_disabled")

                # Admin B logs in and cannot access Admin A's workspace (404)
                login_b = client_b.post(
                    "/v1/auth/login",
                    headers=proxy_hdrs,
                    json={"email": "admin-b@marketstudio.id", "password": secret_pw_b},
                )
                self.assertEqual(login_b.status_code, 200, login_b.text)
                self.assertIsNotNone(login_b.json()["item"]["workspace"])
                self.assertEqual(client_b.get(f"/v1/workspaces/{ws_a}/offerings", headers=proxy_hdrs).status_code, 404)

                # Logout revokes session
                logout_a = client_a.post("/v1/auth/logout", headers=proxy_hdrs)
                self.assertEqual(logout_a.status_code, 200)
                self.assertEqual(client_a.get("/v1/auth/session", headers=proxy_hdrs).status_code, 401)


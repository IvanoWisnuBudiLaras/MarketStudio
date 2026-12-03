"""Tests for Supabase Auth (GoTrue) production auth, session expiry, trusted HTTPS proxy, and tenant isolation."""

from __future__ import annotations

import json
import os
import secrets
import ssl
import subprocess
import tempfile
import threading
import time
import unittest
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

from app.domain import DomainError
from app.service import BaselineService, SYNTHETIC_PRINCIPALS
from app.supabase_auth import SupabaseAuthClient, SupabaseAuthConfig, resolve_supabase_auth_config


class _LoopbackGoTrueServer:
    """Isolated Supabase Auth (GoTrue /auth/v1/*) test stub supporting TLS, OTP/hash, and token expiry."""

    def __init__(self, *, anon_key: str, cert_file: str | None = None, key_file: str | None = None) -> None:
        self.anon_key = anon_key
        self.users_by_email: dict[str, dict[str, object]] = {}
        self.users_by_id: dict[str, dict[str, object]] = {}
        self.verify_tokens: dict[str, tuple[str, str]] = {}  # token -> (uid, type)
        self.sessions: dict[str, dict[str, object]] = {}  # access_token -> {"uid": str, "exp": float}
        self.last_signup_otp: dict[str, str] = {}
        self.last_recovery_token: dict[str, str] = {}
        parent = self

        class _Handler(BaseHTTPRequestHandler):
            def log_message(self, format: str, *args: object) -> None:  # noqa: A002
                return

            def _send(self, code: int, payload: dict[str, object]) -> None:
                raw = json.dumps(payload).encode("utf-8")
                self.send_response(code)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)

            def _read_json(self) -> dict[str, object]:
                length = int(self.headers.get("Content-Length", "0"))
                raw = self.rfile.read(length) if length else b"{}"
                return json.loads(raw.decode("utf-8"))

            def _check_apikey(self) -> bool:
                return (self.headers.get("apikey") or "") == parent.anon_key

            def do_GET(self) -> None:  # noqa: N802
                if not self._check_apikey():
                    self._send(401, {"error": "invalid_apikey", "msg": "Invalid API key"})
                    return
                path = urlsplit(self.path).path
                if path == "/auth/v1/user":
                    auth = self.headers.get("Authorization") or ""
                    tok = auth[7:].strip() if auth.startswith("Bearer ") else ""
                    sess = parent.sessions.get(tok)
                    if not sess:
                        self._send(401, {"error_code": "bad_jwt", "msg": "Invalid JWT"})
                        return
                    if float(sess["exp"]) < time.time():
                        self._send(401, {"error_code": "jwt_expired", "msg": "Token is expired"})
                        return
                    user = parent.users_by_id.get(str(sess["uid"]))
                    if not user:
                        self._send(401, {"error_code": "user_not_found", "msg": "User not found"})
                        return
                    self._send(
                        200,
                        {
                            "id": user["id"],
                            "email": user["email"],
                            "email_confirmed_at": user["email_confirmed_at"],
                            "user_metadata": user["user_metadata"],
                        },
                    )
                    return
                self._send(404, {"msg": "Not found"})

            def do_PUT(self) -> None:  # noqa: N802
                if not self._check_apikey():
                    self._send(401, {"error": "invalid_apikey", "msg": "Invalid API key"})
                    return
                path = urlsplit(self.path).path
                if path == "/auth/v1/user":
                    auth = self.headers.get("Authorization") or ""
                    tok = auth[7:].strip() if auth.startswith("Bearer ") else ""
                    sess = parent.sessions.get(tok)
                    if not sess or float(sess["exp"]) < time.time():
                        self._send(401, {"error_code": "jwt_expired", "msg": "Token is expired"})
                        return
                    body = self._read_json()
                    user = parent.users_by_id[str(sess["uid"])]
                    if "password" in body:
                        user["password"] = str(body["password"])
                        # Revoke other active sessions for this user on password change
                        for active_tok in [k for k, v in parent.sessions.items() if v["uid"] == user["id"] and k != tok]:
                            parent.sessions.pop(active_tok, None)
                    self._send(200, {"id": user["id"], "email": user["email"]})
                    return
                self._send(404, {"msg": "Not found"})

            def do_POST(self) -> None:  # noqa: N802
                if not self._check_apikey():
                    self._send(401, {"error": "invalid_apikey", "msg": "Invalid API key"})
                    return
                parsed = urlsplit(self.path)
                path = parsed.path
                qs = parse_qs(parsed.query)
                body = self._read_json()

                if path == "/auth/v1/signup":
                    email = str(body.get("email") or "").strip().lower()
                    password = str(body.get("password") or "")
                    if email in parent.users_by_email:
                        self._send(422, {"error_code": "user_already_exists", "msg": "User already registered"})
                        return
                    uid = str(uuid.uuid4())
                    user = {
                        "id": uid,
                        "email": email,
                        "password": password,
                        "email_confirmed_at": None,
                        "user_metadata": body.get("data") or {},
                    }
                    parent.users_by_email[email] = user
                    parent.users_by_id[uid] = user
                    otp = f"{secrets.randbelow(900000) + 100000}"
                    parent.verify_tokens[otp] = (uid, "signup")
                    parent.last_signup_otp[email] = otp
                    self._send(
                        200,
                        {
                            "id": uid,
                            "email": email,
                            "user_metadata": user["user_metadata"],
                            "identities": [{"id": uid, "provider": "email"}],
                        },
                    )
                    return

                if path == "/auth/v1/verify":
                    vtype = str(body.get("type") or "")
                    tok = str(body.get("token") or body.get("token_hash") or "").strip()
                    email = str(body.get("email") or "").strip().lower()
                    entry = parent.verify_tokens.get(tok)
                    if not entry or entry[1] != vtype:
                        self._send(400, {"error_code": "otp_expired", "msg": "Token has expired or is invalid"})
                        return
                    uid = entry[0]
                    user = parent.users_by_id[uid]
                    if email and user["email"] != email:
                        self._send(400, {"error_code": "otp_expired", "msg": "Email mismatch"})
                        return
                    parent.verify_tokens.pop(tok, None)
                    if vtype == "signup":
                        user["email_confirmed_at"] = "2026-12-03T00:00:00Z"
                    access_token = f"sb.jwt.{secrets.token_urlsafe(24)}"
                    parent.sessions[access_token] = {"uid": uid, "exp": time.time() + 3600}
                    self._send(
                        200,
                        {
                            "access_token": access_token,
                            "token_type": "bearer",
                            "expires_in": 3600,
                            "user": {
                                "id": uid,
                                "email": user["email"],
                                "email_confirmed_at": user["email_confirmed_at"],
                            },
                        },
                    )
                    return

                if path == "/auth/v1/token" and qs.get("grant_type") == ["password"]:
                    email = str(body.get("email") or "").strip().lower()
                    password = str(body.get("password") or "")
                    user = parent.users_by_email.get(email)
                    if not user or user["password"] != password:
                        self._send(400, {"error_code": "invalid_credentials", "msg": "Invalid login credentials"})
                        return
                    if not user["email_confirmed_at"]:
                        self._send(400, {"error_code": "email_not_confirmed", "msg": "Email not confirmed"})
                        return
                    access_token = f"sb.jwt.{secrets.token_urlsafe(24)}"
                    parent.sessions[access_token] = {"uid": str(user["id"]), "exp": time.time() + 3600}
                    self._send(
                        200,
                        {
                            "access_token": access_token,
                            "token_type": "bearer",
                            "expires_in": 3600,
                            "user": {
                                "id": user["id"],
                                "email": user["email"],
                                "email_confirmed_at": user["email_confirmed_at"],
                            },
                        },
                    )
                    return

                if path == "/auth/v1/recover":
                    email = str(body.get("email") or "").strip().lower()
                    user = parent.users_by_email.get(email)
                    if user:
                        rec_tok = f"{secrets.randbelow(900000) + 100000}"
                        parent.verify_tokens[rec_tok] = (str(user["id"]), "recovery")
                        parent.last_recovery_token[email] = rec_tok
                    self._send(200, {})
                    return

                if path == "/auth/v1/logout":
                    auth = self.headers.get("Authorization") or ""
                    tok = auth[7:].strip() if auth.startswith("Bearer ") else ""
                    parent.sessions.pop(tok, None)
                    self._send(204 if not tok else 200, {})
                    return

                self._send(404, {"msg": "Not found"})

        self._server = ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
        self.scheme = "http"
        if cert_file and key_file:
            ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
            ctx.load_cert_chain(certfile=cert_file, keyfile=key_file)
            self._server.socket = ctx.wrap_socket(self._server.socket, server_side=True)
            self.scheme = "https"
        self.port = self._server.server_port
        self.url = f"{self.scheme}://127.0.0.1:{self.port}"
        self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)
        self._thread.start()

    def expire_token(self, access_token: str) -> None:
        if access_token in self.sessions:
            self.sessions[access_token]["exp"] = time.time() - 10

    def close(self) -> None:
        self._server.shutdown()
        self._server.server_close()
        self._thread.join(timeout=2.0)


def _generate_self_signed_tls(directory: Path) -> tuple[str, str]:
    key_path = directory / "tls.key"
    cert_path = directory / "tls.crt"
    subprocess.run(
        [
            "openssl",
            "req",
            "-x509",
            "-newkey",
            "rsa:2048",
            "-nodes",
            "-keyout",
            str(key_path),
            "-out",
            str(cert_path),
            "-days",
            "1",
            "-subj",
            "/CN=127.0.0.1",
            "-addext",
            "subjectAltName=IP:127.0.0.1",
        ],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    return str(cert_path), str(key_path)


class SupabaseAuthClientTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        cert_file, key_file = _generate_self_signed_tls(Path(self.tmp.name))
        self.cert_file = cert_file
        self.anon_key = "sb_publishable_test_key_isolated"
        self.gotrue = _LoopbackGoTrueServer(anon_key=self.anon_key, cert_file=cert_file, key_file=key_file)
        self.addCleanup(self.gotrue.close)

    def test_supabase_config_requires_https_and_keys_in_production(self):
        with patch.dict(os.environ, {"MARKETSTUDIO_ENV": "production"}, clear=True):
            with self.assertRaises(RuntimeError):
                resolve_supabase_auth_config(require_in_production=True)

        with patch.dict(
            os.environ,
            {
                "MARKETSTUDIO_ENV": "production",
                "SUPABASE_URL": "http://127.0.0.1:54321",
                "SUPABASE_ANON_KEY": self.anon_key,
            },
            clear=True,
        ):
            with self.assertRaises(RuntimeError):
                resolve_supabase_auth_config(require_in_production=True)

        with patch.dict(
            os.environ,
            {
                "MARKETSTUDIO_ENV": "production",
                "SUPABASE_URL": self.gotrue.url,
                "SUPABASE_ANON_KEY": self.anon_key,
                "MARKETSTUDIO_SUPABASE_CA_FILE": self.cert_file,
            },
            clear=True,
        ):
            cfg = resolve_supabase_auth_config(require_in_production=True)
            assert cfg is not None
            self.assertEqual(cfg.url, self.gotrue.url)
            client = SupabaseAuthClient(cfg)
            uid = client.sign_up(email="owner@test.id", password="Password123!", full_name="Owner")
            self.assertTrue(uid)
            with self.assertRaises(DomainError) as unconfirmed:
                client.login(email="owner@test.id", password="Password123!")
            self.assertEqual(unconfirmed.exception.code, "email_not_verified")

            otp = self.gotrue.last_signup_otp["owner@test.id"]
            v_uid, _, tok = client.verify_email(token=otp, email="owner@test.id")
            self.assertEqual(v_uid, uid)
            self.assertEqual(client.get_user(tok)[0], uid)

            self.gotrue.expire_token(tok)
            with self.assertRaises(DomainError) as expired:
                client.get_user(tok)
            self.assertEqual(expired.exception.code, "session_expired")


try:
    from fastapi.testclient import TestClient
    import app.v3 as v3_mod
except ModuleNotFoundError:
    TestClient = None  # type: ignore[assignment]
    v3_mod = None  # type: ignore[assignment]


@unittest.skipUnless(TestClient is not None and v3_mod is not None, "Install the v3 extra to run FastAPI Supabase auth tests.")
class ProductionSupabaseFastApiTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.db_path = Path(self.tmp.name) / "prod_supabase.sqlite3"
        cert_file, key_file = _generate_self_signed_tls(Path(self.tmp.name))
        self.anon_key = "sb_publishable_test_key_isolated"
        self.gotrue = _LoopbackGoTrueServer(anon_key=self.anon_key, cert_file=cert_file, key_file=key_file)
        self.addCleanup(self.gotrue.close)
        self.supabase_cfg = SupabaseAuthConfig(
            url=self.gotrue.url,
            anon_key=self.anon_key,
            ca_file=cert_file,
            app_base_url="https://app.marketstudio.test",
        )
        self.allowed_origins = frozenset({"https://app.marketstudio.test"})
        self.proxy_secret = "proxy-secret-candidate-token-24chars"

    def test_production_settings_fail_closed_matrix(self):
        base = {
            "MARKETSTUDIO_ENV": "production",
            "MARKETSTUDIO_PUBLIC_MODE": "1",
            "MARKETSTUDIO_DB_BACKEND": "postgres",
            "DATABASE_URL": "postgresql://svc:pw@db.example.com:6543/postgres?sslmode=require",
            "SUPABASE_URL": self.gotrue.url,
            "SUPABASE_ANON_KEY": self.anon_key,
            "MARKETSTUDIO_ALLOWED_ORIGINS": "https://app.marketstudio.test",
            "MARKETSTUDIO_PROXY_SECRET": self.proxy_secret,
        }
        with patch.dict(os.environ, base, clear=True):
            backend, _, identities, sb_cfg, origins, secret = v3_mod.runtime_settings()
            self.assertEqual(backend, "postgres")
            self.assertEqual(identities, {})
            self.assertEqual(sb_cfg.url, self.gotrue.url)
            self.assertEqual(origins, frozenset({"https://app.marketstudio.test"}))
            self.assertEqual(secret, self.proxy_secret)

        bad_cases = [
            {"MARKETSTUDIO_DB_BACKEND": "sqlite"},
            {"DATABASE_URL": "sqlite:///tmp/x.db"},
            {"DATABASE_URL": "postgresql://svc:pw@db.example.com:6543/postgres?sslmode=disable"},
            {"SUPABASE_URL": ""},
            {"SUPABASE_URL": "http://127.0.0.1:54321"},
            {"SUPABASE_ANON_KEY": ""},
            {"MARKETSTUDIO_ALLOWED_ORIGINS": "http://app.marketstudio.test"},
            {"MARKETSTUDIO_ALLOWED_ORIGINS": ""},
            {"MARKETSTUDIO_PROXY_SECRET": "too-short"},
            {"MARKETSTUDIO_V3_IDENTITIES": "/tmp/identities.json"},
            {"MARKETSTUDIO_EXPOSE_TEST_RESET_TOKEN": "1"},
            {"MARKETSTUDIO_ENABLE_AI_STUBS": "1"},
        ]
        for override in bad_cases:
            env = {**base, **override}
            with patch.dict(os.environ, env, clear=True):
                with self.assertRaises(RuntimeError, msg=f"Expected fail-closed for {override}"):
                    v3_mod.runtime_settings()

    def test_gotrue_production_auth_expiry_no_dev_fallback_proxy_and_tenant_isolation(self):
        assert TestClient is not None and v3_mod is not None
        prod_env = {
            "MARKETSTUDIO_ENV": "production",
            "MARKETSTUDIO_PUBLIC_MODE": "1",
        }
        fake_settings = ("sqlite", self.db_path, {}, self.supabase_cfg, self.allowed_origins, self.proxy_secret)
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
                # 1. Proxy secret enforced on /v1/*; /health open
                self.assertEqual(client_a.get("/health").status_code, 200)
                self.assertEqual(client_a.get("/v1/auth/session").status_code, 403)

                # 2. No dev fallback: /v1/sessions -> 403, synthetic/fake tokens -> 401
                dev_sess = client_a.post("/v1/sessions", headers=proxy_hdrs, json={"actor_id": "superadmin", "passcode": "password"})
                self.assertEqual(dev_sess.status_code, 403)
                self.assertEqual(dev_sess.json()["code"], "dev_auth_disabled")
                for actor_id, passcode in SYNTHETIC_PRINCIPALS.items():
                    res = client_a.post("/v1/sessions", headers=proxy_hdrs, json={"actor_id": actor_id, "passcode": passcode})
                    self.assertEqual(res.status_code, 403)
                self.assertEqual(
                    client_a.get("/v1/workspaces", headers={**proxy_hdrs, "Authorization": "Bearer sess_fake_local"}).status_code,
                    401,
                )

                # 3. Sign up via GoTrue -> no verification_token exposed, no auto-verify
                reg_a = client_a.post(
                    "/v1/auth/register",
                    headers=proxy_hdrs,
                    json={
                        "full_name": "Andi Supabase",
                        "business_name": "Warung Andi",
                        "npwp": "01.234.567.4-901.000",
                        "email": "andi@warungandi.id",
                        "password": "SandiAndi123!",
                    },
                )
                self.assertEqual(reg_a.status_code, 201, reg_a.text)
                self.assertNotIn("verification_token", reg_a.json()["item"])

                # Unverified login rejected 403
                pre_login = client_a.post(
                    "/v1/auth/login",
                    headers=proxy_hdrs,
                    json={"email": "andi@warungandi.id", "password": "SandiAndi123!"},
                )
                self.assertEqual(pre_login.status_code, 403)
                self.assertEqual(pre_login.json()["code"], "email_not_verified")

                # Verify email via GoTrue OTP -> sets Secure HttpOnly SameSite=lax cookie
                otp_a = self.gotrue.last_signup_otp["andi@warungandi.id"]
                ver_a = client_a.post(
                    "/v1/auth/verify-email",
                    headers=proxy_hdrs,
                    json={"token": otp_a, "email": "andi@warungandi.id"},
                )
                self.assertEqual(ver_a.status_code, 200, ver_a.text)
                self.assertNotIn("session_token", ver_a.json()["item"])
                set_cookie_hdr = ver_a.headers.get("set-cookie", "")
                self.assertIn("ms_session=", set_cookie_hdr)
                self.assertIn("HttpOnly", set_cookie_hdr)
                self.assertIn("Secure", set_cookie_hdr)
                self.assertIn("SameSite=lax", set_cookie_hdr)

                # Valid session works
                self.assertEqual(client_a.get("/v1/auth/session", headers=proxy_hdrs).status_code, 200)

                # Spoofed X-Forwarded-Host + evil Origin rejected 403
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

                # Onboarding & ledger offering
                onb_a = client_a.post(
                    "/v1/auth/onboarding",
                    headers=proxy_hdrs,
                    json={"business_name": "Warung Andi", "business_type": "goods", "sector": "Kuliner"},
                )
                self.assertEqual(onb_a.status_code, 201, onb_a.text)
                ws_a = onb_a.json()["item"]["workspace_id"]
                self.assertEqual(
                    client_a.post(
                        f"/v1/workspaces/{ws_a}/offerings",
                        headers=proxy_hdrs,
                        json={"name": "Kopi Tubruk", "offering_type": "goods", "unit": "gelas", "unit_price_idr": 10000},
                    ).status_code,
                    201,
                )

                # Public AI remains disabled (403)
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

                # 4. Expired session rejected 401 session_expired; logout revokes session
                active_tok = client_a.cookies.get("ms_session")
                assert active_tok is not None
                self.gotrue.expire_token(active_tok)
                expired_res = client_a.get("/v1/workspaces", headers=proxy_hdrs)
                self.assertEqual(expired_res.status_code, 401)
                self.assertEqual(expired_res.json()["code"], "session_expired")

                # Forgot + reset password via GoTrue -> login with new password -> logout revokes
                forgot = client_a.post("/v1/auth/forgot-password", headers=proxy_hdrs, json={"email": "andi@warungandi.id"})
                self.assertEqual(forgot.status_code, 200)
                self.assertNotIn("reset_token", forgot.json()["item"])
                rec_otp = self.gotrue.last_recovery_token["andi@warungandi.id"]
                reset = client_a.post(
                    "/v1/auth/reset-password",
                    headers=proxy_hdrs,
                    json={"token": rec_otp, "email": "andi@warungandi.id", "new_password": "SandiAndiBaru789!"},
                )
                self.assertEqual(reset.status_code, 200, reset.text)

                relogin = client_a.post(
                    "/v1/auth/login",
                    headers=proxy_hdrs,
                    json={"email": "andi@warungandi.id", "password": "SandiAndiBaru789!"},
                )
                self.assertEqual(relogin.status_code, 200, relogin.text)
                new_tok = client_a.cookies.get("ms_session")
                self.assertEqual(client_a.get("/v1/workspaces", headers=proxy_hdrs).status_code, 200)
                self.assertEqual(client_a.post("/v1/auth/logout", headers=proxy_hdrs).status_code, 200)
                self.assertEqual(
                    client_a.get("/v1/workspaces", headers={**proxy_hdrs, "Authorization": f"Bearer {new_tok}"}).status_code,
                    401,
                )

                # 5. Per-tenant isolation: User B via GoTrue -> 404 non-member, 403 viewer write
                reg_b = client_b.post(
                    "/v1/auth/register",
                    headers=proxy_hdrs,
                    json={
                        "full_name": "Budi Tenant",
                        "npwp": "3171010101010002",
                        "email": "budi@warungbudi.id",
                        "password": "SandiBudi123!",
                    },
                )
                self.assertEqual(reg_b.status_code, 201, reg_b.text)
                otp_b = self.gotrue.last_signup_otp["budi@warungbudi.id"]
                self.assertEqual(
                    client_b.post("/v1/auth/verify-email", headers=proxy_hdrs, json={"token": otp_b, "email": "budi@warungbudi.id"}).status_code,
                    200,
                )
                self.assertEqual(
                    client_b.post(
                        "/v1/auth/onboarding",
                        headers=proxy_hdrs,
                        json={"business_name": "Warung Budi", "business_type": "service", "sector": "Jasa"},
                    ).status_code,
                    201,
                )
                usr_b = reg_b.json()["item"]["user_id"]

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

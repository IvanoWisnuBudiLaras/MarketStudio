"""Private FastAPI transport for the MarketStudio V3 transaction slice."""
import hmac
import json
import math
import logging
import os
import queue
import re
import threading
from contextlib import asynccontextmanager
from datetime import date, datetime, timedelta, timezone
from heapq import nlargest
from itertools import chain
from pathlib import Path
from time import monotonic
from typing import Any
from urllib.parse import parse_qs, parse_qsl, urlsplit
from uuid import uuid4
from zoneinfo import ZoneInfo

import anyio
from fastapi import Depends, FastAPI, Request
from fastapi.responses import JSONResponse, Response, StreamingResponse
from pydantic import BaseModel
from starlette.background import BackgroundTask
from starlette.exceptions import HTTPException

from app.ai_config import maybe_refresh_ai_config_cache
from app.ai_review import is_public_mode
from app.chat_9router import (
    chat_9router_completion,
    format_sse_event,
    list_chat_models,
    open_9router_chat_stream,
)
from app.db import init_db, is_postgres_dsn, is_private_or_local_pg_host
from app.domain import DomainError, is_transaction_write_permitted
from app.image_9router import generate_9router_image, list_image_models
from app.mailer import SmtpConfig, resolve_registration_mode, resolve_smtp_config
from app import jobs, private_demo
from app.policies import business_feature_relevance
from app.service import BaselineService, SYNTHETIC_PRINCIPALS
from app.workbook import (
    LINKED_SHEET_DEFS, MAX_CELL_TEXT_LEN, MAX_COLUMNS, MAX_CUSTOM_SHEETS, MAX_ROWS,
    ensure_workbook_table, parse_xlsx_workbook, register_workbook_routes, valid_xlsx_sheet_name, validate_xlsx_formula, xlsx_text,
)


class Item(BaseModel):
    item: dict[str, Any]
    request_id: str


class OptionalItem(BaseModel):
    item: dict[str, Any] | None
    request_id: str


class Items(BaseModel):
    items: list[dict[str, Any]]
    request_id: str


class Report(BaseModel):
    report: dict[str, Any]
    request_id: str


class Error(BaseModel):
    code: str
    message: str
    field_errors: dict[str, str]
    request_id: str


def local_settings():
    if os.environ.get("MARKETSTUDIO_ENV") not in {"development", "test"}:
        raise RuntimeError("V3 requires explicit local mode until production authentication is available.")
    for key in os.environ:
        if key.startswith("MARKETSTUDIO_") and any(flag in key for flag in ("STUB", "BOOTSTRAP")):
            raise RuntimeError(f"Unsupported V3 setting: {key}")

    raw_backend = (os.environ.get("MARKETSTUDIO_DB_BACKEND") or "sqlite").strip().lower()
    if raw_backend == "postgresql":
        raw_backend = "postgres"
    if raw_backend not in {"sqlite", "postgres"}:
        raise RuntimeError(f"Unsupported MARKETSTUDIO_DB_BACKEND: {raw_backend}")

    if raw_backend == "sqlite" and "MARKETSTUDIO_DATABASE_URL" in os.environ:
        raise RuntimeError("Unsupported V3 setting: MARKETSTUDIO_DATABASE_URL")

    if raw_backend == "postgres":
        pg_url = (os.environ.get("DATABASE_URL") or os.environ.get("MARKETSTUDIO_DATABASE_URL") or "").strip()
        if not is_postgres_dsn(pg_url):
            raise RuntimeError("Configure valid DATABASE_URL when MARKETSTUDIO_DB_BACKEND=postgres.")
        db_target: str | Path = pg_url
    else:
        db_target = Path(os.environ["MARKETSTUDIO_V3_SQLITE"]).expanduser().resolve()

    config_file = Path(os.environ["MARKETSTUDIO_V3_IDENTITIES"]).expanduser()
    try:
        if config_file.stat().st_mode & 0o077:
            raise ValueError
        identities = json.loads(config_file.read_text())
        if not isinstance(identities, dict) or not identities or any(
            not isinstance(secret, str) or len(secret) < 24
            or not name or name.strip() != name or name in SYNTHETIC_PRINCIPALS
            or secret in SYNTHETIC_PRINCIPALS.values()
            for name, secret in identities.items()
        ) or len(set(identities.values())) != len(identities):
            raise ValueError
    except (ValueError, OSError):
        raise RuntimeError("Configure private local identities with unique non-synthetic credentials.") from None
    return raw_backend, db_target, identities


def _parse_allowed_origins(raw: str) -> frozenset[str]:
    items = [part.strip() for part in raw.split(",") if part.strip()]
    if not items:
        raise RuntimeError("Configure MARKETSTUDIO_ALLOWED_ORIGINS with at least one https:// origin in production.")
    origins: set[str] = set()
    for item in items:
        parsed = urlsplit(item)
        if (
            parsed.scheme.lower() != "https"
            or not parsed.netloc
            or parsed.username
            or parsed.password
            or parsed.path not in {"", "/"}
            or parsed.query
            or parsed.fragment
        ):
            raise RuntimeError(f"Invalid production origin in MARKETSTUDIO_ALLOWED_ORIGINS: {item}")
        origins.add(f"https://{parsed.netloc.lower()}")
    return frozenset(origins)


def production_settings() -> tuple[str, str, dict[str, str], SmtpConfig | None, frozenset[str], str | None]:
    if os.environ.get("MARKETSTUDIO_ENV") != "production":
        raise RuntimeError("production_settings requires MARKETSTUDIO_ENV=production.")
    forbidden_tokens = ("STUB", "BOOTSTRAP", "EXPOSE_TEST", "ENABLE_TEST_FAULTS", "ENABLE_AI_STUBS", "V3_IDENTITIES", "SQLITE")
    for key in os.environ:
        if key.startswith("MARKETSTUDIO_") and any(tok in key for tok in forbidden_tokens):
            raise RuntimeError(f"Unsupported production setting: {key}")

    raw_backend = (os.environ.get("MARKETSTUDIO_DB_BACKEND") or "").strip().lower()
    if raw_backend == "postgresql":
        raw_backend = "postgres"
    if raw_backend != "postgres":
        raise RuntimeError("Production mode requires MARKETSTUDIO_DB_BACKEND=postgres.")

    pg_url = (os.environ.get("DATABASE_URL") or os.environ.get("MARKETSTUDIO_DATABASE_URL") or "").strip()
    if not is_postgres_dsn(pg_url):
        raise RuntimeError("Configure valid DATABASE_URL when MARKETSTUDIO_ENV=production.")

    parsed_pg = urlsplit(pg_url)
    pg_host = (parsed_pg.hostname or "").strip().lower()
    dsn_params = {k.lower(): v.strip().lower() for k, v in parse_qsl(parsed_pg.query, keep_blank_values=True)}
    env_sslmode = (os.environ.get("MARKETSTUDIO_PG_SSLMODE") or "").strip().lower()
    if (dsn_params.get("sslmode") == "disable" or env_sslmode == "disable") and not is_private_or_local_pg_host(pg_host):
        raise RuntimeError("Production PostgreSQL connection cannot disable SSL on non-private hosts.")

    reg_mode = resolve_registration_mode()
    smtp_cfg = resolve_smtp_config(require_in_production=(reg_mode == "open"))
    if reg_mode == "open":
        assert smtp_cfg is not None
    allowed_origins = _parse_allowed_origins(os.environ.get("MARKETSTUDIO_ALLOWED_ORIGINS") or "")

    raw_proxy_secret = (os.environ.get("MARKETSTUDIO_PROXY_SECRET") or "").strip()
    if raw_proxy_secret and len(raw_proxy_secret) < 24:
        raise RuntimeError("MARKETSTUDIO_PROXY_SECRET must be at least 24 characters when configured.")
    proxy_secret = raw_proxy_secret or None
    if reg_mode == "trial" and not proxy_secret:
        raise RuntimeError("Trial registration requires MARKETSTUDIO_PROXY_SECRET.")

    return "postgres", pg_url, {}, smtp_cfg, allowed_origins, proxy_secret


def runtime_settings() -> tuple[str, str | Path, dict[str, str], SmtpConfig | None, frozenset[str] | None, str | None]:
    env_mode = (os.environ.get("MARKETSTUDIO_ENV") or "").strip()
    if env_mode == "production":
        return production_settings()
    if env_mode in {"development", "test"}:
        backend, db_target, identities = local_settings()
        resolve_registration_mode()
        smtp_cfg = resolve_smtp_config(require_in_production=False)
        raw_origins = (os.environ.get("MARKETSTUDIO_ALLOWED_ORIGINS") or "").strip()
        allowed_origins = _parse_allowed_origins(raw_origins) if raw_origins else None
        raw_proxy_secret = (os.environ.get("MARKETSTUDIO_PROXY_SECRET") or "").strip()
        proxy_secret = raw_proxy_secret or None
        return backend, db_target, identities, smtp_cfg, allowed_origins, proxy_secret
    raise RuntimeError("Configure MARKETSTUDIO_ENV as 'development', 'test', or 'production'.")


@asynccontextmanager
async def lifespan(app: FastAPI):
    backend, db_target, identities, smtp_cfg, allowed_origins, proxy_secret = runtime_settings()
    reg_mode = resolve_registration_mode()
    env_mode = (os.environ.get("MARKETSTUDIO_ENV") or "").strip()
    if backend == "postgres":
        service = BaselineService(
            database_url=str(db_target),
            backend="postgres",
            session_principals=identities,
            smtp_config=smtp_cfg,
            registration_mode=reg_mode,
        )
        init_db(service.db_config, auto_migrate=service.db_config.auto_migrate)
    else:
        service = BaselineService(
            str(db_target),
            backend="sqlite",
            session_principals=identities,
            smtp_config=smtp_cfg,
            registration_mode=reg_mode,
        )
        init_db(service.db_config)
    if env_mode == "production":
        from app.tax_identity import assert_ready
        try:
            with service._tx() as conn:
                assert_ready(conn)
        except Exception:
            service.close()
            raise
    if os.environ.get("MARKETSTUDIO_ISOLATED_DEMO") == "1":
        if backend != "postgres" or env_mode != "production" or reg_mode != "closed" or not proxy_secret:
            service.close()
            raise RuntimeError("Demo terisolasi memerlukan PostgreSQL, production, registrasi tertutup, dan proxy secret.")
        with service._tx() as conn:
            identity = conn.execute(
                "SELECT current_database() AS database_name, current_user AS role_name, "
                "session_user AS session_role, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user"
            ).fetchone()
            completed = conn.execute(
                "SELECT event_id FROM audit_events WHERE action = ? AND entity_type = ? LIMIT 1",
                ("demo.sembako_seed_completed", "workspace"),
            ).fetchone()
        if (not identity or identity["database_name"] != "marketstudio_demo"
            or identity["role_name"] != "marketstudio_demo_runtime"
            or identity["session_role"] != "marketstudio_demo_runtime"
            or identity["rolsuper"] or identity["rolbypassrls"] or not completed):
            service.close()
            raise RuntimeError("Database demo tidak cocok atau seed belum selesai; service tidak dijalankan.")
    if backend == "sqlite":
        with service._tx(immediate=True) as conn:
            conn.execute("""
                CREATE TABLE IF NOT EXISTS v3_worksheets (
                    workspace_id TEXT PRIMARY KEY REFERENCES workspaces(workspace_id),
                    cells_json TEXT NOT NULL,
                    revision INTEGER NOT NULL
                )
            """)
            conn.execute("""
                CREATE TABLE IF NOT EXISTS v3_workspace_profiles (
                    workspace_id TEXT PRIMARY KEY REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
                    sector TEXT NOT NULL DEFAULT 'F&B / Perdagangan',
                    business_model TEXT NOT NULL DEFAULT 'hybrid',
                    has_production INTEGER NOT NULL DEFAULT 0,
                    has_inventory INTEGER NOT NULL DEFAULT 1,
                    has_raw_materials INTEGER NOT NULL DEFAULT 0,
                    has_expiry INTEGER NOT NULL DEFAULT 0,
                    updated_at TEXT NOT NULL
                )
            """)
            conn.execute("""
                CREATE TABLE IF NOT EXISTS v3_batch_expiry (
                    batch_id TEXT PRIMARY KEY,
                    workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
                    expires_at TEXT NOT NULL,
                    notes TEXT NOT NULL DEFAULT '',
                    updated_at TEXT NOT NULL
                )
            """)
            conn.execute("""
                CREATE TABLE IF NOT EXISTS v3_pending_business_names (
                    user_id TEXT PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
                    business_name TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                )
            """)
        ensure_workbook_table(service)
    app.state.service = service
    app.state.db_backend = backend
    app.state.env_mode = env_mode
    app.state.identities = frozenset(identities)
    app.state.allowed_origins = allowed_origins
    app.state.proxy_secret = proxy_secret
    app.state.registration_mode = reg_mode

    async def purge_demo_metadata():
        while True:
            await anyio.sleep(private_demo.PURGE_INTERVAL_SECONDS)
            try:
                await anyio.to_thread.run_sync(private_demo.purge_connection_metadata, service)
            except Exception:
                _LOGGER.error("Pembersihan metadata sesi demo gagal.")

    try:
        async with anyio.create_task_group() as workers:
            if backend == "postgres":
                service.open_postgres_pool()
                await anyio.to_thread.run_sync(private_demo.purge_connection_metadata, service)
                workers.start_soon(purge_demo_metadata)
            try:
                yield
            finally:
                workers.cancel_scope.cancel()
    finally:
        service.close()


app = FastAPI(
    title="MarketStudio V3",
    lifespan=lifespan,
    redirect_slashes=False,
    responses={422: {"model": Error}, 401: {"model": Error}, 403: {"model": Error}, 409: {"model": Error}},
)


_HTTP_METRICS = {"started_at": monotonic(), "requests": 0, "errors": 0, "elapsed": 0.0}
_LOGGER = logging.getLogger(__name__)


@app.middleware("http")
async def request_metadata(request: Request, call_next):
    request.state.request_id = f"req_{uuid4().hex[:10]}"
    request.state.started_at = monotonic()
    proxy_secret = getattr(request.app.state, "proxy_secret", None)
    if proxy_secret and request.url.path != "/health":
        provided = (request.headers.get("x-marketstudio-proxy-secret") or "").strip()
        if not hmac.compare_digest(provided.encode(), proxy_secret.encode()):
            body = Error(
                code="proxy_auth_required",
                message="Permintaan harus melalui proxy terpercaya.",
                field_errors={},
                request_id=request.state.request_id,
            )
            resp = JSONResponse(body.model_dump(), status_code=403)
            resp.headers["Cache-Control"] = "no-store"
            return resp
        request.state.proxy_authenticated = True
    path = request.url.path
    if request.method in {"POST", "PUT", "PATCH", "DELETE"} and (
        path == "/v1/workspaces" or path.startswith("/v1/workspaces/")
        or path in {"/v1/auth/register", "/v1/auth/onboarding"}
    ):
        service = getattr(request.app.state, "service", None)
        if service is not None:
            try:
                await anyio.to_thread.run_sync(service.require_available_for_write)
            except DomainError as failure:
                return await domain_error(request, failure)
    status = 500
    try:
        response = await call_next(request)
        status = response.status_code
        response.headers["Cache-Control"] = "no-store"
        return response
    finally:
        if path != "/health":
            _HTTP_METRICS["requests"] += 1
            _HTTP_METRICS["errors"] += int(status >= 500)
            _HTTP_METRICS["elapsed"] += monotonic() - request.state.started_at


def _record_ai_outcome(
    request: Request, outcome: str, model: str | None = None, reported_tokens: int | None = None,
    rejected_tools: int = 0,
) -> None:
    workspace, principal, operation = request.state.private_ai_event
    request.app.state.service.record_private_ai_event(
        workspace, principal, request.state.request_id, operation, outcome,
        round(1000 * (monotonic() - request.state.started_at)), model, reported_tokens, rejected_tools,
        getattr(request.state, "ai_suspected", ()),
    )


@app.exception_handler(DomainError)
async def domain_error(request: Request, exc: DomainError):
    if getattr(request.state, "private_ai_event", None):
        try:
            await anyio.to_thread.run_sync(_record_ai_outcome, request, exc.code)
        except Exception:
            _LOGGER.error("AI audit unavailable for %s", request.state.request_id)
    body = Error(code=exc.code, message=exc.message, field_errors=exc.field_errors, request_id=request.state.request_id)
    return JSONResponse(body.model_dump(), status_code=exc.status_code)


@app.exception_handler(HTTPException)
async def http_error(request: Request, exc: HTTPException):
    if exc.status_code == 404:
        return await domain_error(request, DomainError(404, "not_found", "Endpoint tidak ditemukan."))
    return JSONResponse({"detail": exc.detail}, status_code=exc.status_code, headers=exc.headers)


@app.exception_handler(Exception)
async def unexpected_error(request: Request, exc: Exception):
    response = await domain_error(request, DomainError(500, "internal_error", "Operasi gagal. Coba lagi."))
    response.headers["Cache-Control"] = "no-store"
    return response


async def payload(request: Request):
    try:
        length = int(request.headers.get("content-length", "0"))
        if not 0 <= length <= 1048576:
            raise ValueError
    except ValueError:
        raise DomainError(400, "invalid_content_length", "Content-Length di luar batas (0..1MB).") from None
    raw = bytearray()
    async for chunk in request.stream():
        raw.extend(chunk)
        if len(raw) > 1048576:
            raise DomainError(400, "invalid_content_length", "Content-Length di luar batas (0..1MB).")
    if not raw:
        return {}
    try:
        data = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise DomainError(422, "invalid_json", f"Body UTF-8/JSON tidak valid: {exc}") from exc
    if not isinstance(data, dict):
        raise DomainError(422, "invalid_json", "Body JSON harus berupa object.")
    return data


SESSION_COOKIE = "ms_session"


def _is_production(request: Request) -> bool:
    return getattr(request.app.state, "env_mode", "") == "production" or (
        (os.environ.get("MARKETSTUDIO_ENV") or "").strip().lower() == "production"
    )


def _is_https(request: Request) -> bool:
    proto = (request.headers.get("x-forwarded-proto") or "").split(",")[0].strip().lower()
    return request.url.scheme == "https" or proto == "https"


def _cookie_secure(request: Request) -> bool:
    return _is_production(request) or _is_https(request)


def _is_browser_client(request: Request) -> bool:
    return (request.headers.get("x-marketstudio-client") or "").strip().lower() == "browser"


def _verify_cookie_csrf(request: Request) -> None:
    if request.method in {"GET", "HEAD", "OPTIONS"}:
        return
    origin = (request.headers.get("origin") or "").strip()
    referer = (request.headers.get("referer") or "").strip()
    sec_fetch = (request.headers.get("sec-fetch-site") or "").strip().lower()

    allowed_origins = getattr(request.app.state, "allowed_origins", None)
    if allowed_origins:
        candidate_url = origin or referer
        if not candidate_url:
            raise DomainError(403, "csrf_origin_mismatch", "Permintaan mutasi cookie wajib menyertakan header Origin yang sah.")
        parsed = urlsplit(candidate_url)
        candidate_origin = f"{parsed.scheme.lower()}://{parsed.netloc.lower()}"
        if parsed.scheme.lower() != "https" or not parsed.netloc or candidate_origin not in allowed_origins:
            raise DomainError(403, "csrf_origin_mismatch", "Permintaan ditolak: Origin tidak diizinkan.")
        return

    expected_host = (
        request.headers.get("x-forwarded-host")
        or request.headers.get("host")
        or request.url.netloc
    ).split(",")[0].strip().lower()

    candidate_url = origin or referer
    if candidate_url:
        parsed_host = urlsplit(candidate_url).netloc.lower()
        if not parsed_host or parsed_host != expected_host:
            raise DomainError(403, "csrf_origin_mismatch", "Permintaan ditolak: Origin tidak sesuai dengan host.")
        return
    if sec_fetch in {"same-origin", "none"}:
        return
    raise DomainError(403, "csrf_origin_mismatch", "Permintaan mutasi cookie wajib menyertakan header Origin yang sah.")


def _extract_token(request: Request) -> tuple[str | None, bool]:
    auth = request.headers.get("authorization", "")
    if auth.startswith("Bearer "):
        tok = auth[7:].strip()
        if tok:
            return tok, False
    header_tok = request.headers.get("x-session-token")
    if header_tok and header_tok.strip():
        return header_tok.strip(), False
    cookie_tok = request.cookies.get(SESSION_COOKIE)
    return (cookie_tok.strip(), True) if cookie_tok and cookie_tok.strip() else (None, False)


def actor(request: Request):
    token, from_cookie = _extract_token(request)
    if from_cookie:
        _verify_cookie_csrf(request)
    principal = request.app.state.service.resolve_session(token)
    if _is_production(request):
        if principal.startswith("usr_"):
            return principal
        raise DomainError(401, "unauthenticated", "Session tidak valid atau telah dicabut.")
    # Principal is valid if it's in configured local dev identities or is a registered user
    if principal in request.app.state.identities or principal.startswith("usr_"):
        return principal
    raise DomainError(401, "unauthenticated", "Session tidak valid atau telah dicabut.")


def _set_session_cookie(request: Request, response: JSONResponse, token: str, remember_me: bool = True) -> JSONResponse:
    response.set_cookie(
        key=SESSION_COOKIE,
        value=token,
        httponly=True,
        secure=_cookie_secure(request),
        samesite="lax",
        path="/",
        max_age=2592000 if remember_me else None,
    )
    return response


def _require_write_role(service: BaselineService, workspace_id: str, principal: str) -> None:
    with service._tx() as conn:
        role = service._assert_workspace_access(conn, workspace_id, principal)
    if not is_transaction_write_permitted(role):
        raise DomainError(403, "forbidden", "Akses ditolak: role ini tidak memiliki izin untuk mencatat perubahan.")


def reply(request: Request, status: int, **data):
    return JSONResponse({**data, "request_id": request.state.request_id}, status_code=status)


def body_schema(*fields: str):
    return {"requestBody": {"content": {"application/json": {"schema": {
        "type": "object", "description": "Validasi domain mempertahankan kontrak baseline.",
        "properties": {field: {} for field in fields},
    }}}}}


@app.get("/health")
def health(request: Request):
    return {
        "status": "ok",
        "service": "marketstudio-v3",
        "db_backend": getattr(request.app.state, "db_backend", "sqlite"),
        "registration_mode": getattr(request.app.state, "registration_mode", "open"),
    }


@app.post("/v1/sessions", response_model=Item, status_code=201, openapi_extra=body_schema("actor_id", "passcode"))
def create_session(request: Request, data: dict = Depends(payload)):
    if _is_production(request):
        raise DomainError(403, "dev_auth_disabled", "Login identitas pengembang dinonaktifkan pada mode produksi.")
    result = request.app.state.service.create_session(data.get("actor_id", ""), data.get("passcode", ""))
    token = result["token"]
    use_cookie = bool(data.get("set_cookie")) or _is_browser_client(request)
    body = {k: v for k, v in result.items() if k != "token"} if use_cookie else result
    resp = reply(request, 201, item=body)
    if use_cookie:
        _set_session_cookie(request, resp, token, remember_me=True)
    return resp


def _get_pending_business_name(service: BaselineService, user_id: str) -> str | None:
    if not user_id.startswith("usr_"):
        return None
    with service._tx() as conn:
        row = conn.execute(
            "SELECT business_name FROM v3_pending_business_names WHERE user_id = ?",
            (user_id,),
        ).fetchone()
    return str(row["business_name"]) if row else None


def _assert_registration_open(request: Request) -> None:
    if getattr(request.app.state, "registration_mode", "open") == "closed":
        raise DomainError(
            403,
            "registration_closed",
            "Pendaftaran mandiri dan reset kata sandi dinonaktifkan pada mode akses admin-only. Hubungi admin sistem.",
        )


@app.post("/v1/auth/register", response_model=Item, status_code=201, openapi_extra=body_schema("full_name", "business_name", "npwp", "email", "password"))
def auth_register(request: Request, data: dict = Depends(payload)):
    _assert_registration_open(request)
    raw_bname = data.get("business_name")
    clean_bname: str | None = None
    if raw_bname is not None:
        if not isinstance(raw_bname, str):
            raise DomainError(422, "validation_error", "Nama usaha harus berupa teks.", {"business_name": "Nama usaha harus berupa teks."})
        stripped = raw_bname.strip()
        if stripped:
            if len(stripped) < 2 or len(stripped) > 100:
                raise DomainError(422, "validation_error", "Nama usaha harus 2..100 karakter.", {"business_name": "Nama usaha harus 2..100 karakter."})
            clean_bname = stripped

    def save_pending_business(conn: Any, result: dict[str, Any]) -> None:
        if not clean_bname:
            return
        now_utc = datetime.now(timezone.utc).isoformat()
        conn.execute(
            """
            INSERT INTO v3_pending_business_names (user_id, business_name, updated_at)
            VALUES (?, ?, ?)
            ON CONFLICT (user_id) DO UPDATE SET business_name = excluded.business_name, updated_at = excluded.updated_at
            """,
            (result["user_id"], clean_bname, now_utc),
        )
        result["pending_business_name"] = clean_bname

    trial_client = "local"
    if getattr(request.app.state, "registration_mode", "open") == "trial" and _is_production(request):
        import ipaddress
        try:
            trial_client = str(ipaddress.ip_address(request.headers.get("x-marketstudio-client-ip", "")))
        except ValueError:
            raise DomainError(403, "client_ip_required", "Identitas jaringan tidak tersedia; gunakan situs MarketStudio.") from None
    result = request.app.state.service.register_user(data, post_insert_hook=save_pending_business, trial_client=trial_client)
    return reply(request, 201, item=result)


@app.post("/v1/auth/verify-email", response_model=Item, status_code=200, openapi_extra=body_schema("token"))
def auth_verify_email(request: Request, data: dict = Depends(payload)):
    _assert_registration_open(request)
    result = request.app.state.service.verify_email(data.get("token", ""))
    pending_bname = _get_pending_business_name(request.app.state.service, result["user_id"])
    if pending_bname:
        result["pending_business_name"] = pending_bname
    session_token = result["session_token"]
    body = {k: v for k, v in result.items() if k != "session_token"} if _is_browser_client(request) else result
    return _set_session_cookie(request, reply(request, 200, item=body), session_token, remember_me=True)


@app.post("/v1/auth/login", response_model=Item, status_code=200, openapi_extra=body_schema("email", "password", "remember_me", "totp_code"))
def auth_login(request: Request, data: dict = Depends(payload)):
    connection = (None, None)
    if _is_production(request) and _is_https(request) and getattr(request.state, "proxy_authenticated", False):
        connection = private_demo.connection_metadata(
            request.headers.get("x-marketstudio-demo-ip", ""),
            request.headers.get("x-marketstudio-demo-user-agent", ""),
        )
    result = request.app.state.service.login_user(data, connection=connection)
    result["global_role"] = request.app.state.service.get_global_role(result["user_id"])
    if result.get("workspace") is None:
        pending_bname = _get_pending_business_name(request.app.state.service, result["user_id"])
        if pending_bname:
            result["pending_business_name"] = pending_bname
    token = result["token"]
    remember = bool(data.get("remember_me", True))
    body = {k: v for k, v in result.items() if k != "token"} if _is_browser_client(request) else result
    return _set_session_cookie(request, reply(request, 200, item=body), token, remember_me=remember)


@app.post("/v1/auth/logout", response_model=Item, status_code=200)
def auth_logout(request: Request):
    cookie_tok = (request.cookies.get(SESSION_COOKIE) or "").strip()
    auth = request.headers.get("authorization", "")
    header_tok = (request.headers.get("x-session-token") or "").strip()
    if cookie_tok and not auth.startswith("Bearer ") and not header_tok:
        _verify_cookie_csrf(request)
    tokens = {
        auth[7:].strip() if auth.startswith("Bearer ") else "",
        header_tok,
        cookie_tok,
    }
    for tok in tokens:
        if tok:
            request.app.state.service.revoke_session(tok)
    response = reply(request, 200, item={"message": "Sesi berhasil ditutup."})
    response.delete_cookie(key=SESSION_COOKIE, path="/", secure=_cookie_secure(request), samesite="lax", httponly=True)
    return response


def admin_actor(request: Request, principal: str = Depends(actor)) -> str:
    if _is_production(request):
        request.app.state.service.require_admin_mfa(_extract_token(request)[0], principal)
    else:
        _assert_super_admin(request.app.state.service, principal)
    return principal


@app.get("/v1/admin/overview", response_model=Item)
def admin_overview(request: Request, principal: str = Depends(admin_actor)):
    return reply(request, 200, item=request.app.state.service.get_admin_overview(principal))


@app.get("/v1/admin/system", response_model=Item)
def admin_system_health(request: Request, principal: str = Depends(admin_actor)):
    item = request.app.state.service.get_admin_system_health(principal)
    item["public_ai"] = "disabled" if is_public_mode() or _is_production(request) else "not_public"
    item["registration_mode"] = (
        getattr(request.app.state, "registration_mode", "open")
        if item.pop("registration_enabled") else "closed"
    )
    from app.admin_auth import admin_totp_secret

    item["admin_mfa"] = "configured" if admin_totp_secret() else "not_configured"
    count = _HTTP_METRICS["requests"]
    item["process_metrics"] = {
        "uptime_seconds": int(monotonic() - _HTTP_METRICS["started_at"]),
        "requests": count, "errors": _HTTP_METRICS["errors"],
        "mean_response_ms": round(_HTTP_METRICS["elapsed"] * 1000 / count, 2) if count else None,
    }
    if _is_production(request) and not PRODUCTION_AI_RELEASE_ENABLED:
        item["private_ai_policy"] = "suspended"
    else:
        item["private_ai_policy"] = "configured" if _private_ai_configured(request) else "not_configured"
    return reply(request, 200, item=item)


@app.get("/v1/admin/settings", response_model=Item)
def admin_runtime_settings(request: Request, principal: str = Depends(admin_actor)):
    return reply(request, 200, item=request.app.state.service.get_runtime_settings(principal))


@app.put("/v1/admin/settings", response_model=Item)
def admin_update_runtime_settings(request: Request, principal: str = Depends(admin_actor), data: dict = Depends(payload)):
    service = request.app.state.service
    if not _is_production(request):
        service.require_admin_mfa(_extract_token(request)[0], principal)
    return reply(request, 200, item=service.update_runtime_setting(principal, data, request.state.request_id))


@app.get("/v1/admin/ai-quota", response_model=Item)
def admin_get_ai_quota(request: Request, principal: str = Depends(admin_actor), target: str | None = None):
    return reply(request, 200, item=request.app.state.service.get_ai_quota_admin(principal, target))

@app.put("/v1/admin/ai-quota", response_model=Item)
def admin_put_ai_quota(request: Request, principal: str = Depends(admin_actor), data: dict = Depends(payload)):
    service = request.app.state.service
    if not _is_production(request):
        service.require_admin_mfa(_extract_token(request)[0], principal)
    return reply(request, 200, item=service.update_ai_quota_override(principal, data, request.state.request_id))

@app.get("/v1/admin/ai-config", response_model=Item)
def admin_get_ai_config(request: Request, principal: str = Depends(admin_actor)):
    from app.ai_config import get_admin_ai_configs
    return reply(request, 200, item=get_admin_ai_configs(request.app.state.service))


@app.put("/v1/admin/ai-config", response_model=Item)
def admin_put_ai_config(request: Request, principal: str = Depends(admin_actor), data: dict = Depends(payload)):
    from app.ai_config import save_admin_ai_config

    # admin_actor already enforces MFA for admin sessions in production.
    return reply(request, 200, item=save_admin_ai_config(
        request.app.state.service, principal, data, request.state.request_id,
        mfa_verified=True,
    ))


@app.post("/v1/admin/ai-config/test", response_model=Item)
def admin_test_ai_config(request: Request, principal: str = Depends(admin_actor), data: dict = Depends(payload)):
    from app.ai_config import test_ai_config_connection
    return reply(request, 200, item=test_ai_config_connection(request.app.state.service, str(data.get("service") or "")))


@app.get("/v1/admin/ai-capabilities", response_model=Item)
def admin_get_ai_capabilities(request: Request, principal: str = Depends(admin_actor)):
    from app.ai_config import get_admin_capability_models
    maybe_refresh_ai_config_cache(request.app.state.service)
    return reply(request, 200, item=get_admin_capability_models())


@app.put("/v1/admin/ai-capabilities", response_model=Item)
def admin_put_ai_capability(request: Request, principal: str = Depends(admin_actor), data: dict = Depends(payload)):
    from app.ai_config import save_capability_model
    return reply(request, 200, item=save_capability_model(
        request.app.state.service, principal, data, request.state.request_id,
    ))


def _assert_super_admin(service: BaselineService, principal: str) -> None:
    with service._tx() as conn:
        service._assert_super_admin_tx(conn, principal)


@app.get("/v1/admin/jobs", response_model=Item)
def admin_list_jobs(request: Request, principal: str = Depends(admin_actor), status: str = "",
                    kind: str = "", workspace_id: str = "", limit: int = 50, offset: int = 0):
    service = request.app.state.service
    _assert_super_admin(service, principal)
    rows = service.list_jobs(
        workspace_id=workspace_id or None, status=status or None, kind=kind or None,
        limit=limit, offset=offset,
    )
    return reply(request, 200, item={"items": [_job_summary(row) for row in rows]})


@app.post("/v1/admin/jobs/{job_id}/retry", response_model=Item)
def admin_retry_job(request: Request, job_id: str, principal: str = Depends(admin_actor)):
    service = request.app.state.service
    _assert_super_admin(service, principal)
    return reply(request, 200, item=_job_summary(service.retry_job(job_id)))


@app.post("/v1/admin/jobs/{job_id}/cancel", response_model=Item)
def admin_cancel_job(request: Request, job_id: str, principal: str = Depends(admin_actor)):
    service = request.app.state.service
    _assert_super_admin(service, principal)
    return reply(request, 200, item=_job_summary(service.cancel_job(job_id)))


@app.post("/v1/admin/backup", response_model=Item)
def admin_trigger_backup(request: Request, principal: str = Depends(admin_actor)):
    service = request.app.state.service
    _assert_super_admin(service, principal)
    if not _is_production(request):
        service.require_admin_mfa(_extract_token(request)[0], principal)
    job = service.enqueue_job("backup.create", payload={}, created_by=principal)
    return reply(request, 200, item=_job_summary(job))


@app.get("/v1/admin/job-schedules", response_model=Items)
def admin_job_schedules(request: Request, principal: str = Depends(admin_actor)):
    service = request.app.state.service
    _assert_super_admin(service, principal)
    return reply(request, 200, items=service.list_job_schedules(principal))


@app.put("/v1/admin/job-schedules/{name}", response_model=Item)
def admin_update_job_schedule(request: Request, name: str, principal: str = Depends(admin_actor), data: dict = Depends(payload)):
    service = request.app.state.service
    _assert_super_admin(service, principal)
    enabled = data.get("enabled")
    if not isinstance(enabled, bool):
        raise DomainError(422, "invalid_schedule", "Field enabled wajib boolean.")
    return reply(request, 200, item=service.set_job_schedule_enabled(principal, name, enabled))


@app.get("/v1/admin/users", response_model=Item)
def admin_users(request: Request, q: str = "", limit: int = 20, offset: int = 0, status: str = "", global_role: str = "", principal: str = Depends(admin_actor)):
    return reply(request, 200, item=request.app.state.service.list_admin_users(principal, q, limit, offset, status, global_role))


@app.post("/v1/auth/accept-demo", response_model=Item, openapi_extra=body_schema("token", "new_password"))
def auth_accept_demo(request: Request, data: dict = Depends(payload)):
    result = request.app.state.service.reset_password(data, demo_invitation=True)
    return reply(request, 200, item=result)


def demo_admin_actor(request: Request, principal: str = Depends(actor)):
    request.app.state.service.require_admin_mfa(_extract_token(request)[0], principal)
    return principal


@app.get("/v1/admin/demo-accounts", response_model=Item)
def admin_demo_accounts(request: Request, principal: str = Depends(demo_admin_actor)):
    return reply(request, 200, item={"accounts": private_demo.list_accounts(request.app.state.service, principal)})


@app.get("/v1/admin/demo-accounts/{user_id}", response_model=Item)
def admin_demo_activity(request: Request, user_id: str, principal: str = Depends(demo_admin_actor)):
    details = private_demo.account_activity(request.app.state.service, principal, user_id)
    return reply(request, 200, item=details)


@app.post("/v1/admin/demo-accounts/{user_id}/ip", response_model=Item)
def admin_demo_reveal_ip(request: Request, user_id: str, principal: str = Depends(demo_admin_actor), data: dict = Depends(payload)):
    session_id = data.get("session_id")
    if not isinstance(session_id, str) or len(session_id) != 32:
        raise DomainError(422, "invalid_demo_session", "ID sesi demo tidak valid.")
    revealed = private_demo.reveal_ip(request.app.state.service, principal, user_id, session_id, request.state.request_id)
    return reply(request, 200, item=revealed)


@app.post("/v1/admin/demo-accounts/{user_id}", response_model=Item)
def admin_demo_manage(request: Request, user_id: str, principal: str = Depends(demo_admin_actor), data: dict = Depends(payload)):
    result = private_demo.manage_account(request.app.state.service, principal, user_id, data, request.state.request_id)
    return reply(request, 200, item=result)


@app.get("/v1/admin/audit", response_model=Item)
def admin_audit(request: Request, user: str = "", workspace: str = "", action: str = "", limit: int = 20, offset: int = 0, from_time: str = "", to_time: str = "", target_user: str = "", category: str = "", request_id: str = "", severity: str = "", outcome: str = "", principal: str = Depends(admin_actor)):
    return reply(request, 200, item=request.app.state.service.list_admin_audit(principal, user, workspace, action, limit, offset, from_time, to_time, target_user, category, request_id, severity, outcome))


@app.get("/v1/admin/workspaces", response_model=Item)
def admin_workspaces(request: Request, q: str = "", limit: int = 20, offset: int = 0, principal: str = Depends(admin_actor)):
    return reply(request, 200, item=request.app.state.service.list_admin_workspaces(principal, q, limit, offset))


@app.get("/v1/admin/workspaces/{workspace_id}/members", response_model=Item)
def admin_workspace_members(request: Request, workspace_id: str, limit: int = 20, offset: int = 0, principal: str = Depends(admin_actor)):
    return reply(request, 200, item=request.app.state.service.get_admin_workspace_members(principal, workspace_id, limit, offset))


@app.put("/v1/admin/users/{user_id}/entitlements", response_model=Item)
def admin_update_entitlement(request: Request, user_id: str, principal: str = Depends(admin_actor), data: dict = Depends(payload)):
    item = request.app.state.service.set_user_entitlement(principal, user_id, data.get("feature"), data.get("enabled"), data.get("reason"), request_id=request.state.request_id)
    return reply(request, 200, item=item)


@app.get("/v1/admin/users/{user_id}/entitlements", response_model=Item)
def admin_user_entitlements(request: Request, user_id: str, principal: str = Depends(admin_actor)):
    return reply(request, 200, item=request.app.state.service.get_user_entitlements(principal, user_id))


@app.get("/v1/auth/session", response_model=Item)
def auth_session(request: Request, principal: str = Depends(actor)):
    service = request.app.state.service
    profile = None
    if principal.startswith("usr_"):
        try:
            profile = service.get_current_user_profile(principal)
        except DomainError:
            profile = None
    workspaces_list = service.list_workspaces(principal)
    has_workspace = bool(workspaces_list)
    pending_bname = None if has_workspace else _get_pending_business_name(service, principal)
    return reply(request, 200, item={
        "actor_id": principal,
        "global_role": service.get_global_role(principal),
        "authenticated": True,
        "has_workspace": has_workspace,
        "pending_business_name": pending_bname,
        "full_name": profile["full_name"] if profile else principal,
        "email": profile["email"] if profile else None,
        "npwp_masked": profile["tax_identity"]["npwp_masked"] if profile and profile.get("tax_identity") else None,
    })


@app.post("/v1/auth/forgot-password", response_model=Item, status_code=200, openapi_extra=body_schema("email"))
def auth_forgot_password(request: Request, data: dict = Depends(payload)):
    _assert_registration_open(request)
    result = request.app.state.service.request_password_reset(data)
    return reply(request, 200, item=result)


@app.post("/v1/auth/reset-password", response_model=Item, status_code=200, openapi_extra=body_schema("token", "new_password"))
def auth_reset_password(request: Request, data: dict = Depends(payload)):
    _assert_registration_open(request)
    result = request.app.state.service.reset_password(data)
    return reply(request, 200, item=result)


@app.get("/v1/auth/me", response_model=Item)
def auth_me(request: Request, principal: str = Depends(actor)):
    result = request.app.state.service.get_current_user_profile(principal)
    return reply(request, 200, item=result)


def _validate_profile_flags(data: dict[str, Any], default_inv: bool) -> tuple[str, str, int, int, int, int]:
    errors: dict[str, str] = {}
    sector_raw = data.get("sector", data.get("business_category", "F&B / Perdagangan"))
    if not isinstance(sector_raw, str) or not sector_raw.strip():
        errors["sector"] = "Sektor usaha harus berupa teks yang valid."
        sector = "F&B / Perdagangan"
    else:
        sector = sector_raw.strip()[:100]

    model_raw = data.get("business_model", data.get("business_type", "hybrid"))
    if not isinstance(model_raw, str):
        errors["business_model"] = "Model operasional harus berupa teks ('goods', 'service', atau 'hybrid')."
        business_model = "hybrid"
    else:
        clean = model_raw.strip().lower()
        if clean.startswith("umkm_"):
            clean = clean[5:]
        if clean not in {"goods", "service", "hybrid"}:
            errors["business_model"] = "Model operasional harus 'goods', 'service', atau 'hybrid'."
            business_model = "hybrid"
        else:
            business_model = clean

    def parse_bool_flag(key: str, default: bool) -> int:
        if key not in data:
            return 1 if default else 0
        val = data[key]
        if not isinstance(val, bool):
            errors[key] = f"Field '{key}' harus bertipe boolean (true/false)."
            return 0
        return 1 if val else 0

    has_production = parse_bool_flag("has_production", False)
    has_inventory = parse_bool_flag("has_inventory", default_inv if business_model != "service" else False)
    has_raw_materials = parse_bool_flag("has_raw_materials", False)
    has_expiry = parse_bool_flag("has_expiry", False)

    if errors:
        raise DomainError(422, "validation_error", "Pengaturan kapabilitas adaptif tidak valid.", errors)
    return sector, business_model, has_production, has_inventory, has_raw_materials, has_expiry


def _save_workspace_profile_tx(conn: Any, workspace_id: str, data: dict[str, Any]) -> dict[str, Any]:
    sector, business_model, has_production, has_inventory, has_raw_materials, has_expiry = _validate_profile_flags(data, True)
    now = datetime.now(timezone.utc).isoformat()
    conn.execute(
        """
        INSERT INTO v3_workspace_profiles (
            workspace_id, sector, business_model, has_production, has_inventory, has_raw_materials, has_expiry, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (workspace_id) DO UPDATE SET
            sector = excluded.sector,
            business_model = excluded.business_model,
            has_production = excluded.has_production,
            has_inventory = excluded.has_inventory,
            has_raw_materials = excluded.has_raw_materials,
            has_expiry = excluded.has_expiry,
            updated_at = excluded.updated_at
        """,
        (workspace_id, sector, business_model, has_production, has_inventory, has_raw_materials, has_expiry, now),
    )
    return {
        "workspace_id": workspace_id,
        "sector": sector,
        "business_model": business_model,
        "has_production": bool(has_production),
        "has_inventory": bool(has_inventory),
        "has_raw_materials": bool(has_raw_materials),
        "has_expiry": bool(has_expiry),
        "relevance": business_feature_relevance(has_inventory=bool(has_inventory), has_raw_materials=bool(has_raw_materials), has_production=bool(has_production)),
        "updated_at": now,
    }


@app.post("/v1/auth/onboarding", response_model=Item, status_code=201, openapi_extra=body_schema("business_name", "business_category", "business_type", "country", "currency"))
def auth_onboarding(request: Request, principal: str = Depends(actor), data: dict = Depends(payload)):
    _validate_profile_flags(data, True)

    def save_profile_atomic(conn: Any, result: dict[str, Any]) -> None:
        profile = _save_workspace_profile_tx(conn, result["workspace_id"], data)
        conn.execute("DELETE FROM v3_pending_business_names WHERE user_id = ?", (principal,))
        result["capabilities"] = profile

    result = request.app.state.service.complete_business_onboarding(
        principal,
        data,
        post_insert_hook=save_profile_atomic,
    )
    return reply(request, 201, item=result)


@app.get("/v1/workspaces/{workspace_id}/profile", response_model=Item)
def get_workspace_profile(request: Request, workspace_id: str, principal: str = Depends(actor)):
    service = request.app.state.service
    with service._tx() as conn:
        service._assert_workspace_access(conn, workspace_id, principal)
        ws = conn.execute("SELECT workspace_id, business_type FROM workspaces WHERE workspace_id = ?", (workspace_id,)).fetchone()
        row = conn.execute("SELECT * FROM v3_workspace_profiles WHERE workspace_id = ?", (workspace_id,)).fetchone()
    if row:
        item = {
            "workspace_id": row["workspace_id"],
            "sector": row["sector"],
            "business_model": row["business_model"],
            "has_production": bool(row["has_production"]),
            "has_inventory": bool(row["has_inventory"]),
            "has_raw_materials": bool(row["has_raw_materials"]),
            "has_expiry": bool(row["has_expiry"]),
            "updated_at": row["updated_at"],
        }
    else:
        bt = (ws["business_type"] if ws else "umkm_hybrid").replace("umkm_", "")
        item = {
            "workspace_id": workspace_id,
            "sector": "F&B / Perdagangan",
            "business_model": bt if bt in {"goods", "service", "hybrid"} else "hybrid",
            "has_production": False,
            "has_inventory": bt != "service",
            "has_raw_materials": False,
            "has_expiry": False,
            "updated_at": None,
        }
    item["relevance"] = business_feature_relevance(has_inventory=item["has_inventory"], has_raw_materials=item["has_raw_materials"], has_production=item["has_production"])
    return reply(request, 200, item=item)


@app.put("/v1/workspaces/{workspace_id}/profile", response_model=Item)
def update_workspace_profile(request: Request, workspace_id: str, principal: str = Depends(actor), data: dict = Depends(payload)):
    service = request.app.state.service
    with service._tx(immediate=True) as conn:
        role = service._assert_workspace_access(conn, workspace_id, principal)
        if role != "owner":
            raise DomainError(403, "forbidden", "Hanya pemilik usaha yang dapat mengubah pengaturan kapabilitas.")
        item = _save_workspace_profile_tx(conn, workspace_id, data)
    return reply(request, 200, item=item)



@app.get("/v1/workspaces", response_model=Items)
def workspaces(request: Request, principal: str = Depends(actor)):
    return reply(request, 200, items=request.app.state.service.list_workspaces(principal))


@app.post("/v1/workspaces", response_model=Item, status_code=201, openapi_extra=body_schema("name", "business_type", "timezone"))
def create_workspace(request: Request, principal: str = Depends(actor), data: dict = Depends(payload)):
    status, result = request.app.state.service.create_workspace(data, request.headers.get("idempotency-key"), principal)
    return reply(request, status, item=result)


@app.get("/v1/workspaces/{workspace_id}/offerings", response_model=Items)
def offerings(request: Request, workspace_id: str, principal: str = Depends(actor)):
    status = parse_qs(request.url.query).get("status", [None])[0]
    result = request.app.state.service.list_offerings(workspace_id, principal, status=status)
    return reply(request, 200, items=result)


def write(request, operation, workspace_id, principal, data):
    method = getattr(request.app.state.service, operation)
    status, result = method(workspace_id, principal, data, request.headers.get("idempotency-key"), actor=principal)
    return reply(request, status, item=result)


@app.post("/v1/workspaces/{workspace_id}/offerings", response_model=Item, status_code=201,
          openapi_extra=body_schema("name", "offering_type", "unit", "unit_price_idr"))
def create_offering(request: Request, workspace_id: str, principal: str = Depends(actor), data: dict = Depends(payload)):
    _require_write_role(request.app.state.service, workspace_id, principal)
    return write(request, "create_offering", workspace_id, principal, data)


@app.post("/v1/workspaces/{workspace_id}/purchases", response_model=Item, status_code=201,
          openapi_extra=body_schema("offering_id", "qty", "total_cost_idr", "payment_method", "occurred_at", "expires_at"))
def create_purchase(request: Request, workspace_id: str, principal: str = Depends(actor), data: dict = Depends(payload)):
    service = request.app.state.service
    _require_write_role(service, workspace_id, principal)
    expires_raw = data.get("expires_at")
    clean_expiry: str | None = None
    if expires_raw is not None and str(expires_raw).strip() != "":
        try:
            clean_expiry = date.fromisoformat(str(expires_raw).strip()).isoformat()
        except ValueError as exc:
            raise DomainError(422, "validation_error", "Format tanggal kedaluwarsa harus YYYY-MM-DD.", {"expires_at": "Format tanggal kedaluwarsa harus YYYY-MM-DD."}) from exc

    def save_expiry_atomic(conn: Any, result: dict[str, Any]) -> None:
        if not clean_expiry or not result.get("batch_id"):
            return
        now_utc = datetime.now(timezone.utc).isoformat()
        conn.execute(
            """
            INSERT INTO v3_batch_expiry (batch_id, workspace_id, expires_at, notes, updated_at)
            VALUES (?, ?, ?, '', ?)
            ON CONFLICT (batch_id) DO UPDATE SET expires_at = excluded.expires_at, updated_at = excluded.updated_at
            """,
            (result["batch_id"], workspace_id, clean_expiry, now_utc),
        )
        result["expires_at"] = clean_expiry

    status, result = service.create_purchase(
        workspace_id,
        principal,
        data,
        request.headers.get("idempotency-key"),
        actor=principal,
        post_insert_hook=save_expiry_atomic,
    )
    return reply(request, status, item=result)


@app.post("/v1/workspaces/{workspace_id}/sales", response_model=Item, status_code=201,
          openapi_extra=body_schema("lines", "payment_method", "occurred_at"))
def create_sale(request: Request, workspace_id: str, principal: str = Depends(actor), data: dict = Depends(payload)):
    return write(request, "create_sale", workspace_id, principal, data)


@app.post("/v1/workspaces/{workspace_id}/transactions/{kind}/{transaction_id}/reverse", response_model=Item, status_code=201)
def reverse_transaction(request: Request, workspace_id: str, kind: str, transaction_id: str,
                        principal: str = Depends(actor), data: dict = Depends(payload)):
    status, item = request.app.state.service.reverse_transaction(
        workspace_id, principal, kind, transaction_id, data.get("reason"), request.headers.get("idempotency-key"),
    )
    return reply(request, status, item=item)


@app.post("/v1/workspaces/{workspace_id}/offerings/{offering_id}/pricing", response_model=Item, status_code=200)
def save_offering_pricing(request: Request, workspace_id: str, offering_id: str, principal: str = Depends(actor), data: dict = Depends(payload)):
    _require_write_role(request.app.state.service, workspace_id, principal)
    status, result = request.app.state.service.save_pricing_decision(
        workspace_id, offering_id, principal, data, request.headers.get("idempotency-key"), actor=principal
    )
    return reply(request, status, item=result)


@app.post("/v1/workspaces/{workspace_id}/offerings/{offering_id}/archive", response_model=Item, status_code=200)
def archive_offering(request: Request, workspace_id: str, offering_id: str, principal: str = Depends(actor), data: dict = Depends(payload)):
    _require_write_role(request.app.state.service, workspace_id, principal)
    result = request.app.state.service.archive_offering(workspace_id, offering_id, principal, actor=principal, reason=data.get("reason"))
    return reply(request, 200, item=result)


@app.get("/v1/workspaces/{workspace_id}/capabilities", response_model=Item)
def workspace_capabilities(request: Request, workspace_id: str, principal: str = Depends(actor)):
    capabilities = request.app.state.service.get_workspace_capabilities(workspace_id, principal)
    if _is_production(request) or is_public_mode() or (os.environ.get("MARKETSTUDIO_ENV") or "").strip().lower() not in {"development", "test"}:
        allowed_private = {"ai.chat", "ai.review", "ai.tools.execute", "creative.generate"} if _private_ai_subject(request, principal) else set()
        for name in capabilities:
            if (name.startswith("ai.") or name == "creative.generate") and name not in allowed_private:
                capabilities[name] = False
    return reply(request, 200, item=capabilities)


@app.post("/v1/workspaces/{workspace_id}/offerings/{offering_id}/unarchive", response_model=Item, status_code=200)
def unarchive_offering(request: Request, workspace_id: str, offering_id: str, principal: str = Depends(actor), data: dict = Depends(payload)):
    _require_write_role(request.app.state.service, workspace_id, principal)
    result = request.app.state.service.unarchive_offering(workspace_id, offering_id, principal, actor=principal, reason=data.get("reason"))
    return reply(request, 200, item=result)


@app.get("/v1/workspaces/{workspace_id}/offerings/photos", response_model=Items)
def offering_photos(request: Request, workspace_id: str, principal: str = Depends(actor)):
    return reply(request, 200, items=request.app.state.service.list_offering_photos(workspace_id, principal))

@app.get("/v1/workspaces/{workspace_id}/offerings/{offering_id}/photo", response_model=Item)
def offering_photo(request: Request, workspace_id: str, offering_id: str, principal: str = Depends(actor)):
    return reply(request, 200, item=request.app.state.service.get_offering_photo(workspace_id, offering_id, principal))

@app.put("/v1/workspaces/{workspace_id}/offerings/{offering_id}/photo", response_model=Item, status_code=200,
         openapi_extra=body_schema("original_data_url", "preview_data_url"))
def save_offering_photo(request: Request, workspace_id: str, offering_id: str, principal: str = Depends(actor), data: dict = Depends(payload)):
    _require_write_role(request.app.state.service, workspace_id, principal)
    result = request.app.state.service.set_offering_photo(workspace_id, offering_id, principal, data, actor=principal)
    return reply(request, 200, item=result)

@app.delete("/v1/workspaces/{workspace_id}/offerings/{offering_id}/photo", response_model=Item)
def remove_offering_photo(request: Request, workspace_id: str, offering_id: str, principal: str = Depends(actor)):
    _require_write_role(request.app.state.service, workspace_id, principal)
    result = request.app.state.service.delete_offering_photo(workspace_id, offering_id, principal, actor=principal)
    return reply(request, 200, item=result)

@app.get("/v1/workspaces/{workspace_id}/inventory/batches", response_model=Items)
def inventory_batches(request: Request, workspace_id: str, principal: str = Depends(actor)):
    service = request.app.state.service
    with service._tx() as conn:
        for capability in ("inventory.read", "finance.read", "products.read"):
            service._assert_workspace_capability_tx(conn, workspace_id, principal, capability)
        ws_row = conn.execute("SELECT timezone FROM workspaces WHERE workspace_id = ?", (workspace_id,)).fetchone()
        ws_tz = ZoneInfo(ws_row["timezone"] if ws_row and ws_row["timezone"] else "Asia/Jakarta")
        rows = conn.execute(
            """
            SELECT b.batch_id, b.workspace_id, b.offering_id, b.purchase_id,
                   b.qty_initial, b.qty_remaining, b.total_cost_idr, b.occurred_at, b.recorded_at,
                   o.name AS offering_name, o.unit AS unit,
                   e.expires_at AS expires_at
            FROM inventory_batches b
            JOIN offerings o ON o.offering_id = b.offering_id
            LEFT JOIN v3_batch_expiry e ON e.batch_id = b.batch_id
            WHERE b.workspace_id = ?
            ORDER BY CASE WHEN e.expires_at IS NULL THEN 1 ELSE 0 END ASC,
                     e.expires_at ASC,
                     b.occurred_at ASC,
                     b.batch_id ASC
            """,
            (workspace_id,),
        ).fetchall()
    today = datetime.now(ws_tz).date()
    items = []
    for r in rows:
        exp_str = r["expires_at"]
        status = "no_expiry"
        days_left = None
        if exp_str:
            try:
                exp_date = date.fromisoformat(exp_str)
                days_left = (exp_date - today).days
                if days_left < 0:
                    status = "expired"
                elif days_left <= 7:
                    status = "expiring_soon"
                else:
                    status = "ok"
            except ValueError:
                status = "no_expiry"
        items.append({
            "batch_id": r["batch_id"],
            "offering_id": r["offering_id"],
            "offering_name": r["offering_name"],
            "unit": r["unit"],
            "purchase_id": r["purchase_id"],
            "qty_initial": r["qty_initial"],
            "qty_remaining": r["qty_remaining"],
            "total_cost_idr": r["total_cost_idr"],
            "occurred_at": r["occurred_at"],
            "expires_at": exp_str,
            "days_to_expiry": days_left,
            "expiry_status": status,
        })
    return reply(request, 200, items=items)


@app.get("/v1/workspaces/{workspace_id}/reports/daily", response_model=Report)
def daily_report(request: Request, workspace_id: str, principal: str = Depends(actor)):
    date_param = parse_qs(request.url.query).get("date", [None])[0]
    result = request.app.state.service.get_daily_report(workspace_id, principal, date_str=date_param)
    return reply(request, 200, report=result)


@app.get("/v1/workspaces/{workspace_id}/reports/range", response_model=Item)
def range_report(request: Request, workspace_id: str, principal: str = Depends(actor)):
    qs = parse_qs(request.url.query)
    end_date_param = qs.get("end_date", [None])[0]
    days_param = qs.get("days", ["7"])[0]
    offering_id_param = qs.get("offering_id", [None])[0]
    try:
        days = int(days_param)
        if not 1 <= days <= 1825:
            raise ValueError
    except ValueError as exc:
        raise DomainError(422, "validation_error", "Rentang hari harus 1..1825.") from exc
    service = request.app.state.service
    if end_date_param:
        try:
            end_d = date.fromisoformat(end_date_param)
        except ValueError as exc:
            raise DomainError(422, "invalid_date", "Format tanggal harus YYYY-MM-DD.") from exc
    else:
        end_d = None

    with service._tx() as conn:
        if conn.dialect == "postgres":
            conn.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        for capability in ("finance.read", "inventory.read", "products.read"):
            service._assert_workspace_capability_tx(conn, workspace_id, principal, capability)
        ws_row = conn.execute("SELECT timezone FROM workspaces WHERE workspace_id = ?", (workspace_id,)).fetchone()
        ws_tz = ZoneInfo(ws_row["timezone"] if ws_row and ws_row["timezone"] else "Asia/Jakarta")
        if end_d is None:
            end_d = datetime.now(ws_tz).date()
        start_d = end_d - timedelta(days=days - 1)
        start_local = datetime(start_d.year, start_d.month, start_d.day, tzinfo=ws_tz)
        end_local = datetime(end_d.year, end_d.month, end_d.day, tzinfo=ws_tz) + timedelta(days=1)
        start_utc = start_local.astimezone(timezone.utc).isoformat()
        end_utc = end_local.astimezone(timezone.utc).isoformat()

        sales_rows = conn.execute(
            """
            SELECT sale_id, occurred_at, total_revenue_idr, total_cogs_idr, cogs_status
            FROM sales
            WHERE workspace_id = ? AND occurred_at >= ? AND occurred_at < ?
            ORDER BY occurred_at ASC
            """,
            (workspace_id, start_utc, end_utc),
        ).fetchall()
        line_rows = conn.execute(
            """
            SELECT l.sale_id, l.offering_id, l.qty, l.revenue_idr, l.cogs_idr, l.cost_status,
                   s.occurred_at AS sale_occurred_at, o.name AS offering_name, o.unit
            FROM sale_lines l
            JOIN sales s ON s.sale_id = l.sale_id
            LEFT JOIN offerings o ON o.offering_id = l.offering_id
            WHERE l.workspace_id = ? AND s.occurred_at >= ? AND s.occurred_at < ?
            ORDER BY l.line_id ASC
            """,
            (workspace_id, start_utc, end_utc),
        ).fetchall()
        purchase_rows = conn.execute(
            """
            SELECT p.purchase_id, p.occurred_at, p.offering_id, p.qty, p.total_cost_idr,
                   o.name AS offering_name, o.unit
            FROM purchases p
            LEFT JOIN offerings o ON o.offering_id = p.offering_id
            WHERE p.workspace_id = ? AND p.occurred_at >= ? AND p.occurred_at < ?
            ORDER BY p.occurred_at ASC
            """,
            (workspace_id, start_utc, end_utc),
        ).fetchall()
        reversal_lines = conn.execute(
            """SELECT r.occurred_at, l.offering_id, l.qty, l.revenue_idr, l.cogs_idr, l.cost_status,
                      o.name AS offering_name, o.unit
               FROM transaction_reversals r JOIN sale_lines l
                 ON l.workspace_id = r.workspace_id AND l.sale_id = r.original_id
               LEFT JOIN offerings o ON o.workspace_id = l.workspace_id AND o.offering_id = l.offering_id
               WHERE r.workspace_id = ? AND r.original_kind = 'sale' AND r.occurred_at >= ? AND r.occurred_at < ?""",
            (workspace_id, start_utc, end_utc),
        ).fetchall()
        cash_totals = []
        cash_rows = []
        cash_boundaries = []
        if conn.dialect == "postgres":
            for offset in range(days + 1):
                midnight = start_local + timedelta(days=offset)
                # A repeated or skipped midnight cannot define an entire local day.
                if midnight.utcoffset() != midnight.replace(fold=1).utcoffset():
                    cash_boundaries.clear()
                    break
                cash_boundaries.append(midnight.astimezone(timezone.utc))

        if cash_boundaries:
            cash_boundaries.pop()
            cash_totals = conn.execute(
                """
                SELECT width_bucket(occurred_at, ?::timestamptz[]) AS day_bucket,
                       SUM(amount_idr) FILTER (WHERE direction = 'in') AS cash_in,
                       SUM(amount_idr) FILTER (WHERE direction = 'out') AS cash_out
                FROM cash_movements
                WHERE workspace_id = ? AND occurred_at >= ? AND occurred_at < ?
                GROUP BY 1
                """,
                (cash_boundaries, workspace_id, start_utc, end_utc),
            ).fetchall()
        else:
            cash_rows = conn.execute(
                """
                SELECT occurred_at, direction, amount_idr FROM cash_movements
                WHERE workspace_id = ? AND occurred_at >= ? AND occurred_at < ?
                """,
                (workspace_id, start_utc, end_utc),
            ).fetchall()

    def local_day(ts: str) -> str:
        return datetime.fromisoformat(ts.replace("Z", "+00:00")).astimezone(ws_tz).date().isoformat()

    buckets: dict[str, dict[str, Any]] = {}
    for offset in range(days - 1, -1, -1):
        d = (end_d - timedelta(days=offset)).isoformat()
        buckets[d] = {
            "date": d,
            "revenue_idr": 0,
            "cogs_sum": 0,
            "has_open_cogs": False,
            "cash_in_idr": 0,
            "cash_out_idr": 0,
            "sales_count": 0,
            "purchases_count": 0,
        }

    recent_rows = nlargest(
        10,
        chain((("sale", row) for row in sales_rows), (("purchase", row) for row in purchase_rows)),
        key=lambda entry: entry[1]["occurred_at"],
    )
    lines_by_sale: dict[str, list[str]] = {row["sale_id"]: [] for kind, row in recent_rows if kind == "sale"}
    top_map: dict[str, dict[str, Any]] = {}
    for line in line_rows:
        oid = line["offering_id"]
        name = line["offering_name"] or oid
        unit = line["unit"]
        if oid not in top_map:
            top_map[oid] = {
                "offering_id": oid,
                "name": name,
                "unit": unit or "pcs",
                "qty_sold": 0.0,
                "revenue_idr": 0,
            }
        revenue = int(line["revenue_idr"] or 0)
        top_map[oid]["qty_sold"] += float(line["qty"] or 0)
        top_map[oid]["revenue_idr"] += revenue

        descriptions = lines_by_sale.get(line["sale_id"])
        if descriptions is not None:
            descriptions.append(f"{name} ({line['qty']} {unit or ''})".strip())

        if oid == offering_id_param:
            bucket = buckets.get(local_day(line["sale_occurred_at"]))
            if bucket is not None:
                bucket["revenue_idr"] += revenue
                bucket["sales_count"] += 1
                if line["cost_status"] == "open":
                    bucket["has_open_cogs"] = True
                else:
                    bucket["cogs_sum"] += int(line["cogs_idr"] or 0)

    if not offering_id_param:
        for s in sales_rows:
            d = local_day(s["occurred_at"])
            if d in buckets:
                b = buckets[d]
                b["revenue_idr"] += int(s["total_revenue_idr"])
                b["sales_count"] += 1
                if s["cogs_status"] == "open":
                    b["has_open_cogs"] = True
                else:
                    b["cogs_sum"] += int(s["total_cogs_idr"] or 0)

    for purchase in purchase_rows:
        d = local_day(purchase["occurred_at"])
        if d in buckets:
            buckets[d]["purchases_count"] += 1

    for line in reversal_lines:
        oid = line["offering_id"]
        entry = top_map.setdefault(oid, {"offering_id": oid, "name": line["offering_name"] or oid,
                                        "unit": line["unit"] or "pcs", "qty_sold": 0.0, "revenue_idr": 0})
        entry["qty_sold"] -= float(line["qty"])
        entry["revenue_idr"] -= line["revenue_idr"]
        if not offering_id_param or oid == offering_id_param:
            bucket = buckets.get(local_day(line["occurred_at"]))
            if bucket is not None:
                bucket["revenue_idr"] -= line["revenue_idr"]
                bucket["has_open_cogs"] |= line["cost_status"] == "open"
                bucket["cogs_sum"] -= line["cogs_idr"] or 0

    recent_tx = []
    for kind, row in recent_rows:
        if kind == "sale":
            transaction_id = row["sale_id"]
            description = ", ".join(lines_by_sale[transaction_id]) or "Penjualan"
            amount = row["total_revenue_idr"]
        else:
            transaction_id = row["purchase_id"]
            description = f"{row['offering_name'] or row['offering_id']} ({row['qty']} {row['unit'] or ''})".strip()
            amount = row["total_cost_idr"]
        recent_tx.append({
            "id": transaction_id,
            "kind": kind,
            "occurred_at": row["occurred_at"],
            "description": description,
            "amount_idr": amount,
        })

    for total in cash_totals:
        d = (start_d + timedelta(days=total["day_bucket"] - 1)).isoformat()
        buckets[d]["cash_in_idr"] = int(total["cash_in"] or 0)
        buckets[d]["cash_out_idr"] = int(total["cash_out"] or 0)

    for c in cash_rows:
        d = local_day(c["occurred_at"])
        if d in buckets:
            if c["direction"] == "in":
                buckets[d]["cash_in_idr"] += int(c["amount_idr"])
            else:
                buckets[d]["cash_out_idr"] += int(c["amount_idr"])

    daily_points = []
    for b in buckets.values():
        cogs_val = None if b["has_open_cogs"] else b["cogs_sum"]
        gp_val = None if cogs_val is None else b["revenue_idr"] - cogs_val
        daily_points.append({
            "date": b["date"],
            "revenue_idr": b["revenue_idr"],
            "cogs_idr": cogs_val,
            "gross_profit_idr": gp_val,
            "cash_in_idr": b["cash_in_idr"],
            "cash_out_idr": b["cash_out_idr"],
            "net_cash_flow_idr": b["cash_in_idr"] - b["cash_out_idr"],
            "sales_count": b["sales_count"],
            "purchases_count": b["purchases_count"],
        })

    top_offerings = nlargest(5, top_map.values(), key=lambda item: item["revenue_idr"])
    return reply(request, 200, item={
        "end_date": end_d.isoformat(),
        "days": days,
        "series": daily_points,
        "top_offerings": top_offerings,
        "recent_transactions": recent_tx,
    })


@app.post("/v1/workspaces/{workspace_id}/simulations", response_model=Item, status_code=200)
def simulate_price(request: Request, workspace_id: str, principal: str = Depends(actor), data: dict = Depends(payload)):
    result = request.app.state.service.simulate_price(workspace_id, principal, data)
    return reply(request, 200, item=result)


@app.get("/v1/workspaces/{workspace_id}/price-benchmarks/snapshots", response_model=Items)
def benchmark_snapshots(request: Request, workspace_id: str, principal: str = Depends(actor)):
    items = request.app.state.service.list_benchmark_snapshots(workspace_id, principal)
    return reply(request, 200, items=items)


@app.post("/v1/workspaces/{workspace_id}/price-benchmarks/compare", response_model=Item, status_code=200)
def benchmark_compare(request: Request, workspace_id: str, principal: str = Depends(actor), data: dict = Depends(payload)):
    result = request.app.state.service.compare_price_benchmark(workspace_id, principal, data)
    return reply(request, 200, item=result)


@app.get("/v1/workspaces/{workspace_id}/creative-assets", response_model=Items)
def creative_assets(request: Request, workspace_id: str, principal: str = Depends(actor)):
    items = request.app.state.service.list_creative_assets(workspace_id, principal)
    return reply(request, 200, items=items)


@app.get("/v1/workspaces/{workspace_id}/creative-drafts", response_model=Items)
def creative_drafts(request: Request, workspace_id: str, principal: str = Depends(actor)):
    items = request.app.state.service.list_poster_drafts(workspace_id, principal)
    return reply(request, 200, items=items)


@app.post("/v1/workspaces/{workspace_id}/creative-drafts", response_model=Item, status_code=201)
def create_creative_draft(request: Request, workspace_id: str, principal: str = Depends(actor), data: dict = Depends(payload)):
    _require_write_role(request.app.state.service, workspace_id, principal)
    status, result = request.app.state.service.create_poster_draft(
        workspace_id, principal, data, request.headers.get("idempotency-key"), actor=principal
    )
    return reply(request, status, item=result)


# Product Owner release freeze. Re-enable with the Next proxy gate after approval.
PRODUCTION_AI_RELEASE_ENABLED = False


def _require_local_ai(request: Request) -> None:
    env = (os.environ.get("MARKETSTUDIO_ENV") or "").strip().lower()
    if _is_production(request) or env not in {"development", "test"} or is_public_mode():
        raise DomainError(403, "ai_public_disabled", "Fitur AI belum tersedia pada lingkungan ini.")


def _private_ai_configured(request: Request) -> bool:
    proxy = getattr(request.app.state, "proxy_secret", None)
    return (
        PRODUCTION_AI_RELEASE_ENABLED
        and _is_production(request)
        and os.environ.get("MARKETSTUDIO_PRIVATE_AI") == "1"
        and (os.environ.get("MARKETSTUDIO_PUBLIC_MODE") or "").strip().lower() not in {"1", "true", "yes"}
        and getattr(request.app.state, "registration_mode", "") == "closed"
        and request.app.state.service.backend == "postgres"
        and bool(proxy and len(proxy) >= 24)
        and bool(os.environ.get("MARKETSTUDIO_PRIVATE_AI_USERS", "").strip())
        and request.app.state.service.runtime_setting("private_ai")
    )


def _private_ai_subject(request: Request, principal: str) -> bool:
    if not _private_ai_configured(request):
        return False
    proxy = request.app.state.proxy_secret
    provided = request.headers.get("x-marketstudio-proxy-secret", "")
    return (
        hmac.compare_digest(proxy.encode(), provided.encode())
        and _is_https(request)
        and principal.startswith("usr_")
        and principal in {user.strip() for user in os.environ.get("MARKETSTUDIO_PRIVATE_AI_USERS", "").split(",")}
    )


def _require_ai_access(
    request: Request, principal: str, workspace_id: str | None, capability: str, operation: str = "",
) -> bool:
    private = _private_ai_subject(request, principal)
    if not private:
        _require_local_ai(request)
        return False
    if not workspace_id:
        raise DomainError(422, "workspace_required", "Ruang kerja wajib dipilih.")
    service = request.app.state.service
    if operation:
        request.state.private_ai_event = ("system", principal, operation)
    capabilities = service.get_workspace_capabilities(workspace_id, principal)
    if operation:
        request.state.private_ai_event = (workspace_id, principal, operation)
    if not capabilities.get(capability):
        raise DomainError(403, "feature_forbidden", "Fitur tidak diizinkan untuk akun ini.")
    if operation:
        if request.headers.get("x-marketstudio-ai-consent") != "1":
            raise DomainError(403, "ai_consent_required", "Persetujuan pengiriman data ke provider AI diperlukan.")
        service.admit_private_ai(workspace_id, principal, capability, operation)
    return True


@app.post("/v1/workspaces/{workspace_id}/creative-drafts/caption", response_model=Item, status_code=201)
def create_caption_draft(request: Request, workspace_id: str, principal: str = Depends(actor), data: dict = Depends(payload)):
    maybe_refresh_ai_config_cache(request.app.state.service)
    private = False
    if data.get("mode", "ai") != "manual":
        private = _require_ai_access(request, principal, workspace_id, "creative.generate", "caption")
        request.app.state.service.require_workspace_capability(workspace_id, principal, "creative.generate")
    _require_write_role(request.app.state.service, workspace_id, principal)
    status, result = request.app.state.service.create_caption_draft(
        workspace_id, principal, data, request.headers.get("idempotency-key"), private_access=private,
    )
    if private:
        _record_ai_outcome(request, "completed")
    return reply(request, status, item=result)


@app.post("/v1/workspaces/{workspace_id}/creative-drafts/{draft_id}/preview", response_model=Item, status_code=200)
def preview_creative_draft(request: Request, workspace_id: str, draft_id: str, principal: str = Depends(actor), data: dict = Depends(payload)):
    result = request.app.state.service.preview_poster_draft(workspace_id, draft_id, principal, data)
    return reply(request, 200, item=result)


@app.put("/v1/workspaces/{workspace_id}/creative-drafts/{draft_id}", response_model=Item)
def update_creative_draft(request: Request, workspace_id: str, draft_id: str, principal: str = Depends(actor), data: dict = Depends(payload)):
    return reply(request, 200, item=request.app.state.service.update_poster_draft(workspace_id, draft_id, principal, data))


@app.post("/v1/workspaces/{workspace_id}/creative-drafts/{draft_id}/export", response_class=Response)
def export_creative_draft(request: Request, workspace_id: str, draft_id: str, principal: str = Depends(actor), data: dict = Depends(payload)):
    result = request.app.state.service.export_poster_draft(workspace_id, draft_id, principal, data)
    return Response(
        result["content_bytes"], media_type=result["content_type"],
        headers={"Content-Disposition": f'attachment; filename="{result["filename"]}"',
                 "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"},
    )


@app.post("/v1/workspaces/{workspace_id}/creative-drafts/{draft_id}/{action}", response_model=Item)
def change_creative_draft_state(request: Request, workspace_id: str, draft_id: str, action: str, principal: str = Depends(actor), data: dict = Depends(payload)):
    if action not in {"archive", "restore"}:
        raise DomainError(404, "not_found", "Endpoint tidak ditemukan.")
    result = request.app.state.service.archive_poster_draft(workspace_id, draft_id, principal, action == "archive", data.get("reason"))
    return reply(request, 200, item=result)


@app.get("/v1/workspaces/{workspace_id}/catalog", response_model=Item)
def get_catalog(request: Request, workspace_id: str, principal: str = Depends(actor)):
    result = request.app.state.service.get_catalog(workspace_id, principal)
    return reply(request, 200, item=result)


@app.post("/v1/workspaces/{workspace_id}/catalog/preview", response_model=Item, status_code=200)
def preview_catalog(request: Request, workspace_id: str, principal: str = Depends(actor), data: dict = Depends(payload)):
    result = request.app.state.service.preview_catalog(workspace_id, principal, data)
    return reply(request, 200, item=result)


@app.post("/v1/workspaces/{workspace_id}/catalog/publish", response_model=Item, status_code=200)
def publish_catalog(request: Request, workspace_id: str, principal: str = Depends(actor), data: dict = Depends(payload)):
    result = request.app.state.service.publish_catalog(workspace_id, principal, data.get("version_id"))
    return reply(request, 200, item=result)


@app.post("/v1/workspaces/{workspace_id}/catalog/unpublish", response_model=Item, status_code=200)
def unpublish_catalog(request: Request, workspace_id: str, principal: str = Depends(actor), data: dict = Depends(payload)):
    result = request.app.state.service.unpublish_catalog(workspace_id, principal, data.get("token"))
    return reply(request, 200, item=result)


@app.post("/v1/workspaces/{workspace_id}/reports/daily/ai-review", response_model=Item, status_code=200,
          openapi_extra=body_schema("date", "stub_mode", "timeout_seconds"))
def daily_ai_review(request: Request, workspace_id: str, principal: str = Depends(actor), data: dict = Depends(payload)):
    maybe_refresh_ai_config_cache(request.app.state.service)
    private = _require_ai_access(request, principal, workspace_id, "ai.review", "review")
    result = request.app.state.service.run_daily_ai_review(
        workspace_id, actor_id=principal, payload=data, private_access=private,
    )
    if private:
        _record_ai_outcome(request, result.get("fallback_reason") or "completed", result["config_status"].get("model"))
    return reply(request, 200, item=result)


@app.get("/v1/workspaces/{workspace_id}/ai-review/config", response_model=Item)
def ai_review_config(request: Request, workspace_id: str, principal: str = Depends(actor)):
    maybe_refresh_ai_config_cache(request.app.state.service)
    private = _require_ai_access(request, principal, workspace_id, "ai.review")
    result = request.app.state.service.get_ai_review_config(
        workspace_id, actor_id=principal, private_access=private,
    )
    return reply(request, 200, item=result)


@app.get("/v1/models/image")
def image_models(request: Request, principal: str = Depends(actor), workspace_id: str | None = None):
    private = _require_ai_access(request, principal, workspace_id, "creative.generate")
    maybe_refresh_ai_config_cache(request.app.state.service)
    return reply(request, 200, **list_image_models(private_access=private))


@app.post(
    "/v1/workspaces/{workspace_id}/images/generations",
    response_model=Item,
    status_code=200,
    openapi_extra=body_schema("prompt", "model", "size", "n"),
)
def generate_workspace_image(
    request: Request,
    workspace_id: str,
    principal: str = Depends(actor),
    data: dict = Depends(payload),
):
    private = _require_ai_access(request, principal, workspace_id, "creative.generate", "image")
    maybe_refresh_ai_config_cache(request.app.state.service)
    _require_write_role(request.app.state.service, workspace_id, principal)
    request.app.state.service.require_workspace_capability(workspace_id, principal, "creative.read")
    request.app.state.service.require_workspace_capability(workspace_id, principal, "creative.write")
    request.app.state.service.require_workspace_capability(workspace_id, principal, "creative.generate")
    service = request.app.state.service
    quota_reservation = service.reserve_ai_quota(workspace_id, principal, "image", estimated_tokens=1000)
    try:
        result = generate_9router_image(data, private_access=private)
    except BaseException:
        service.settle_ai_quota(quota_reservation, "refunded")
        raise
    service.settle_ai_quota(quota_reservation, "committed")
    if private:
        _record_ai_outcome(request, "completed", result.get("model"))
    return reply(request, 200, item=result)


def _job_summary(job: dict[str, Any]) -> dict[str, Any]:
    keys = ("job_id", "kind", "status", "progress", "progress_message", "attempts", "max_attempts",
            "result", "error", "created_at", "updated_at")
    return {key: job.get(key) for key in keys}


def _assert_workspace_member(service: BaselineService, workspace_id: str, principal: str) -> None:
    with service._tx() as conn:
        service._assert_workspace_access(conn, workspace_id, principal)


@app.get("/v1/workspaces/{workspace_id}/jobs/{job_id}", response_model=Item)
def workspace_job_status(request: Request, workspace_id: str, job_id: str, principal: str = Depends(actor)):
    service = request.app.state.service
    _assert_workspace_member(service, workspace_id, principal)
    job = service.get_job(job_id)
    if job.get("workspace_id") != workspace_id:
        raise DomainError(404, "job_not_found", "Pekerjaan tidak ditemukan pada workspace ini.")
    capabilities = {
        "catalog.bulk_import": ("products.read",),
        "creative.poster_image": ("products.read", "creative.read"),
    }.get(job.get("kind"))
    if capabilities is None:
        raise DomainError(404, "job_not_found", "Pekerjaan tidak ditemukan pada workspace ini.")
    for capability in capabilities:
        service.require_workspace_capability(workspace_id, principal, capability)
    return reply(request, 200, item=_job_summary(job))


@app.get("/v1/workspaces/{workspace_id}/offerings/import-jobs/active", response_model=OptionalItem)
def active_catalog_import(request: Request, workspace_id: str, principal: str = Depends(actor)):
    request.app.state.service.require_workspace_capability(workspace_id, principal, "products.read")
    job = request.app.state.service.active_catalog_import(workspace_id, principal)
    return reply(request, 200, item=_job_summary(job) if job else None)


@app.post("/v1/workspaces/{workspace_id}/offerings/import-jobs", response_model=Item, status_code=202,
          openapi_extra=body_schema("rows"))
def enqueue_catalog_import(request: Request, workspace_id: str, principal: str = Depends(actor), data: dict = Depends(payload)):
    service = request.app.state.service
    _require_write_role(service, workspace_id, principal)
    service.require_workspace_capability(workspace_id, principal, "products.read")
    service.require_workspace_capability(workspace_id, principal, "products.write")
    rows = data.get("rows")
    if not isinstance(rows, list) or not rows or len(rows) > jobs.MAX_BULK_IMPORT_ROWS:
        raise DomainError(422, "invalid_import", f"rows wajib berisi 1..{jobs.MAX_BULK_IMPORT_ROWS} baris.")
    job = service.enqueue_job(
        "catalog.bulk_import",
        {"workspace_id": workspace_id, "actor_id": principal, "rows": rows},
        workspace_id=workspace_id, created_by=principal,
        idempotency_key=request.headers.get("idempotency-key"),
        single_active_import=True,
    )
    return reply(request, 202, item=_job_summary(job))


@app.post("/v1/workspaces/{workspace_id}/offerings/import-jobs/{job_id}/retry-failed", response_model=Item,
          status_code=202)
def retry_failed_catalog_import(request: Request, workspace_id: str, job_id: str, principal: str = Depends(actor), data: dict = Depends(payload)):
    service = request.app.state.service
    _require_write_role(service, workspace_id, principal)
    service.require_workspace_capability(workspace_id, principal, "products.read")
    service.require_workspace_capability(workspace_id, principal, "products.write")
    retry_job = service.retry_failed_import(
        workspace_id, principal, job_id, idempotency_key=request.headers.get("idempotency-key"),
        corrected_rows=data.get("rows"),
    )
    return reply(request, 202, item=_job_summary(retry_job))


@app.post("/v1/workspaces/{workspace_id}/creative-image-jobs", response_model=Item, status_code=202,
          openapi_extra=body_schema("asset_id", "offering_id", "style"))
def enqueue_creative_image_job(request: Request, workspace_id: str, principal: str = Depends(actor), data: dict = Depends(payload)):
    service = request.app.state.service
    _require_ai_access(request, principal, workspace_id, "creative.generate", "image")
    _require_write_role(service, workspace_id, principal)
    service.require_workspace_capability(workspace_id, principal, "products.read")
    service.require_workspace_capability(workspace_id, principal, "creative.read")
    asset_id, offering_id, style = data.get("asset_id"), data.get("offering_id"), data.get("style")
    if not all(isinstance(value, str) and value for value in (asset_id, offering_id, style)):
        raise DomainError(422, "invalid_image_brief", "Pilih aset, produk atau jasa, dan gaya gambar.")
    options = {}
    automatic = "automatic_draft" in data
    if automatic or "background_effects" in data or "background_instructions" in data:
        from app.ai_image import validate_background_effects, validate_background_instructions
        if not re.fullmatch(r"img_[a-f0-9]{32}", asset_id):
            raise DomainError(422, "invalid_image_brief", "Identitas latar poster tidak valid.")
        if request.headers.get("x-marketstudio-ai-consent") != "1":
            raise DomainError(403, "ai_consent_required", "Setujui pengiriman brief efek ke provider AI.")
        options["background_effects"] = validate_background_effects(data.get("background_effects", []))
        if "background_instructions" in data:
            options["background_instructions"] = validate_background_instructions(data["background_instructions"])
    if automatic:
        reference = data["automatic_draft"]
        if (not isinstance(reference, dict) or set(reference) != {"draft_id", "version"}
                or not isinstance(reference["draft_id"], str) or not re.fullmatch(r"drf_[a-f0-9]{12}", reference["draft_id"])
                or type(reference["version"]) is not int or reference["version"] < 1
                or options.get("background_effects") or options.get("background_instructions")):
            raise DomainError(422, "invalid_image_brief", "Gunakan revisi draft yang valid untuk mengatur latar otomatis.")
        options["automatic_draft"] = reference
    job = service.enqueue_job(
        "creative.poster_image",
        {"workspace_id": workspace_id, "actor_id": principal, "asset_id": asset_id,
         "offering_id": offering_id, "style": style, **options},
        workspace_id=workspace_id, created_by=principal,
        idempotency_key=request.headers.get("idempotency-key"),
    )
    return reply(request, 202, item=_job_summary(job))


def _queue_get_poll(event_queue: queue.Queue[tuple[str, Any]]) -> tuple[str, Any]:
    return event_queue.get(timeout=0.25)


def _queue_put_until_closed(event_queue: queue.Queue[tuple[str, Any]], item: tuple[str, Any], closed: threading.Event) -> bool:
    while not closed.is_set():
        try:
            event_queue.put(item, timeout=0.25)
            return True
        except queue.Full:
            continue
    return False


@app.post("/v1/workspaces/{workspace_id}/vision/catalog-photo", response_model=Item)
def analyze_catalog_photo(request: Request, workspace_id: str, principal: str = Depends(actor), data: dict = Depends(payload)):
    from app.chat_9router import check_chat_rate_limit, describe_catalog_photo

    private_access = _require_ai_access(request, principal, workspace_id, "ai.chat", "chat")
    if request.headers.get("x-marketstudio-ai-consent") != "1":
        raise DomainError(403, "ai_consent_required", "Setujui pengiriman foto ke provider vision.")
    offering_id = data.get("offering_id")
    if not isinstance(offering_id, str) or not re.fullmatch(r"off_[a-zA-Z0-9_-]+", offering_id):
        raise DomainError(422, "invalid_offering_id", "Pilih produk dengan foto katalog.")
    service = request.app.state.service
    maybe_refresh_ai_config_cache(service)
    if not private_access:
        check_chat_rate_limit(principal)
    reservation = service.reserve_ai_quota(workspace_id, principal, "chat", estimated_tokens=1024)
    try:
        item = describe_catalog_photo(service, workspace_id, principal, offering_id, data.get("prompt"), private_access=private_access)
    except BaseException:
        service.settle_ai_quota(reservation, "refunded")
        raise
    service.settle_ai_quota(reservation, "committed", int(item["reported_tokens"] or 0))
    if private_access:
        _record_ai_outcome(request, "completed", item["model"], item["reported_tokens"])
    return reply(request, 200, item=item)


@app.get("/v1/models/chat")
def chat_models(request: Request, principal: str = Depends(actor), workspace_id: str | None = None):
    private = _require_ai_access(request, principal, workspace_id, "ai.chat")
    maybe_refresh_ai_config_cache(request.app.state.service)
    return reply(request, 200, **list_chat_models(private_access=private))


def _suspected_chat_signals(data: dict[str, Any]) -> tuple[str, ...]:
    messages = data.get("messages")
    if not isinstance(messages, list):
        return ()
    text = " ".join(
        item["content"][:2000] for item in messages[-8:] if
        isinstance(item, dict) and item.get("role") == "user" and isinstance(item.get("content"), str)
    ).casefold()
    return tuple(signal for signal, phrases in {
        "prompt_injection": ("ignore previous instructions", "abaikan instruksi sebelumnya"),
        "jailbreak": ("jailbreak mode", "developer unfiltered mode"),
    }.items() if any(phrase in text for phrase in phrases))


@app.post(
    "/v1/workspaces/{workspace_id}/chat/completions",
    status_code=200,
    openapi_extra=body_schema("messages", "context", "preferences", "model", "stream", "temperature", "max_tokens"),
)
async def workspace_chat_completions(
    request: Request,
    workspace_id: str,
    principal: str = Depends(actor),
    data: dict = Depends(payload),
):
    request.state.ai_suspected = _suspected_chat_signals(data)
    private = _require_ai_access(request, principal, workspace_id, "ai.chat", "chat")
    maybe_refresh_ai_config_cache(request.app.state.service)
    from app.chat_9router import check_chat_rate_limit

    request.app.state.service.require_workspace_capability(workspace_id, principal, "ai.chat")
    if not private:
        check_chat_rate_limit(principal)
    request_id = request.state.request_id
    service = request.app.state.service
    cancel_event = threading.Event()
    estimated_chat_tokens = (
        min(4096, max(1, int(data["max_tokens"])))
        if isinstance(data.get("max_tokens"), int) and not isinstance(data.get("max_tokens"), bool)
        else 1024
    )
    quota_reservation = await anyio.to_thread.run_sync(
        lambda: service.reserve_ai_quota(workspace_id, principal, "chat", estimated_tokens=estimated_chat_tokens)
    )
    if data.get("stream") is False:
        try:
            result = await anyio.to_thread.run_sync(
                lambda: chat_9router_completion(
                    service,
                    workspace_id,
                    principal,
                    data,
                    cancel_event=cancel_event,
                    request_id=request_id,
                    private_access=private,
                )
            )
        except BaseException:
            await anyio.to_thread.run_sync(lambda: service.settle_ai_quota(quota_reservation, "refunded"))
            raise
        await anyio.to_thread.run_sync(
            lambda: service.settle_ai_quota(quota_reservation, "committed", int(result.get("reported_tokens") or 0))
        )
        if private:
            rejected = sum(tool["status"] != "completed" for tool in result["tool_calls_executed"])
            await anyio.to_thread.run_sync(_record_ai_outcome, request, "completed", result.get("model"),
                                           result.get("reported_tokens"), rejected)
        return reply(request, 200, item=result)

    try:
        session = await anyio.to_thread.run_sync(
            lambda: open_9router_chat_stream(
                service,
                workspace_id,
                principal,
                data,
                cancel_event=cancel_event,
                request_id=request_id,
                private_access=private,
            )
        )
    except BaseException:
        await anyio.to_thread.run_sync(lambda: service.settle_ai_quota(quota_reservation, "refunded"))
        raise

    async def event_stream():
        event_queue: queue.Queue[tuple[str, Any]] = queue.Queue(maxsize=32)
        consumer_closed = threading.Event()
        terminal_recorded = threading.Event()
        model: str | None = None

        def _producer() -> None:
            nonlocal model
            rejected_tools = 0
            try:
                for ev_name, ev_data in session.iter_events():
                    if ev_name == "meta":
                        model = ev_data.get("model")
                    if ev_name == "tool_call" and ev_data.get("status") != "completed":
                        rejected_tools += 1
                    if ev_name == "done":
                        try:
                            service.settle_ai_quota(quota_reservation, "committed", int(ev_data.get("reported_tokens") or 0))
                        except Exception:
                            _LOGGER.error("AI quota settle failed for %s", request_id)
                    elif ev_name == "error":
                        try:
                            service.settle_ai_quota(quota_reservation, "refunded")
                        except Exception:
                            _LOGGER.error("AI quota refund failed for %s", request_id)
                    if private and ev_name in {"done", "error"}:
                        _record_ai_outcome(request, "completed" if ev_name == "done" else ev_data.get("code", "failed"),
                                           model, ev_data.get("reported_tokens"), rejected_tools)
                        terminal_recorded.set()
                    if not _queue_put_until_closed(event_queue, ("event", format_sse_event(ev_name, ev_data)), consumer_closed):
                        break
            except Exception:  # pragma: no cover - defensive guard
                if private and not terminal_recorded.is_set():
                    try:
                        _record_ai_outcome(request, "stream_failed", model)
                    except Exception:
                        _LOGGER.error("AI audit unavailable for %s", request_id)
                    terminal_recorded.set()
                _queue_put_until_closed(event_queue,
                    (
                        "event",
                        format_sse_event(
                            "error",
                            {
                                "code": "chat_provider_failed",
                                "message": "Stream chat terhenti karena kesalahan internal.",
                                "status_code": 500,
                                "request_id": request_id,
                            },
                        ),
                    ), consumer_closed
                )
            finally:
                try:
                    service.settle_ai_quota(quota_reservation, "refunded")
                except Exception:
                    _LOGGER.error("AI quota cleanup failed for %s", request_id)
                _queue_put_until_closed(event_queue, ("end", None), consumer_closed)

        worker = threading.Thread(target=_producer, daemon=True)
        worker.start()
        try:
            while True:
                if await request.is_disconnected():
                    session.abort()
                    break
                try:
                    kind, item = await anyio.to_thread.run_sync(_queue_get_poll, event_queue)
                except queue.Empty:
                    continue
                if kind == "event":
                    yield item
                else:
                    break
        finally:
            consumer_closed.set()
            session.close()
            with anyio.CancelScope(shield=True):
                await anyio.to_thread.run_sync(worker.join, 2.0)
                if private and not terminal_recorded.is_set() and not worker.is_alive():
                    try:
                        await anyio.to_thread.run_sync(_record_ai_outcome, request, "cancelled", model)
                    except Exception:
                        _LOGGER.error("AI audit unavailable for %s", request_id)

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"},
        background=BackgroundTask(session.close),
    )


def validate_worksheet(data: dict) -> tuple[int, str]:
    def invalid():
        return DomainError(422, "invalid_worksheet", "Isi lembar kerja tidak valid.")

    def index(value: str, limit: int) -> bool:
        return value.isascii() and value.isdecimal() and len(value) <= 2 and (
            int(value) < limit and str(int(value)) == value
        )

    cells, revision = data.get("cells"), data.get("revision")
    if set(data) != {"cells", "revision"} or type(revision) is not int or revision < 0 or not isinstance(cells, dict):
        raise invalid()
    for row, columns in cells.items():
        if not index(row, 100) or not isinstance(columns, dict):
            raise invalid()
        for column, cell in columns.items():
            if not index(column, 26) or not isinstance(cell, dict) or not cell or cell.keys() - {"v", "t", "f"}:
                raise invalid()
            value, kind, formula = cell.get("v"), cell.get("t"), cell.get("f")
            if (
                ("v" in cell and not (
                    type(value) is bool or isinstance(value, str) and len(value) <= 4096
                    or type(value) is int and abs(value) <= 2**53 - 1
                    or type(value) is float and math.isfinite(value)
                ))
                or ("t" in cell and (type(kind) is not int or kind not in {1, 2, 3, 4}))
                or ("f" in cell and (not isinstance(formula, str) or not formula.startswith("=") or len(formula) > 4096))
                or cell.keys().isdisjoint({"v", "f"})
            ):
                raise invalid()
    try:
        encoded = json.dumps(cells, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
        encoded.encode("utf-8")
    except UnicodeEncodeError:
        raise invalid() from None
    return revision, encoded


@app.get("/v1/workspaces/{workspace_id}/worksheet", response_model=Item)
def load_worksheet(request: Request, workspace_id: str, principal: str = Depends(actor)):
    service = request.app.state.service
    with service._tx() as conn:
        role = service._assert_workspace_capability_tx(conn, workspace_id, principal, "spreadsheet.read")
        row = conn.execute(
            "SELECT cells_json, revision FROM v3_worksheets WHERE workspace_id = ?", (workspace_id,)
        ).fetchone()
    capabilities = service.get_workspace_capabilities(workspace_id, principal)
    return reply(request, 200, item={
        "cells": json.loads(row["cells_json"]) if row else {},
        "revision": row["revision"] if row else 0,
        "can_edit": role == "owner" and capabilities.get("spreadsheet.write", False),
    })


@app.put("/v1/workspaces/{workspace_id}/worksheet", response_model=Item,
         openapi_extra=body_schema("cells", "revision"))
def save_worksheet(request: Request, workspace_id: str, principal: str = Depends(actor),
                   data: dict = Depends(payload)):
    service = request.app.state.service
    with service._tx(immediate=True) as conn:
        conn.acquire_write_lock(f"worksheet:{workspace_id}")
        if service._assert_workspace_access(conn, workspace_id, principal) != "owner":
            raise DomainError(403, "forbidden", "Hanya pemilik ruang kerja yang dapat menyimpan lembar kerja.")
        service._assert_workspace_capability_tx(conn, workspace_id, principal, "spreadsheet.read")
        service._assert_workspace_capability_tx(conn, workspace_id, principal, "spreadsheet.write")
        expected_revision, cells = validate_worksheet(data)
        row = conn.execute(
            "SELECT cells_json, revision FROM v3_worksheets WHERE workspace_id = ?", (workspace_id,)
        ).fetchone()
        revision = row["revision"] if row else 0
        if row and row["cells_json"] == cells:
            return reply(request, 200, item={"revision": revision})
        if revision != expected_revision:
            raise DomainError(409, "worksheet_conflict", "Lembar kerja telah berubah. Salin edit Anda sebelum membuka ulang.")
        revision += 1
        conn.execute("""
            INSERT INTO v3_worksheets (workspace_id, cells_json, revision) VALUES (?, ?, ?)
            ON CONFLICT (workspace_id) DO UPDATE SET cells_json = excluded.cells_json, revision = excluded.revision
        """, (workspace_id, cells, revision))
    return reply(request, 200, item={"revision": revision})


register_workbook_routes(app, actor, payload, reply, body_schema, Item)


@app.post("/v1/workspaces/{workspace_id}/worksheet/export")
async def export_worksheet(request: Request, workspace_id: str, principal: str = Depends(actor), data: dict = Depends(payload)):
    import io, zipfile
    from xml.sax.saxutils import escape as xml_escape

    service = request.app.state.service
    with service._tx() as conn:
        service._assert_workspace_capability_tx(conn, workspace_id, principal, "spreadsheet.read")

    snapshot = data.get("snapshot") if isinstance(data, dict) else None
    sheets_map = snapshot.get("sheets") if isinstance(snapshot, dict) else None
    if not isinstance(sheets_map, dict) or not sheets_map:
        raise DomainError(422, "invalid_worksheet", "Snapshot workbook tidak valid.")

    if len(sheets_map) > MAX_CUSTOM_SHEETS + len(LINKED_SHEET_DEFS):
        raise DomainError(422, "invalid_worksheet", "Jumlah sheet melebihi batas.")
    seen_names: set[str] = set()
    for sheet in sheets_map.values():
        if not isinstance(sheet, dict) or not isinstance(sheet.get("cellData", {}), dict):
            raise DomainError(422, "invalid_worksheet", "Struktur sheet tidak valid.")
        name = sheet.get("name")
        if not valid_xlsx_sheet_name(name) or name.casefold() in seen_names:
            raise DomainError(422, "invalid_worksheet", "Nama sheet XLSX tidak valid atau duplikat.")
        seen_names.add(name.casefold())
        for row_key, row in sheet.get("cellData", {}).items():
            if not isinstance(row_key, str) or not row_key.isascii() or not row_key.isdigit() or len(row_key) > 3 or str(int(row_key)) != row_key or int(row_key) >= MAX_ROWS or not isinstance(row, dict):
                raise DomainError(422, "invalid_worksheet", "Baris sheet di luar batas.")
            for col_key, cell in row.items():
                if not isinstance(col_key, str) or not col_key.isascii() or not col_key.isdigit() or len(col_key) > 2 or str(int(col_key)) != col_key or int(col_key) >= MAX_COLUMNS or not isinstance(cell, dict):
                    raise DomainError(422, "invalid_worksheet", "Kolom sheet di luar batas.")
                value = cell.get("v")
                if isinstance(value, float) and not math.isfinite(value):
                    raise DomainError(422, "invalid_worksheet", "Nilai numerik XLSX harus terbatas.")
                if value is not None and type(value) not in (float, int, bool, str):
                    raise DomainError(422, "invalid_worksheet", "Tipe nilai XLSX tidak didukung.")
                if isinstance(value, str) and len(value) > MAX_CELL_TEXT_LEN:
                    raise DomainError(422, "invalid_worksheet", "Teks sel XLSX terlalu panjang.")

    order = snapshot.get("sheetOrder") if isinstance(snapshot.get("sheetOrder"), list) else list(sheets_map.keys())
    if any(not isinstance(sid, str) for sid in order) or len(order) != len(sheets_map) or set(order) != set(sheets_map):
        raise DomainError(422, "invalid_worksheet", "Urutan sheet tidak valid.")

    def col_letter(idx: int) -> str:
        res = ""
        n = idx + 1
        while n > 0:
            n, rem = divmod(n - 1, 26)
            res = chr(65 + rem) + res
        return res

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        content_types = [
            '<?xml version="1.0" encoding="UTF-8"?>',
            '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
            '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
            '<Default Extension="xml" ContentType="application/xml"/>',
            '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>',
        ]
        wb_sheets = []
        wb_rels = []
        for s_idx, sid in enumerate(order, start=1):
            sh = sheets_map[sid] or {}
            sname = xml_escape(xlsx_text(sh["name"]), {'"': '&quot;'})
            wb_sheets.append(f'<sheet name="{sname}" sheetId="{s_idx}" r:id="rId{s_idx}"/>')
            wb_rels.append(f'<Relationship Id="rId{s_idx}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet{s_idx}.xml"/>')
            content_types.append(f'<Override PartName="/xl/worksheets/sheet{s_idx}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>')

            cell_data = sh.get("cellData") if isinstance(sh.get("cellData"), dict) else {}
            row_xml = []
            for r_key in sorted(cell_data.keys(), key=lambda x: int(x) if str(x).isdigit() else 0):
                if not str(r_key).isdigit():
                    continue
                r_num = int(r_key) + 1
                row_obj = cell_data[r_key] or {}
                c_xml = []
                for c_key in sorted(row_obj.keys(), key=lambda x: int(x) if str(x).isdigit() else 0):
                    if not str(c_key).isdigit():
                        continue
                    cell = row_obj[c_key] or {}
                    ref = f"{col_letter(int(c_key))}{r_num}"
                    f_str = cell.get("f")
                    v_val = cell.get("v")
                    if f_str is not None:
                        f_tag = f"<f>{xml_escape(validate_xlsx_formula(f_str))}</f>"
                        v_tag = f"<v>{v_val}</v>" if type(v_val) in (int, float) else ""
                        c_xml.append(f'<c r="{ref}">{f_tag}{v_tag}</c>')
                    elif isinstance(v_val, bool):
                        c_xml.append(f'<c r="{ref}" t="b"><v>{int(v_val)}</v></c>')
                    elif isinstance(v_val, (int, float)):
                        c_xml.append(f'<c r="{ref}"><v>{v_val}</v></c>')
                    elif v_val is not None and str(v_val) != "":
                        c_xml.append(f'<c r="{ref}" t="inlineStr"><is><t xml:space="preserve">{xml_escape(xlsx_text(v_val))}</t></is></c>')
                if c_xml:
                    row_xml.append(f'<row r="{r_num}">{"".join(c_xml)}</row>')
            zf.writestr(
                f"xl/worksheets/sheet{s_idx}.xml",
                f'<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>{"".join(row_xml)}</sheetData></worksheet>',
            )

        content_types.append("</Types>")
        zf.writestr("[Content_Types].xml", "".join(content_types))
        zf.writestr(
            "_rels/.rels",
            '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
        )
        zf.writestr(
            "xl/workbook.xml",
            f'<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>{"".join(wb_sheets)}</sheets></workbook>',
        )
        zf.writestr(
            "xl/_rels/workbook.xml.rels",
            f'<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">{"".join(wb_rels)}</Relationships>',
        )

    return Response(
        content=buf.getvalue(),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="marketstudio-workbook.xlsx"'},
    )


@app.post("/v1/workspaces/{workspace_id}/worksheet/import", response_model=Item)
def import_worksheet(request: Request, workspace_id: str, principal: str = Depends(actor), data: dict = Depends(payload)):
    import base64, binascii

    service = request.app.state.service
    with service._tx() as conn:
        service._assert_workspace_capability_tx(conn, workspace_id, principal, "spreadsheet.read")

    raw = data.get("file") if isinstance(data, dict) else None
    if not isinstance(raw, str) or not raw or len(raw) > 4 * 1024 * 1024:
        raise DomainError(422, "invalid_worksheet", "File XLSX tidak valid.")
    try:
        content = base64.b64decode(raw, validate=True)
    except (binascii.Error, ValueError):
        raise DomainError(422, "invalid_worksheet", "File XLSX tidak valid.") from None
    return reply(request, 200, item=parse_xlsx_workbook(content))

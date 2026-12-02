"""Private FastAPI transport for the MarketStudio V3 transaction slice."""
import json
import math
import os
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs
from uuid import uuid4
from zoneinfo import ZoneInfo

from fastapi import Depends, FastAPI, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from starlette.exceptions import HTTPException

from app.db import init_db
from app.domain import DomainError
from app.service import BaselineService, SYNTHETIC_PRINCIPALS


class Item(BaseModel):
    item: dict[str, Any]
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
        if key.startswith("MARKETSTUDIO_") and any(flag in key for flag in ("STUB", "BOOTSTRAP", "DATABASE_URL")):
            raise RuntimeError(f"Unsupported V3 setting: {key}")
    db = Path(os.environ["MARKETSTUDIO_V3_SQLITE"]).expanduser().resolve()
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
    return db, identities


@asynccontextmanager
async def lifespan(app: FastAPI):
    db, identities = local_settings()
    service = BaselineService(str(db), backend="sqlite", session_principals=identities)
    init_db(service.db_config)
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
                sector TEXT NOT NULL DEFAULT 'F&B / Kuliner',
                has_production INTEGER NOT NULL DEFAULT 0,
                tracks_inventory INTEGER NOT NULL DEFAULT 1,
                uses_raw_materials INTEGER NOT NULL DEFAULT 0,
                tracks_expiry INTEGER NOT NULL DEFAULT 0,
                updated_at TEXT NOT NULL
            )
        """)
        conn.execute("""
            CREATE TABLE IF NOT EXISTS v3_offering_metadata (
                offering_id TEXT PRIMARY KEY REFERENCES offerings(offering_id) ON DELETE CASCADE,
                workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
                min_stock_alert TEXT NOT NULL DEFAULT '5',
                category_tag TEXT NOT NULL DEFAULT 'Umum'
            )
        """)
        conn.execute("""
            CREATE TABLE IF NOT EXISTS v3_batch_metadata (
                batch_id TEXT PRIMARY KEY REFERENCES inventory_batches(batch_id) ON DELETE CASCADE,
                workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
                expiry_date TEXT,
                batch_code TEXT NOT NULL DEFAULT ''
            )
        """)
        conn.execute("""
            CREATE TABLE IF NOT EXISTS v3_social_campaigns (
                campaign_id TEXT PRIMARY KEY,
                workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
                offering_id TEXT,
                title TEXT NOT NULL,
                channel TEXT NOT NULL,
                goal TEXT NOT NULL,
                caption TEXT NOT NULL,
                aspect_ratio TEXT NOT NULL DEFAULT '1:1',
                status TEXT NOT NULL DEFAULT 'draft',
                created_at TEXT NOT NULL
            )
        """)
    app.state.service = service
    app.state.identities = frozenset(identities)
    try:
        yield
    finally:
        service.close()


app = FastAPI(
    title="MarketStudio V3",
    lifespan=lifespan,
    redirect_slashes=False,
    responses={422: {"model": Error}, 401: {"model": Error}, 403: {"model": Error}, 409: {"model": Error}},
)


@app.middleware("http")
async def request_metadata(request: Request, call_next):
    request.state.request_id = f"req_{uuid4().hex[:10]}"
    response = await call_next(request)
    response.headers["Cache-Control"] = "no-store"
    return response


@app.exception_handler(DomainError)
async def domain_error(request: Request, exc: DomainError):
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


def actor(request: Request):
    auth = request.headers.get("authorization", "")
    token = auth[7:].strip() if auth.startswith("Bearer ") else request.headers.get("x-session-token")
    principal = request.app.state.service.resolve_session(token)
    # Principal is valid if it's in configured local dev identities or is a registered user
    if principal in request.app.state.identities or principal.startswith("usr_"):
        return principal
    raise DomainError(401, "unauthenticated", "Session tidak valid atau telah dicabut.")



def reply(request: Request, status: int, **data):
    return JSONResponse({**data, "request_id": request.state.request_id}, status_code=status)


def body_schema(*fields: str):
    return {"requestBody": {"content": {"application/json": {"schema": {
        "type": "object", "description": "Validasi domain mempertahankan kontrak baseline.",
        "properties": {field: {} for field in fields},
    }}}}}


@app.get("/health")
def health():
    return {"status": "ok", "service": "marketstudio-v3", "db_backend": "sqlite"}


@app.post("/v1/sessions", response_model=Item, status_code=201, openapi_extra=body_schema("actor_id", "passcode"))
def create_session(request: Request, data: dict = Depends(payload)):
    result = request.app.state.service.create_session(data.get("actor_id", ""), data.get("passcode", ""))
    return reply(request, 201, item=result)


@app.post("/v1/auth/register", response_model=Item, status_code=201, openapi_extra=body_schema("full_name", "npwp", "email", "password"))
def auth_register(request: Request, data: dict = Depends(payload)):
    result = request.app.state.service.register_user(data)
    return reply(request, 201, item=result)


@app.post("/v1/auth/verify-email", response_model=Item, status_code=200, openapi_extra=body_schema("token"))
def auth_verify_email(request: Request, data: dict = Depends(payload)):
    result = request.app.state.service.verify_email(data.get("token", ""))
    return reply(request, 200, item=result)


@app.post("/v1/auth/login", response_model=Item, status_code=200, openapi_extra=body_schema("email", "password"))
def auth_login(request: Request, data: dict = Depends(payload)):
    result = request.app.state.service.login_user(data)
    return reply(request, 200, item=result)


@app.post("/v1/auth/logout", response_model=Item, status_code=200)
def auth_logout(request: Request):
    auth = request.headers.get("authorization", "")
    token = auth[7:].strip() if auth.startswith("Bearer ") else request.headers.get("x-session-token", "")
    request.app.state.service.revoke_session(token)
    return reply(request, 200, item={"message": "Sesi berhasil ditutup."})


@app.post("/v1/auth/forgot-password", response_model=Item, status_code=200, openapi_extra=body_schema("email"))
def auth_forgot_password(request: Request, data: dict = Depends(payload)):
    result = request.app.state.service.request_password_reset(data)
    return reply(request, 200, item=result)


@app.post("/v1/auth/reset-password", response_model=Item, status_code=200, openapi_extra=body_schema("token", "new_password"))
def auth_reset_password(request: Request, data: dict = Depends(payload)):
    result = request.app.state.service.reset_password(data)
    return reply(request, 200, item=result)


@app.get("/v1/auth/me", response_model=Item)
def auth_me(request: Request, principal: str = Depends(actor)):
    result = request.app.state.service.get_current_user_profile(principal)
    return reply(request, 200, item=result)


def _default_profile_for_workspace(business_type: str, sector: str = "F&B / Kuliner") -> dict[str, Any]:
    is_service = business_type in ("service", "umkm_service")
    is_hybrid = business_type in ("hybrid", "umkm_hybrid")
    return {
        "sector": sector,
        "has_production": is_hybrid,
        "tracks_inventory": not is_service,
        "uses_raw_materials": is_hybrid,
        "tracks_expiry": not is_service and ("f&b" in sector.lower() or "kuliner" in sector.lower() or "pangan" in sector.lower()),
    }


def _save_workspace_profile(service: BaselineService, workspace_id: str, business_type: str, raw_profile: Any, sector_fallback: str = "F&B / Kuliner") -> dict[str, Any]:
    defaults = _default_profile_for_workspace(business_type, sector_fallback)
    p = raw_profile if isinstance(raw_profile, dict) else {}
    sector = str(p.get("sector") or defaults["sector"]).strip()[:80] or defaults["sector"]
    has_production = bool(p["has_production"]) if "has_production" in p else defaults["has_production"]
    tracks_inventory = bool(p["tracks_inventory"]) if "tracks_inventory" in p else defaults["tracks_inventory"]
    uses_raw_materials = bool(p["uses_raw_materials"]) if "uses_raw_materials" in p else defaults["uses_raw_materials"]
    tracks_expiry = bool(p["tracks_expiry"]) if "tracks_expiry" in p else defaults["tracks_expiry"]
    if not tracks_inventory:
        tracks_expiry = False
    now = datetime.now(timezone.utc).isoformat()
    with service._tx(immediate=True) as conn:
        conn.execute(
            """
            INSERT INTO v3_workspace_profiles (workspace_id, sector, has_production, tracks_inventory, uses_raw_materials, tracks_expiry, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT (workspace_id) DO UPDATE SET
                sector = excluded.sector,
                has_production = excluded.has_production,
                tracks_inventory = excluded.tracks_inventory,
                uses_raw_materials = excluded.uses_raw_materials,
                tracks_expiry = excluded.tracks_expiry,
                updated_at = excluded.updated_at
            """,
            (workspace_id, sector, int(has_production), int(tracks_inventory), int(uses_raw_materials), int(tracks_expiry), now),
        )
    return {
        "workspace_id": workspace_id,
        "sector": sector,
        "has_production": has_production,
        "tracks_inventory": tracks_inventory,
        "uses_raw_materials": uses_raw_materials,
        "tracks_expiry": tracks_expiry,
        "updated_at": now,
    }


@app.post("/v1/auth/onboarding", response_model=Item, status_code=201, openapi_extra=body_schema("business_name", "business_category", "business_type", "country", "currency"))
def auth_onboarding(request: Request, principal: str = Depends(actor), data: dict = Depends(payload)):
    raw_profile = data.pop("profile", None)
    result = request.app.state.service.complete_business_onboarding(principal, data)
    profile = _save_workspace_profile(
        request.app.state.service,
        result["workspace_id"],
        result["business_type"],
        raw_profile,
        sector_fallback=result.get("business_category", "F&B / Kuliner"),
    )
    result["profile"] = profile
    return reply(request, 201, item=result)


@app.get("/v1/workspaces", response_model=Items)
def workspaces(request: Request, principal: str = Depends(actor)):
    return reply(request, 200, items=request.app.state.service.list_workspaces(principal))


@app.post("/v1/workspaces", response_model=Item, status_code=201, openapi_extra=body_schema("name", "business_type", "timezone"))
def create_workspace(request: Request, principal: str = Depends(actor), data: dict = Depends(payload)):
    raw_profile = data.pop("profile", None)
    status, result = request.app.state.service.create_workspace(data, request.headers.get("idempotency-key"), principal)
    if status == 201 or raw_profile is not None:
        result["profile"] = _save_workspace_profile(
            request.app.state.service,
            result["workspace_id"],
            result["business_type"],
            raw_profile,
        )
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
    return write(request, "create_offering", workspace_id, principal, data)


@app.post("/v1/workspaces/{workspace_id}/purchases", response_model=Item, status_code=201,
          openapi_extra=body_schema("offering_id", "qty", "total_cost_idr", "payment_method", "occurred_at"))
def create_purchase(request: Request, workspace_id: str, principal: str = Depends(actor), data: dict = Depends(payload)):
    expiry_raw = data.pop("expiry_date", None)
    batch_code_raw = data.pop("batch_code", None)
    expiry_date: str | None = None
    if isinstance(expiry_raw, str) and expiry_raw.strip():
        try:
            datetime.strptime(expiry_raw.strip(), "%Y-%m-%d")
            expiry_date = expiry_raw.strip()
        except ValueError as exc:
            raise DomainError(422, "validation_error", "Tanggal kedaluwarsa harus berformat YYYY-MM-DD.", {"expiry_date": "Format YYYY-MM-DD."}) from exc
    batch_code = str(batch_code_raw).strip()[:40] if isinstance(batch_code_raw, str) else ""
    service = request.app.state.service
    status, result = service.create_purchase(workspace_id, principal, data, request.headers.get("idempotency-key"), actor=principal)
    if (expiry_date or batch_code) and result.get("batch_id"):
        with service._tx(immediate=True) as conn:
            conn.execute(
                """
                INSERT INTO v3_batch_metadata (batch_id, workspace_id, expiry_date, batch_code)
                VALUES (?, ?, ?, ?)
                ON CONFLICT (batch_id) DO UPDATE SET expiry_date = excluded.expiry_date, batch_code = excluded.batch_code
                """,
                (result["batch_id"], workspace_id, expiry_date, batch_code),
            )
    result["expiry_date"] = expiry_date
    result["batch_code"] = batch_code
    return reply(request, status, item=result)


@app.post("/v1/workspaces/{workspace_id}/sales", response_model=Item, status_code=201,
          openapi_extra=body_schema("lines", "payment_method", "occurred_at"))
def create_sale(request: Request, workspace_id: str, principal: str = Depends(actor), data: dict = Depends(payload)):
    return write(request, "create_sale", workspace_id, principal, data)


@app.get("/v1/workspaces/{workspace_id}/reports/daily", response_model=Report)
def daily_report(request: Request, workspace_id: str, principal: str = Depends(actor)):
    date = parse_qs(request.url.query).get("date", [None])[0]
    result = request.app.state.service.get_daily_report(workspace_id, principal, date_str=date)
    return reply(request, 200, report=result)


@app.post("/v1/workspaces/{workspace_id}/reports/daily/ai-review", response_model=Item, status_code=200,
          openapi_extra=body_schema("date", "stub_mode", "timeout_seconds"))
def daily_ai_review(request: Request, workspace_id: str, principal: str = Depends(actor), data: dict = Depends(payload)):
    result = request.app.state.service.run_daily_ai_review(
        workspace_id, actor_id=principal, payload=data
    )
    return reply(request, 200, item=result)


@app.get("/v1/workspaces/{workspace_id}/ai-review/config", response_model=Item)
def ai_review_config(request: Request, workspace_id: str, principal: str = Depends(actor)):
    result = request.app.state.service.get_ai_review_config(
        workspace_id, actor_id=principal
    )
    return reply(request, 200, item=result)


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
        role = service._assert_workspace_access(conn, workspace_id, principal)
        row = conn.execute(
            "SELECT cells_json, revision FROM v3_worksheets WHERE workspace_id = ?", (workspace_id,)
        ).fetchone()
    return reply(request, 200, item={
        "cells": json.loads(row["cells_json"]) if row else {},
        "revision": row["revision"] if row else 0,
        "can_edit": role == "owner",
    })


@app.put("/v1/workspaces/{workspace_id}/worksheet", response_model=Item,
         openapi_extra=body_schema("cells", "revision"))
def save_worksheet(request: Request, workspace_id: str, principal: str = Depends(actor),
                   data: dict = Depends(payload)):
    service = request.app.state.service
    with service._tx(immediate=True) as conn:
        if service._assert_workspace_access(conn, workspace_id, principal) != "owner":
            raise DomainError(403, "forbidden", "Hanya pemilik ruang kerja yang dapat menyimpan lembar kerja.")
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


@app.get("/v1/workspaces/{workspace_id}/profile", response_model=Item)
def get_workspace_profile(request: Request, workspace_id: str, principal: str = Depends(actor)):
    service = request.app.state.service
    with service._tx() as conn:
        service._assert_workspace_access(conn, workspace_id, principal)
        ws = conn.execute("SELECT business_type FROM workspaces WHERE workspace_id = ?", (workspace_id,)).fetchone()
        row = conn.execute("SELECT * FROM v3_workspace_profiles WHERE workspace_id = ?", (workspace_id,)).fetchone()
    if row:
        item = {
            "workspace_id": workspace_id,
            "sector": row["sector"],
            "has_production": bool(row["has_production"]),
            "tracks_inventory": bool(row["tracks_inventory"]),
            "uses_raw_materials": bool(row["uses_raw_materials"]),
            "tracks_expiry": bool(row["tracks_expiry"]),
            "updated_at": row["updated_at"],
        }
    else:
        defaults = _default_profile_for_workspace(ws["business_type"] if ws else "umkm_hybrid")
        item = {"workspace_id": workspace_id, **defaults, "updated_at": None}
    return reply(request, 200, item=item)


@app.put("/v1/workspaces/{workspace_id}/profile", response_model=Item)
def update_workspace_profile(request: Request, workspace_id: str, principal: str = Depends(actor), data: dict = Depends(payload)):
    service = request.app.state.service
    with service._tx() as conn:
        role = service._assert_workspace_access(conn, workspace_id, principal)
        if role != "owner":
            raise DomainError(403, "forbidden", "Hanya pemilik usaha yang dapat mengubah profil kapabilitas.")
        ws = conn.execute("SELECT business_type FROM workspaces WHERE workspace_id = ?", (workspace_id,)).fetchone()
    item = _save_workspace_profile(service, workspace_id, ws["business_type"] if ws else "umkm_hybrid", data)
    return reply(request, 200, item=item)


@app.get("/v1/workspaces/{workspace_id}/reports/range", response_model=Report)
def range_report(request: Request, workspace_id: str, principal: str = Depends(actor)):
    service = request.app.state.service
    qs = parse_qs(request.url.query)
    raw_days = qs.get("days", ["7"])[0]
    raw_end = qs.get("end_date", [None])[0]
    try:
        days = max(1, min(90, int(raw_days)))
    except ValueError as exc:
        raise DomainError(422, "invalid_days", "Parameter days harus berupa angka 1..90.") from exc

    with service._tx() as conn:
        service._assert_workspace_access(conn, workspace_id, principal)
        ws = conn.execute("SELECT timezone FROM workspaces WHERE workspace_id = ?", (workspace_id,)).fetchone()
        ws_tz_name = ws["timezone"] if ws else "Asia/Jakarta"
        ws_tz = ZoneInfo(ws_tz_name)
        if raw_end:
            try:
                end_date = datetime.strptime(raw_end, "%Y-%m-%d").date()
            except ValueError as exc:
                raise DomainError(422, "invalid_date", "Format end_date harus YYYY-MM-DD.") from exc
        else:
            end_date = datetime.now(ws_tz).date()

        start_date = end_date - timedelta(days=days - 1)
        prev_start_date = start_date - timedelta(days=days)

        start_local = datetime(start_date.year, start_date.month, start_date.day, tzinfo=ws_tz)
        end_local = datetime(end_date.year, end_date.month, end_date.day, tzinfo=ws_tz) + timedelta(days=1)
        prev_start_local = datetime(prev_start_date.year, prev_start_date.month, prev_start_date.day, tzinfo=ws_tz)

        start_utc = start_local.astimezone(timezone.utc).isoformat()
        end_utc = end_local.astimezone(timezone.utc).isoformat()
        prev_start_utc = prev_start_local.astimezone(timezone.utc).isoformat()

        sales_rows = conn.execute(
            "SELECT * FROM sales WHERE workspace_id = ? AND occurred_at >= ? AND occurred_at < ? ORDER BY occurred_at ASC",
            (workspace_id, prev_start_utc, end_utc),
        ).fetchall()
        cash_rows = conn.execute(
            "SELECT * FROM cash_movements WHERE workspace_id = ? AND occurred_at >= ? AND occurred_at < ? ORDER BY occurred_at ASC",
            (workspace_id, prev_start_utc, end_utc),
        ).fetchall()

        series_map: dict[str, dict[str, Any]] = {}
        for i in range(days):
            d = start_date + timedelta(days=i)
            key = d.isoformat()
            series_map[key] = {
                "date": key,
                "label": d.strftime("%d %b"),
                "revenue_idr": 0,
                "cogs_idr": 0,
                "gross_profit_idr": 0,
                "has_open_cogs": False,
                "cash_in_idr": 0,
                "cash_out_idr": 0,
            }

        cur_rev = cur_cogs = prev_rev = prev_cogs = 0
        cur_open_cogs = prev_open_cogs = False
        cur_sale_ids: list[str] = []

        for s in sales_rows:
            occ_dt = datetime.fromisoformat(s["occurred_at"].replace("Z", "+00:00")).astimezone(ws_tz)
            d_str = occ_dt.date().isoformat()
            rev = int(s["total_revenue_idr"])
            is_open = s["cogs_status"] == "open"
            cogs_val = int(s["total_cogs_idr"] or 0)
            if occ_dt >= start_local:
                cur_rev += rev
                cur_sale_ids.append(s["sale_id"])
                if is_open:
                    cur_open_cogs = True
                else:
                    cur_cogs += cogs_val
                if d_str in series_map:
                    series_map[d_str]["revenue_idr"] += rev
                    if is_open:
                        series_map[d_str]["has_open_cogs"] = True
                    else:
                        series_map[d_str]["cogs_idr"] += cogs_val
            else:
                prev_rev += rev
                if is_open:
                    prev_open_cogs = True
                else:
                    prev_cogs += cogs_val

        cur_cash_in = cur_cash_out = prev_cash_in = prev_cash_out = 0
        for c in cash_rows:
            occ_dt = datetime.fromisoformat(c["occurred_at"].replace("Z", "+00:00")).astimezone(ws_tz)
            d_str = occ_dt.date().isoformat()
            amt = int(c["amount_idr"])
            is_in = c["direction"] == "in"
            if occ_dt >= start_local:
                if is_in:
                    cur_cash_in += amt
                    if d_str in series_map:
                        series_map[d_str]["cash_in_idr"] += amt
                else:
                    cur_cash_out += amt
                    if d_str in series_map:
                        series_map[d_str]["cash_out_idr"] += amt
            else:
                if is_in:
                    prev_cash_in += amt
                else:
                    prev_cash_out += amt

        daily_series = []
        for entry in series_map.values():
            gp = None if entry["has_open_cogs"] else entry["revenue_idr"] - entry["cogs_idr"]
            daily_series.append({
                "date": entry["date"],
                "label": entry["label"],
                "revenue_idr": entry["revenue_idr"],
                "cogs_idr": None if entry["has_open_cogs"] else entry["cogs_idr"],
                "gross_profit_idr": gp,
                "cash_in_idr": entry["cash_in_idr"],
                "cash_out_idr": entry["cash_out_idr"],
                "net_cash_flow_idr": entry["cash_in_idr"] - entry["cash_out_idr"],
            })

        top_offerings: list[dict[str, Any]] = []
        if cur_sale_ids:
            ph = ",".join("?" for _ in cur_sale_ids)
            top_rows = conn.execute(
                f"""
                SELECT l.offering_id, o.name, o.unit, o.offering_type, l.qty, l.revenue_idr
                FROM sale_lines l
                JOIN offerings o ON o.offering_id = l.offering_id
                WHERE l.workspace_id = ? AND l.sale_id IN ({ph})
                """,
                (workspace_id, *cur_sale_ids),
            ).fetchall()
            agg: dict[str, dict[str, Any]] = {}
            for r in top_rows:
                oid = r["offering_id"]
                if oid not in agg:
                    agg[oid] = {
                        "offering_id": oid,
                        "name": r["name"],
                        "unit": r["unit"],
                        "offering_type": r["offering_type"],
                        "qty_sold": Decimal("0"),
                        "revenue_idr": 0,
                    }
                agg[oid]["qty_sold"] += Decimal(r["qty"])
                agg[oid]["revenue_idr"] += int(r["revenue_idr"])
            top_offerings = sorted(
                [
                    {
                        **v,
                        "qty_sold": format(v["qty_sold"].normalize(), "f") if v["qty_sold"] != 0 else "0",
                    }
                    for v in agg.values()
                ],
                key=lambda x: x["revenue_idr"],
                reverse=True,
            )[:5]

        # Recent transactions (sales + purchases) in workspace up to end_utc
        recent_sales = conn.execute(
            """
            SELECT s.sale_id AS tx_id, 'sale' AS kind, s.total_revenue_idr AS amount_idr, s.occurred_at,
                   GROUP_CONCAT(o.name || ' (' || l.qty || ' ' || o.unit || ')', ', ') AS summary
            FROM sales s
            LEFT JOIN sale_lines l ON l.sale_id = s.sale_id
            LEFT JOIN offerings o ON o.offering_id = l.offering_id
            WHERE s.workspace_id = ? AND s.occurred_at < ?
            GROUP BY s.sale_id
            ORDER BY s.occurred_at DESC LIMIT 8
            """,
            (workspace_id, end_utc),
        ).fetchall()
        recent_purchases = conn.execute(
            """
            SELECT p.purchase_id AS tx_id, 'purchase' AS kind, p.total_cost_idr AS amount_idr, p.occurred_at,
                   o.name || ' (' || p.qty || ' ' || o.unit || ')' AS summary
            FROM purchases p
            LEFT JOIN offerings o ON o.offering_id = p.offering_id
            WHERE p.workspace_id = ? AND p.occurred_at < ?
            ORDER BY p.occurred_at DESC LIMIT 8
            """,
            (workspace_id, end_utc),
        ).fetchall()
        recent_transactions = sorted(
            [dict(r) for r in recent_sales] + [dict(r) for r in recent_purchases],
            key=lambda x: x["occurred_at"],
            reverse=True,
        )[:8]

        # Inventory health from offerings + pools + metadata + batch earliest expiry
        inv_rows = conn.execute(
            """
            SELECT o.offering_id, o.name, o.unit,
                   COALESCE(p.qty_on_hand, '0') AS qty_on_hand,
                   COALESCE(p.total_value_idr, 0) AS value_idr,
                   COALESCE(m.min_stock_alert, '5') AS min_stock_alert,
                   (SELECT MIN(bm.expiry_date)
                    FROM inventory_batches ib
                    JOIN v3_batch_metadata bm ON bm.batch_id = ib.batch_id
                    WHERE ib.workspace_id = o.workspace_id AND ib.offering_id = o.offering_id
                      AND CAST(ib.qty_remaining AS NUMERIC) > 0 AND bm.expiry_date IS NOT NULL
                   ) AS earliest_expiry
            FROM offerings o
            LEFT JOIN inventory_pools p ON p.workspace_id = o.workspace_id AND p.offering_id = o.offering_id
            LEFT JOIN v3_offering_metadata m ON m.offering_id = o.offering_id
            WHERE o.workspace_id = ? AND o.is_archived = FALSE AND o.requires_stock_movement = 1
            ORDER BY o.created_at ASC
            """,
            (workspace_id,),
        ).fetchall()
        today_str = datetime.now(ws_tz).date().isoformat()
        soon_str = (datetime.now(ws_tz).date() + timedelta(days=7)).isoformat()
        inventory_health = []
        total_inv_val = 0
        for r in inv_rows:
            qty_d = Decimal(r["qty_on_hand"])
            min_d = Decimal(r["min_stock_alert"])
            val = int(r["value_idr"])
            total_inv_val += val
            exp = r["earliest_expiry"]
            if qty_d <= 0:
                status_label = "habis"
            elif exp and exp <= today_str:
                status_label = "kedaluwarsa"
            elif exp and exp <= soon_str:
                status_label = "hampir_kedaluwarsa"
            elif qty_d <= (min_d / Decimal("2")):
                status_label = "hampir_habis"
            elif qty_d <= min_d:
                status_label = "menipis"
            else:
                status_label = "aman"
            inventory_health.append({
                "offering_id": r["offering_id"],
                "name": r["name"],
                "unit": r["unit"],
                "qty_remaining": format(qty_d.normalize(), "f") if qty_d != 0 else "0",
                "min_stock_alert": format(min_d.normalize(), "f"),
                "value_idr": val,
                "earliest_expiry": exp,
                "status": status_label,
            })

    cur_gp = None if cur_open_cogs else cur_rev - cur_cogs
    prev_gp = None if prev_open_cogs else prev_rev - prev_cogs
    cur_margin = round((cur_gp / cur_rev) * 100, 2) if cur_gp is not None and cur_rev > 0 else None
    prev_margin = round((prev_gp / prev_rev) * 100, 2) if prev_gp is not None and prev_rev > 0 else None

    return reply(request, 200, report={
        "workspace_id": workspace_id,
        "period": {
            "start_date": start_date.isoformat(),
            "end_date": end_date.isoformat(),
            "days": days,
            "timezone": ws_tz_name,
        },
        "revenue_idr": cur_rev,
        "cogs_idr": None if cur_open_cogs else cur_cogs,
        "gross_profit_idr": cur_gp,
        "margin_pct": cur_margin,
        "cash_in_idr": cur_cash_in,
        "cash_out_idr": cur_cash_out,
        "net_cash_flow_idr": cur_cash_in - cur_cash_out,
        "ending_inventory_value_idr": total_inv_val,
        "previous_period": {
            "revenue_idr": prev_rev,
            "gross_profit_idr": prev_gp,
            "margin_pct": prev_margin,
            "net_cash_flow_idr": prev_cash_in - prev_cash_out,
        },
        "daily_series": daily_series,
        "top_offerings": top_offerings,
        "recent_transactions": recent_transactions,
        "inventory_health": inventory_health,
    })


@app.get("/v1/workspaces/{workspace_id}/purchases", response_model=Items)
def list_purchases(request: Request, workspace_id: str, principal: str = Depends(actor)):
    service = request.app.state.service
    with service._tx() as conn:
        service._assert_workspace_access(conn, workspace_id, principal)
        rows = conn.execute(
            """
            SELECT p.*, o.name AS offering_name, o.unit,
                   ib.batch_id, ib.qty_remaining, bm.expiry_date, bm.batch_code
            FROM purchases p
            LEFT JOIN offerings o ON o.offering_id = p.offering_id
            LEFT JOIN inventory_batches ib ON ib.purchase_id = p.purchase_id
            LEFT JOIN v3_batch_metadata bm ON bm.batch_id = ib.batch_id
            WHERE p.workspace_id = ?
            ORDER BY p.occurred_at DESC
            LIMIT 100
            """,
            (workspace_id,),
        ).fetchall()
    return reply(request, 200, items=[dict(r) for r in rows])


@app.get("/v1/workspaces/{workspace_id}/sales", response_model=Items)
def list_sales(request: Request, workspace_id: str, principal: str = Depends(actor)):
    service = request.app.state.service
    with service._tx() as conn:
        service._assert_workspace_access(conn, workspace_id, principal)
        sales_rows = conn.execute(
            "SELECT * FROM sales WHERE workspace_id = ? ORDER BY occurred_at DESC LIMIT 100",
            (workspace_id,),
        ).fetchall()
        sale_ids = [r["sale_id"] for r in sales_rows]
        lines_by_sale: dict[str, list[dict[str, Any]]] = {}
        if sale_ids:
            ph = ",".join("?" for _ in sale_ids)
            line_rows = conn.execute(
                f"""
                SELECT l.*, o.name AS offering_name, o.unit
                FROM sale_lines l
                LEFT JOIN offerings o ON o.offering_id = l.offering_id
                WHERE l.workspace_id = ? AND l.sale_id IN ({ph})
                ORDER BY l.line_id ASC
                """,
                (workspace_id, *sale_ids),
            ).fetchall()
            for lr in line_rows:
                lines_by_sale.setdefault(lr["sale_id"], []).append(dict(lr))
    items = []
    for r in sales_rows:
        d = dict(r)
        d["lines"] = lines_by_sale.get(r["sale_id"], [])
        items.append(d)
    return reply(request, 200, items=items)


@app.get("/v1/workspaces/{workspace_id}/inventory/batches", response_model=Item)
def list_inventory_batches(request: Request, workspace_id: str, principal: str = Depends(actor)):
    service = request.app.state.service
    with service._tx() as conn:
        service._assert_workspace_access(conn, workspace_id, principal)
        batches = conn.execute(
            """
            SELECT ib.*, o.name AS offering_name, o.unit,
                   bm.expiry_date, COALESCE(bm.batch_code, '') AS batch_code,
                   COALESCE(m.min_stock_alert, '5') AS min_stock_alert
            FROM inventory_batches ib
            JOIN offerings o ON o.offering_id = ib.offering_id
            LEFT JOIN v3_batch_metadata bm ON bm.batch_id = ib.batch_id
            LEFT JOIN v3_offering_metadata m ON m.offering_id = ib.offering_id
            WHERE ib.workspace_id = ?
            ORDER BY CASE WHEN bm.expiry_date IS NULL THEN 1 ELSE 0 END,
                     bm.expiry_date ASC,
                     ib.occurred_at ASC
            """,
            (workspace_id,),
        ).fetchall()
        movements = conn.execute(
            """
            SELECT sm.*, o.name AS offering_name, o.unit
            FROM stock_movements sm
            LEFT JOIN offerings o ON o.offering_id = sm.offering_id
            WHERE sm.workspace_id = ?
            ORDER BY sm.occurred_at DESC
            LIMIT 100
            """,
            (workspace_id,),
        ).fetchall()
    return reply(request, 200, item={
        "batches": [dict(b) for b in batches],
        "movements": [dict(m) for m in movements],
    })


@app.put("/v1/workspaces/{workspace_id}/offerings/{offering_id}/stock-alert", response_model=Item)
def set_stock_alert(request: Request, workspace_id: str, offering_id: str, principal: str = Depends(actor), data: dict = Depends(payload)):
    service = request.app.state.service
    raw_min = data.get("min_stock_alert")
    try:
        dec = Decimal(str(raw_min).strip())
        if not dec.is_finite() or dec < 0:
            raise ValueError
    except Exception as exc:
        raise DomainError(422, "validation_error", "Batas minimum stok harus angka >= 0.", {"min_stock_alert": "Harus >= 0."}) from exc
    with service._tx(immediate=True) as conn:
        service._assert_workspace_access(conn, workspace_id, principal)
        off = conn.execute("SELECT offering_id FROM offerings WHERE workspace_id = ? AND offering_id = ?", (workspace_id, offering_id)).fetchone()
        if not off:
            raise DomainError(404, "offering_not_found", "Produk/jasa tidak ditemukan.")
        val_str = format(dec.normalize(), "f") if dec != 0 else "0"
        conn.execute(
            """
            INSERT INTO v3_offering_metadata (offering_id, workspace_id, min_stock_alert)
            VALUES (?, ?, ?)
            ON CONFLICT (offering_id) DO UPDATE SET min_stock_alert = excluded.min_stock_alert
            """,
            (offering_id, workspace_id, val_str),
        )
    return reply(request, 200, item={"offering_id": offering_id, "min_stock_alert": val_str})


@app.post("/v1/workspaces/{workspace_id}/offerings/{offering_id}/archive", response_model=Item)
def archive_offering(request: Request, workspace_id: str, offering_id: str, principal: str = Depends(actor)):
    item = request.app.state.service.archive_offering(workspace_id, offering_id, principal, actor=principal)
    return reply(request, 200, item=item)


@app.post("/v1/workspaces/{workspace_id}/offerings/{offering_id}/unarchive", response_model=Item)
def unarchive_offering(request: Request, workspace_id: str, offering_id: str, principal: str = Depends(actor)):
    item = request.app.state.service.unarchive_offering(workspace_id, offering_id, principal, actor=principal)
    return reply(request, 200, item=item)


@app.post("/v1/workspaces/{workspace_id}/offerings/{offering_id}/pricing", response_model=Item)
def update_offering_pricing(request: Request, workspace_id: str, offering_id: str, principal: str = Depends(actor), data: dict = Depends(payload)):
    status, result = request.app.state.service.save_pricing_decision(
        workspace_id, offering_id, principal, data, request.headers.get("idempotency-key"), actor=principal
    )
    return reply(request, status, item=result)


@app.get("/v1/workspaces/{workspace_id}/offerings/{offering_id}/pricing-decisions", response_model=Items)
def list_offering_pricing_decisions(request: Request, workspace_id: str, offering_id: str, principal: str = Depends(actor)):
    items = request.app.state.service.list_pricing_decisions(workspace_id, offering_id, principal)
    return reply(request, 200, items=items)


@app.post("/v1/workspaces/{workspace_id}/simulations", response_model=Item)
def simulate_price(request: Request, workspace_id: str, principal: str = Depends(actor), data: dict = Depends(payload)):
    item = request.app.state.service.simulate_price(workspace_id, principal, data)
    return reply(request, 200, item=item)


@app.get("/v1/workspaces/{workspace_id}/price-benchmarks/snapshots", response_model=Items)
def benchmark_snapshots(request: Request, workspace_id: str, principal: str = Depends(actor)):
    items = request.app.state.service.list_benchmark_snapshots(workspace_id, principal)
    return reply(request, 200, items=items)


@app.post("/v1/workspaces/{workspace_id}/price-benchmarks/compare", response_model=Item)
def benchmark_compare(request: Request, workspace_id: str, principal: str = Depends(actor), data: dict = Depends(payload)):
    item = request.app.state.service.compare_price_benchmark(workspace_id, principal, data)
    return reply(request, 200, item=item)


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
    status, item = request.app.state.service.create_poster_draft(
        workspace_id, principal, data, request.headers.get("idempotency-key")
    )
    return reply(request, status, item=item)


@app.post("/v1/workspaces/{workspace_id}/creative-drafts/caption", response_model=Item)
def generate_creative_caption(request: Request, workspace_id: str, principal: str = Depends(actor), data: dict = Depends(payload)):
    item = request.app.state.service.create_caption_draft(workspace_id, principal, data)
    return reply(request, 200, item=item)


@app.get("/v1/workspaces/{workspace_id}/catalog", response_model=Item)
def get_catalog(request: Request, workspace_id: str, principal: str = Depends(actor)):
    item = request.app.state.service.get_catalog(workspace_id, principal)
    return reply(request, 200, item=item)


@app.post("/v1/workspaces/{workspace_id}/catalog/preview", response_model=Item)
def preview_catalog(request: Request, workspace_id: str, principal: str = Depends(actor), data: dict = Depends(payload)):
    item = request.app.state.service.preview_catalog(workspace_id, principal, data)
    return reply(request, 200, item=item)


@app.post("/v1/workspaces/{workspace_id}/catalog/publish", response_model=Item)
def publish_catalog(request: Request, workspace_id: str, principal: str = Depends(actor), data: dict = Depends(payload)):
    item = request.app.state.service.publish_catalog(workspace_id, principal, data.get("version_id"))
    return reply(request, 200, item=item)


@app.post("/v1/workspaces/{workspace_id}/catalog/unpublish", response_model=Item)
def unpublish_catalog(request: Request, workspace_id: str, principal: str = Depends(actor), data: dict = Depends(payload)):
    item = request.app.state.service.unpublish_catalog(workspace_id, principal, data.get("token"))
    return reply(request, 200, item=item)


@app.get("/v1/workspaces/{workspace_id}/social-campaigns", response_model=Items)
def list_social_campaigns(request: Request, workspace_id: str, principal: str = Depends(actor)):
    service = request.app.state.service
    with service._tx() as conn:
        service._assert_workspace_access(conn, workspace_id, principal)
        rows = conn.execute(
            """
            SELECT c.*, o.name AS offering_name
            FROM v3_social_campaigns c
            LEFT JOIN offerings o ON o.offering_id = c.offering_id
            WHERE c.workspace_id = ?
            ORDER BY c.created_at DESC
            """,
            (workspace_id,),
        ).fetchall()
    return reply(request, 200, items=[dict(r) for r in rows])


@app.post("/v1/workspaces/{workspace_id}/social-campaigns", response_model=Item, status_code=201)
def create_social_campaign(request: Request, workspace_id: str, principal: str = Depends(actor), data: dict = Depends(payload)):
    service = request.app.state.service
    title = str(data.get("title") or "").strip()
    channel = str(data.get("channel") or "instagram").strip().lower()
    goal = str(data.get("goal") or "promosi_produk").strip()
    caption = str(data.get("caption") or "").strip()
    offering_id = data.get("offering_id")
    aspect_ratio = str(data.get("aspect_ratio") or "1:1").strip()
    errors: dict[str, str] = {}
    if len(title) < 2:
        errors["title"] = "Judul kampanye minimal 2 karakter."
    if channel not in {"instagram", "tiktok", "whatsapp", "facebook"}:
        errors["channel"] = "Kanal harus instagram, tiktok, whatsapp, atau facebook."
    if len(caption) < 5:
        errors["caption"] = "Caption/konten minimal 5 karakter."
    if errors:
        raise DomainError(422, "validation_error", "Data kampanye sosial tidak valid.", errors)
    cid = f"cmp_{uuid4().hex[:12]}"
    created_at = datetime.now(timezone.utc).isoformat()
    with service._tx(immediate=True) as conn:
        service._assert_workspace_access(conn, workspace_id, principal)
        if offering_id:
            off = conn.execute("SELECT offering_id FROM offerings WHERE workspace_id = ? AND offering_id = ?", (workspace_id, offering_id)).fetchone()
            if not off:
                raise DomainError(404, "offering_not_found", "Offering tidak ditemukan.")
        conn.execute(
            """
            INSERT INTO v3_social_campaigns (campaign_id, workspace_id, offering_id, title, channel, goal, caption, aspect_ratio, status, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?)
            """,
            (cid, workspace_id, offering_id, title, channel, goal, caption, aspect_ratio, created_at),
        )
    return reply(request, 201, item={
        "campaign_id": cid,
        "workspace_id": workspace_id,
        "offering_id": offering_id,
        "title": title,
        "channel": channel,
        "goal": goal,
        "caption": caption,
        "aspect_ratio": aspect_ratio,
        "status": "draft",
        "created_at": created_at,
    })

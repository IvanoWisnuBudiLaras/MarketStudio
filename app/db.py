"""Database configuration, dialect translation, and atomic transaction adapters (SQLite default + PostgreSQL)."""

from __future__ import annotations

import ipaddress
import os
import sqlite3
from contextlib import closing, contextmanager
from dataclasses import dataclass
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path
from typing import Any, Iterator, Sequence
from urllib.parse import parse_qsl, quote, urlsplit, urlunsplit

from app.domain import DomainError

DEFAULT_DB_PATH = os.environ.get(
    "MARKETSTUDIO_DB_PATH",
    str(Path(__file__).resolve().parent.parent / "data" / "marketstudio.db"),
)

_SENSITIVE_DSN_QUERY_KEYS = frozenset({"password", "pass", "pgpassword", "sslpassword"})
_LOCAL_PG_HOSTS = frozenset({"", "localhost", "127.0.0.1", "::1"})


def is_private_or_local_pg_host(host: str) -> bool:
    """Return True if PostgreSQL host is loopback, RFC1918/RFC4193 private IP, or single-label private service."""
    clean = host.strip().lower().rstrip(".")
    if clean in _LOCAL_PG_HOSTS:
        return True
    try:
        addr = ipaddress.ip_address(clean)
        return addr.is_loopback or addr.is_private or addr.is_link_local
    except ValueError:
        # Single-label hostnames (e.g. Docker Compose service name "postgres") are private-network only.
        return "." not in clean and "/" not in clean and len(clean) > 0

SCHEMA_SQL = """
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    actor_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    revoked_at TEXT
);

CREATE TABLE IF NOT EXISTS workspaces (
    workspace_id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    business_type TEXT NOT NULL,
    currency TEXT NOT NULL DEFAULT 'IDR',
    timezone TEXT NOT NULL DEFAULT 'Asia/Jakarta',
    is_demo INTEGER NOT NULL DEFAULT 0,
    demo_slug TEXT,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS workspace_memberships (
    workspace_id TEXT NOT NULL,
    actor_id TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'owner',
    created_at TEXT NOT NULL,
    revoked_at TEXT,
    PRIMARY KEY (workspace_id, actor_id),
    FOREIGN KEY (workspace_id) REFERENCES workspaces(workspace_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS offerings (
    offering_id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    offering_type TEXT NOT NULL CHECK (offering_type IN ('goods', 'service', 'hybrid')),
    unit_price_idr INTEGER NOT NULL CHECK (unit_price_idr >= 0),
    unit TEXT NOT NULL,
    requires_stock_movement INTEGER NOT NULL CHECK (requires_stock_movement IN (0, 1)),
    valuation_method TEXT,
    tax_status TEXT NOT NULL CHECK (tax_status IN ('not_assessed', 'unknown')),
    tax_reason TEXT NOT NULL,
    tax_amount INTEGER,
    service_cost_idr INTEGER CHECK (service_cost_idr IS NULL OR service_cost_idr >= 0),
    is_archived INTEGER NOT NULL DEFAULT 0 CHECK (is_archived IN (0, 1)),
    archived_at TEXT,
    created_at TEXT NOT NULL,
    FOREIGN KEY (workspace_id) REFERENCES workspaces(workspace_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_offerings_workspace
    ON offerings (workspace_id, created_at);
CREATE TABLE IF NOT EXISTS offering_photos (
    workspace_id TEXT NOT NULL,
    offering_id TEXT NOT NULL,
    original_data_url TEXT NOT NULL,
    preview_data_url TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (workspace_id, offering_id),
    FOREIGN KEY (workspace_id) REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
    FOREIGN KEY (offering_id) REFERENCES offerings(offering_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS purchases (
    purchase_id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    offering_id TEXT NOT NULL,
    qty TEXT NOT NULL,
    total_cost_idr INTEGER NOT NULL CHECK (total_cost_idr >= 0),
    payment_method TEXT NOT NULL DEFAULT 'cash',
    occurred_at TEXT NOT NULL,
    recorded_at TEXT NOT NULL,
    FOREIGN KEY (workspace_id) REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
    FOREIGN KEY (offering_id) REFERENCES offerings(offering_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_purchases_ws_occurred
    ON purchases (workspace_id, occurred_at);

CREATE TABLE IF NOT EXISTS inventory_batches (
    batch_id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    offering_id TEXT NOT NULL,
    purchase_id TEXT NOT NULL,
    qty_initial TEXT NOT NULL,
    qty_remaining TEXT NOT NULL,
    total_cost_idr INTEGER NOT NULL CHECK (total_cost_idr >= 0),
    occurred_at TEXT NOT NULL,
    recorded_at TEXT NOT NULL,
    FOREIGN KEY (workspace_id) REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
    FOREIGN KEY (offering_id) REFERENCES offerings(offering_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_batches_ws_offering
    ON inventory_batches (workspace_id, offering_id);

CREATE TABLE IF NOT EXISTS inventory_pools (
    workspace_id TEXT NOT NULL,
    offering_id TEXT NOT NULL,
    qty_on_hand TEXT NOT NULL,
    total_value_idr INTEGER NOT NULL CHECK (total_value_idr >= 0),
    PRIMARY KEY (workspace_id, offering_id),
    FOREIGN KEY (workspace_id) REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
    FOREIGN KEY (offering_id) REFERENCES offerings(offering_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS stock_movements (
    movement_id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    offering_id TEXT NOT NULL,
    movement_type TEXT NOT NULL CHECK (movement_type IN ('purchase_in', 'sale_out')),
    qty_delta TEXT NOT NULL,
    unit_cost_idr TEXT,
    total_cost_idr INTEGER,
    reference_type TEXT NOT NULL,
    reference_id TEXT NOT NULL,
    occurred_at TEXT NOT NULL,
    recorded_at TEXT NOT NULL,
    FOREIGN KEY (workspace_id) REFERENCES workspaces(workspace_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_stock_movements_ws_offering
    ON stock_movements (workspace_id, offering_id, occurred_at);

CREATE TABLE IF NOT EXISTS sales (
    sale_id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    total_revenue_idr INTEGER NOT NULL CHECK (total_revenue_idr >= 0),
    total_cogs_idr INTEGER,
    cogs_status TEXT NOT NULL CHECK (cogs_status IN ('assessed', 'open')),
    policy_version TEXT NOT NULL,
    tax_status TEXT NOT NULL CHECK (tax_status IN ('not_assessed', 'unknown')),
    tax_reason TEXT NOT NULL,
    occurred_at TEXT NOT NULL,
    recorded_at TEXT NOT NULL,
    FOREIGN KEY (workspace_id) REFERENCES workspaces(workspace_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_sales_ws_occurred
    ON sales (workspace_id, occurred_at);

CREATE TABLE IF NOT EXISTS sale_lines (
    line_id TEXT PRIMARY KEY,
    sale_id TEXT NOT NULL,
    workspace_id TEXT NOT NULL,
    offering_id TEXT NOT NULL,
    offering_type TEXT NOT NULL,
    qty TEXT NOT NULL,
    revenue_idr INTEGER NOT NULL CHECK (revenue_idr >= 0),
    cogs_idr INTEGER,
    cost_status TEXT NOT NULL CHECK (cost_status IN ('assessed', 'open')),
    FOREIGN KEY (sale_id) REFERENCES sales(sale_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_sale_lines_ws_sale
    ON sale_lines (workspace_id, sale_id);

CREATE TABLE IF NOT EXISTS cash_movements (
    cash_id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    direction TEXT NOT NULL CHECK (direction IN ('in', 'out')),
    amount_idr INTEGER NOT NULL CHECK (amount_idr >= 0),
    reference_type TEXT NOT NULL,
    reference_id TEXT NOT NULL,
    occurred_at TEXT NOT NULL,
    recorded_at TEXT NOT NULL,
    FOREIGN KEY (workspace_id) REFERENCES workspaces(workspace_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_cash_movements_ws_occurred
    ON cash_movements (workspace_id, occurred_at);

CREATE TABLE IF NOT EXISTS transaction_reversals (
    reversal_id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
    original_kind TEXT NOT NULL CHECK (original_kind IN ('sale', 'purchase')),
    original_id TEXT NOT NULL,
    reason TEXT NOT NULL,
    actor_id TEXT NOT NULL,
    occurred_at TEXT NOT NULL,
    UNIQUE (workspace_id, original_kind, original_id)
);
CREATE INDEX IF NOT EXISTS idx_transaction_reversals_workspace_date ON transaction_reversals (workspace_id, occurred_at);

CREATE TABLE IF NOT EXISTS idempotency_keys (
    workspace_id TEXT NOT NULL,
    operation TEXT NOT NULL,
    idempotency_key TEXT NOT NULL,
    request_hash TEXT NOT NULL,
    status_code INTEGER NOT NULL,
    response_body TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (workspace_id, operation, idempotency_key)
);

CREATE TABLE IF NOT EXISTS creative_assets (
    asset_id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    title TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    file_path TEXT NOT NULL,
    photo_png BLOB,
    asset_source TEXT NOT NULL,
    asset_license TEXT NOT NULL,
    license_status TEXT NOT NULL CHECK (license_status IN ('verified', 'unverified', 'revoked')),
    attribution_text TEXT NOT NULL,
    asset_provenance_json TEXT NOT NULL,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (workspace_id) REFERENCES workspaces(workspace_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_creative_assets_workspace
    ON creative_assets (workspace_id, created_at);

CREATE TABLE IF NOT EXISTS creative_image_attempts (
    workspace_id TEXT NOT NULL,
    asset_id TEXT NOT NULL,
    actor_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending', 'ready', 'failed', 'cancelled')),
    provenance_json TEXT,
    png BLOB,
    created_at TEXT NOT NULL,
    PRIMARY KEY (workspace_id, asset_id),
    FOREIGN KEY (workspace_id) REFERENCES workspaces(workspace_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS poster_drafts (
    draft_id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    offering_id TEXT,
    title TEXT NOT NULL,
    headline TEXT NOT NULL,
    caption TEXT NOT NULL DEFAULT '',
    cta_text TEXT NOT NULL DEFAULT '',
    price_label TEXT NOT NULL DEFAULT '',
    copy_source TEXT NOT NULL DEFAULT 'manual',
    copy_provenance_json TEXT,
    asset_id TEXT NOT NULL,
    asset_source TEXT NOT NULL,
    asset_license TEXT NOT NULL,
    asset_provenance_json TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
    revision_hash TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status = 'draft'),
    archived_at TEXT,
    last_previewed_version INTEGER,
    last_previewed_hash TEXT,
    last_previewed_format TEXT,
    last_previewed_sha256 TEXT,
    last_previewed_at TEXT,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (workspace_id) REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
    FOREIGN KEY (offering_id) REFERENCES offerings(offering_id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_poster_drafts_workspace
    ON poster_drafts (workspace_id, updated_at);

CREATE TABLE IF NOT EXISTS catalog_versions (
    version_id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
    state TEXT NOT NULL CHECK (state IN ('draft', 'active', 'revoked')),
    public_token TEXT UNIQUE,
    selection_json TEXT NOT NULL,
    snapshot_json TEXT NOT NULL,
    CHECK ((state = 'draft' AND public_token IS NULL) OR
           (state IN ('active', 'revoked') AND public_token IS NOT NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_catalog_current_state
    ON catalog_versions (workspace_id, state) WHERE state IN ('draft', 'active');

CREATE TABLE IF NOT EXISTS pricing_decisions (
    decision_id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    offering_id TEXT NOT NULL,
    previous_price_idr INTEGER NOT NULL,
    new_price_idr INTEGER NOT NULL,
    unit_cost_idr INTEGER,
    cost_status TEXT NOT NULL CHECK (cost_status IN ('known', 'unknown')),
    margin_idr INTEGER,
    margin_pct REAL,
    strategy_notes TEXT NOT NULL DEFAULT '',
    actor_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (workspace_id) REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
    FOREIGN KEY (offering_id) REFERENCES offerings(offering_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_pricing_decisions_offering
    ON pricing_decisions (workspace_id, offering_id, created_at);

CREATE TABLE IF NOT EXISTS audit_events (
    event_id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    actor TEXT NOT NULL,
    action TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_events_action
    ON audit_events (action, entity_type, entity_id);

CREATE INDEX IF NOT EXISTS idx_audit_events_created
    ON audit_events (created_at);

CREATE TABLE IF NOT EXISTS users (
    user_id TEXT PRIMARY KEY,
    full_name TEXT NOT NULL,
    email TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    is_email_verified INTEGER NOT NULL DEFAULT 0 CHECK (is_email_verified IN (0, 1)),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_users_email ON users (email);

CREATE TABLE IF NOT EXISTS user_security_roles (
    user_id TEXT PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
    global_role TEXT NOT NULL DEFAULT 'USER' CHECK (global_role IN ('USER', 'SUPER_ADMIN')),
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS user_security_one_super_admin ON user_security_roles (global_role) WHERE global_role = 'SUPER_ADMIN';
INSERT OR IGNORE INTO user_security_roles (user_id, global_role) SELECT user_id, 'USER' FROM users;

CREATE TABLE IF NOT EXISTS user_feature_entitlements (
    user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    feature_key TEXT NOT NULL CHECK (length(feature_key) BETWEEN 1 AND 120),
    enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, feature_key)
);

CREATE TABLE IF NOT EXISTS tax_identities (
    tax_identity_id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    npwp_masked TEXT NOT NULL,
    npwp_encrypted TEXT NOT NULL,
    npwp_digest TEXT NOT NULL,
    issuing_country TEXT NOT NULL DEFAULT 'ID',
    identity_type TEXT NOT NULL DEFAULT 'individual' CHECK (identity_type IN ('individual', 'corporate')),
    validation_status TEXT NOT NULL DEFAULT 'format_valid' CHECK (validation_status IN ('format_valid', 'verified', 'unverified')),
    created_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_tax_identities_user ON tax_identities (user_id);
CREATE INDEX IF NOT EXISTS idx_tax_identities_digest ON tax_identities (npwp_digest);

CREATE TABLE IF NOT EXISTS email_verification_tokens (
    token TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    email TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    consumed_at TEXT,
    created_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_email_verification_user ON email_verification_tokens (user_id, consumed_at);

CREATE TABLE IF NOT EXISTS password_reset_tokens (
    token TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    consumed_at TEXT,
    created_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_password_reset_user ON password_reset_tokens (user_id, consumed_at);

CREATE TABLE IF NOT EXISTS runtime_settings (
    key TEXT PRIMARY KEY CHECK (key IN ('maintenance', 'registration', 'private_ai', 'spreadsheet', 'creative', 'intelligence')),
    enabled INTEGER NOT NULL CHECK (enabled IN (0, 1))
);

CREATE TABLE IF NOT EXISTS ai_provider_configs (
    service TEXT PRIMARY KEY CHECK (service IN ('message', 'generative', 'chat_fallback')),
    provider TEXT NOT NULL DEFAULT 'openai_compatible',
    base_url TEXT NOT NULL DEFAULT '',
    model TEXT NOT NULL DEFAULT '',
    api_key TEXT NOT NULL DEFAULT '',
    timeout_seconds REAL NOT NULL DEFAULT 30.0,
    enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    updated_by TEXT,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_capability_models (
    capability TEXT PRIMARY KEY,
    model TEXT NOT NULL,
    updated_by TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_daily_usage (
    workspace_id TEXT NOT NULL,
    principal TEXT NOT NULL,
    day TEXT NOT NULL,
    operation TEXT NOT NULL CHECK (operation IN ('chat', 'image')),
    reserved INTEGER NOT NULL DEFAULT 0 CHECK (reserved >= 0),
    committed INTEGER NOT NULL DEFAULT 0 CHECK (committed >= 0),
    tokens INTEGER NOT NULL DEFAULT 0 CHECK (tokens >= 0),
    updated_at TEXT NOT NULL,
    PRIMARY KEY (workspace_id, principal, day, operation)
);

CREATE TABLE IF NOT EXISTS ai_quota_reservations (
    reservation_id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    principal TEXT NOT NULL,
    day TEXT NOT NULL,
    operation TEXT NOT NULL CHECK (operation IN ('chat', 'image')),
    status TEXT NOT NULL CHECK (status IN ('reserved', 'committed', 'refunded')),
    tokens INTEGER NOT NULL DEFAULT 0 CHECK (tokens >= 0),
    created_at TEXT NOT NULL,
    settled_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_ai_quota_reservations_principal ON ai_quota_reservations (principal, day, operation);

CREATE TABLE IF NOT EXISTS ai_quota_overrides (
    principal TEXT NOT NULL,
    operation TEXT NOT NULL CHECK (operation IN ('chat', 'image')),
    daily_limit INTEGER NOT NULL CHECK (daily_limit > 0),
    updated_by TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (principal, operation)
);

CREATE TABLE IF NOT EXISTS poster_dispatches (
    job_id TEXT PRIMARY KEY REFERENCES jobs(job_id),
    workspace_id TEXT NOT NULL,
    asset_id TEXT NOT NULL,
    reservation_id TEXT NOT NULL UNIQUE REFERENCES ai_quota_reservations(reservation_id),
    UNIQUE (workspace_id, asset_id)
);

CREATE TABLE IF NOT EXISTS jobs (
    job_id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL,
    payload_json TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'canceled')),
    attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    max_attempts INTEGER NOT NULL DEFAULT 3 CHECK (max_attempts > 0),
    available_at TEXT NOT NULL,
    lease_owner TEXT,
    lease_expires_at TEXT,
    heartbeat_at TEXT,
    progress INTEGER NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
    progress_message TEXT NOT NULL DEFAULT '',
    result_json TEXT,
    error_json TEXT,
    idempotency_key TEXT,
    created_by TEXT NOT NULL DEFAULT 'system',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_jobs_idempotency ON jobs (workspace_id, kind, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_jobs_claim ON jobs (status, available_at, created_at);
CREATE INDEX IF NOT EXISTS idx_jobs_workspace ON jobs (workspace_id, created_at);

CREATE TABLE IF NOT EXISTS job_schedules (
    name TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    interval_seconds INTEGER NOT NULL CHECK (interval_seconds > 0),
    payload_json TEXT NOT NULL DEFAULT '{}',
    next_run_at TEXT NOT NULL,
    last_run_at TEXT,
    enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    lease_owner TEXT,
    lease_expires_at TEXT,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS auth_rate_limits (
    key TEXT NOT NULL,
    attempt_count INTEGER NOT NULL DEFAULT 1,
    last_attempt_at TEXT NOT NULL,
    blocked_until TEXT,
    PRIMARY KEY (key)
);

CREATE TABLE IF NOT EXISTS v3_worksheets (
    workspace_id TEXT PRIMARY KEY REFERENCES workspaces(workspace_id),
    cells_json TEXT NOT NULL,
    revision INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS v3_workbooks (
    workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
    workbook_id TEXT NOT NULL DEFAULT 'default',
    display_name TEXT NOT NULL DEFAULT 'Data Usaha',
    workbook_kind TEXT NOT NULL DEFAULT 'template' CHECK (workbook_kind IN ('template', 'custom')),
    workbook_json TEXT NOT NULL,
    revision INTEGER NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (workspace_id, workbook_id)
);

CREATE TABLE IF NOT EXISTS v3_workspace_profiles (
    workspace_id TEXT PRIMARY KEY REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
    sector TEXT NOT NULL DEFAULT 'F&B / Perdagangan',
    business_model TEXT NOT NULL DEFAULT 'hybrid',
    has_production INTEGER NOT NULL DEFAULT 0,
    has_inventory INTEGER NOT NULL DEFAULT 1,
    has_raw_materials INTEGER NOT NULL DEFAULT 0,
    has_expiry INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS v3_batch_expiry (
    batch_id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS v3_pending_business_names (
    user_id TEXT PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
    business_name TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
"""


def is_postgres_dsn(value: str | None) -> bool:
    """Return True when value looks like a PostgreSQL connection URI."""
    if not isinstance(value, str):
        return False
    lower = value.strip().lower()
    return lower.startswith("postgres://") or lower.startswith("postgresql://")


def redact_dsn(target: str) -> str:
    """Mask userinfo and password query parameters from PostgreSQL DSNs for safe logging."""
    if not is_postgres_dsn(target):
        return target
    raw = target.strip()
    try:
        parts = urlsplit(raw)
        host = parts.hostname or ""
        if ":" in host and not host.startswith("["):
            host = f"[{host}]"
        port = f":{parts.port}" if parts.port is not None else ""
        auth_prefix = "***@" if (parts.username is not None or parts.password is not None) else ""
        netloc = f"{auth_prefix}{host}{port}"
        query_items: list[str] = []
        for key, val in parse_qsl(parts.query, keep_blank_values=True):
            masked_val = "***" if key.lower() in _SENSITIVE_DSN_QUERY_KEYS else val
            enc_key = quote(key, safe="")
            enc_val = quote(masked_val, safe="*._-")
            query_items.append(f"{enc_key}={enc_val}" if val != "" or key.lower() in _SENSITIVE_DSN_QUERY_KEYS else enc_key)
        query = "&".join(query_items)
        return urlunsplit((parts.scheme, netloc, parts.path, query, ""))
    except Exception:
        return "postgresql://***"


def _parse_int_env(name: str, default: int, *, minimum: int = 0) -> int:
    raw = os.environ.get(name, "").strip()
    if not raw:
        return default
    try:
        val = int(raw)
    except ValueError as exc:
        raise ValueError(f"{name} harus berupa integer valid.") from exc
    if val < minimum:
        raise ValueError(f"{name} harus >= {minimum}.")
    return val


def _parse_optional_int_env(name: str, *, minimum: int = 1) -> int | None:
    raw = os.environ.get(name, "").strip()
    if not raw:
        return None
    try:
        val = int(raw)
    except ValueError as exc:
        raise ValueError(f"{name} harus berupa integer valid.") from exc
    if val < minimum:
        raise ValueError(f"{name} harus >= {minimum}.")
    return val


def _parse_auto_migrate_env() -> bool:
    raw = os.environ.get("MARKETSTUDIO_AUTO_MIGRATE", "").strip().lower()
    if raw:
        if raw in ("1", "true", "yes", "on"):
            return True
        if raw in ("0", "false", "no", "off"):
            return False
        raise ValueError("MARKETSTUDIO_AUTO_MIGRATE harus bernilai 0/1 atau true/false.")
    env_mode = os.environ.get("MARKETSTUDIO_ENV", "").strip().lower()
    return env_mode != "production"


@dataclass(frozen=True)
class DatabaseConfig:
    """Resolved backend configuration for SQLite or PostgreSQL."""

    backend: str
    target: str
    sslmode: str | None = None
    connect_timeout: int = 10
    prepare_threshold: int | None = None
    pool_min_size: int = 1
    pool_max_size: int = 10
    statement_timeout_ms: int | None = None
    auto_migrate: bool = True

    @property
    def display_target(self) -> str:
        """Return target path or redacted DSN safe for logs and CLI output."""
        return redact_dsn(self.target)


def resolve_db_config(
    db_path: str | DatabaseConfig | None = None,
    *,
    database_url: str | None = None,
    backend: str | None = None,
) -> DatabaseConfig:
    """Resolve explicit parameters or environment variables into a validated DatabaseConfig."""
    if isinstance(db_path, DatabaseConfig):
        return db_path

    if database_url is not None:
        dsn = database_url.strip()
        if not is_postgres_dsn(dsn):
            raise ValueError("database_url harus menggunakan skema postgres:// atau postgresql://.")
        resolved_backend = "postgres"
        target = dsn
    elif db_path is not None:
        if is_postgres_dsn(db_path):
            resolved_backend = "postgres"
            target = db_path.strip()
        else:
            resolved_backend = "sqlite"
            target = db_path
    else:
        raw_backend = (backend or os.environ.get("MARKETSTUDIO_DB_BACKEND") or "sqlite").strip().lower()
        if raw_backend == "postgresql":
            raw_backend = "postgres"
        if raw_backend not in ("sqlite", "postgres"):
            raise ValueError(f"MARKETSTUDIO_DB_BACKEND '{raw_backend}' tidak didukung (pilih 'sqlite' atau 'postgres').")
        resolved_backend = raw_backend
        if resolved_backend == "sqlite":
            target = os.environ.get("MARKETSTUDIO_DB_PATH") or DEFAULT_DB_PATH
        else:
            dsn = (
                os.environ.get("DATABASE_URL")
                or os.environ.get("MARKETSTUDIO_DATABASE_URL")
                or ""
            ).strip()
            if not dsn:
                raise ValueError("DATABASE_URL wajib diisi saat MARKETSTUDIO_DB_BACKEND=postgres.")
            if not is_postgres_dsn(dsn):
                raise ValueError("DATABASE_URL harus menggunakan skema postgres:// atau postgresql://.")
            target = dsn

    if resolved_backend == "sqlite":
        return DatabaseConfig(backend="sqlite", target=target)

    parsed = urlsplit(target)
    dsn_params = {k.lower(): v for k, v in parse_qsl(parsed.query, keep_blank_values=True)}
    env_sslmode = os.environ.get("MARKETSTUDIO_PG_SSLMODE", "").strip()
    if "sslmode" in dsn_params:
        sslmode: str | None = None
    elif env_sslmode:
        sslmode = env_sslmode
    else:
        host = (parsed.hostname or "").strip().lower()
        sslmode = None if is_private_or_local_pg_host(host) else "require"

    connect_timeout = _parse_int_env("MARKETSTUDIO_DB_CONNECT_TIMEOUT", 10, minimum=1)
    pool_min_size = _parse_int_env("MARKETSTUDIO_DB_POOL_MIN", 1, minimum=1)
    pool_max_size = _parse_int_env("MARKETSTUDIO_DB_POOL_MAX", 10, minimum=pool_min_size)

    raw_prep = os.environ.get("MARKETSTUDIO_PG_PREPARE_THRESHOLD", "").strip()
    if not raw_prep or raw_prep.lower() in ("none", "off", "disabled"):
        prepare_threshold: int | None = None
    else:
        try:
            prepare_threshold = int(raw_prep)
        except ValueError as exc:
            raise ValueError("MARKETSTUDIO_PG_PREPARE_THRESHOLD harus integer atau kosong.") from exc
        if prepare_threshold < 0:
            raise ValueError("MARKETSTUDIO_PG_PREPARE_THRESHOLD harus >= 0.")

    statement_timeout_ms = _parse_optional_int_env("MARKETSTUDIO_DB_STATEMENT_TIMEOUT_MS", minimum=1)
    auto_migrate = _parse_auto_migrate_env()

    return DatabaseConfig(
        backend="postgres",
        target=target,
        sslmode=sslmode,
        connect_timeout=connect_timeout,
        prepare_threshold=prepare_threshold,
        pool_min_size=pool_min_size,
        pool_max_size=pool_max_size,
        statement_timeout_ms=statement_timeout_ms,
        auto_migrate=auto_migrate,
    )


def translate_qmark_to_pyformat(sql: str) -> str:
    """Convert SQLite '?' placeholders to PostgreSQL '%s' outside literals, identifiers, and comments."""
    out: list[str] = []
    i = 0
    n = len(sql)
    while i < n:
        ch = sql[i]

        # Single-quoted string literal ('...''...')
        if ch == "'":
            out.append(ch)
            i += 1
            while i < n:
                c = sql[i]
                if c == "%":
                    out.append("%%")
                elif c == "'":
                    out.append("'")
                    if i + 1 < n and sql[i + 1] == "'":
                        out.append("'")
                        i += 2
                        continue
                    i += 1
                    break
                else:
                    out.append(c)
                i += 1
            continue

        # Double-quoted identifier ("...""...")
        if ch == '"':
            out.append(ch)
            i += 1
            while i < n:
                c = sql[i]
                if c == "%":
                    out.append("%%")
                elif c == '"':
                    out.append('"')
                    if i + 1 < n and sql[i + 1] == '"':
                        out.append('"')
                        i += 2
                        continue
                    i += 1
                    break
                else:
                    out.append(c)
                i += 1
            continue

        # Line comment (-- ...\n)
        if ch == "-" and i + 1 < n and sql[i + 1] == "-":
            out.append("--")
            i += 2
            while i < n:
                c = sql[i]
                out.append("%%" if c == "%" else c)
                i += 1
                if c == "\n":
                    break
            continue

        # Block comment (/* ... */ with PostgreSQL nesting)
        if ch == "/" and i + 1 < n and sql[i + 1] == "*":
            out.append("/*")
            i += 2
            depth = 1
            while i < n and depth > 0:
                if sql[i] == "/" and i + 1 < n and sql[i + 1] == "*":
                    out.append("/*")
                    depth += 1
                    i += 2
                elif sql[i] == "*" and i + 1 < n and sql[i + 1] == "/":
                    out.append("*/")
                    depth -= 1
                    i += 2
                elif sql[i] == "%":
                    out.append("%%")
                    i += 1
                else:
                    out.append(sql[i])
                    i += 1
            continue

        # Dollar-quoted literal ($tag$...$tag$)
        if ch == "$":
            j = i + 1
            while j < n and (sql[j].isalnum() or sql[j] == "_"):
                j += 1
            if j < n and sql[j] == "$":
                tag = sql[i : j + 1]
                out.append(tag)
                i = j + 1
                end_idx = sql.find(tag, i)
                if end_idx == -1:
                    out.append(sql[i:].replace("%", "%%"))
                    i = n
                else:
                    out.append(sql[i:end_idx].replace("%", "%%"))
                    out.append(tag)
                    i = end_idx + len(tag)
                continue

        if ch == "?":
            out.append("%s")
        elif ch == "%":
            out.append("%%")
        else:
            out.append(ch)
        i += 1

    return "".join(out)


def _normalize_db_value(value: Any) -> Any:
    """Normalize PostgreSQL native types to match baseline service & JSON contracts."""
    if isinstance(value, datetime):
        dt = value if value.tzinfo is not None else value.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc).isoformat()
    if isinstance(value, Decimal):
        if value == 0:
            return "0"
        text = format(value, "f")
        if "." in text:
            text = text.rstrip("0").rstrip(".")
        return text
    return value


class DbRow:
    """Cross-backend row object supporting dict(row), row['col'], row[idx], and tuple unpacking."""

    __slots__ = ("_columns", "_values", "_index")

    def __init__(self, columns: Sequence[str], values: Sequence[Any]) -> None:
        self._columns = tuple(columns)
        self._values = tuple(_normalize_db_value(v) for v in values)
        self._index = {col: idx for idx, col in enumerate(self._columns)}

    def keys(self) -> tuple[str, ...]:
        return self._columns

    def get(self, key: str, default: Any = None) -> Any:
        idx = self._index.get(key)
        return self._values[idx] if idx is not None else default

    def __getitem__(self, key: str | int | slice) -> Any:
        if isinstance(key, str):
            idx = self._index.get(key)
            if idx is None:
                raise KeyError(key)
            return self._values[idx]
        return self._values[key]

    def __contains__(self, key: object) -> bool:
        if isinstance(key, str):
            return key in self._index
        return False

    def __len__(self) -> int:
        return len(self._values)

    def __iter__(self) -> Iterator[Any]:
        return iter(self._values)

    def __repr__(self) -> str:
        pairs = ", ".join(f"{k}={v!r}" for k, v in zip(self._columns, self._values))
        return f"DbRow({pairs})"


class _BufferedResult:
    """Eager result wrapper so PostgreSQL cursors close immediately inside execute()."""

    __slots__ = ("_rows", "_pos", "rowcount")

    def __init__(self, rows: list[DbRow], rowcount: int) -> None:
        self._rows = rows
        self._pos = 0
        self.rowcount = rowcount

    def fetchone(self) -> DbRow | None:
        if self._pos >= len(self._rows):
            return None
        row = self._rows[self._pos]
        self._pos += 1
        return row

    def fetchall(self) -> list[DbRow]:
        if self._pos == 0:
            self._pos = len(self._rows)
            return list(self._rows)
        rem = self._rows[self._pos :]
        self._pos = len(self._rows)
        return rem


class _SqliteConnectionAdapter:
    """Thin adapter around sqlite3.Connection matching the cross-backend interface."""

    dialect = "sqlite"

    def __init__(self, raw_conn: sqlite3.Connection) -> None:
        self._conn = raw_conn

    def acquire_write_lock(self, scope_key: str) -> None:  # noqa: ARG002
        # SQLite uses BEGIN IMMEDIATE for serialized write transactions.
        return None

    def execute(self, sql: str, params: Sequence[Any] = ()) -> sqlite3.Cursor:
        return self._conn.execute(sql, tuple(params))

    def commit(self) -> None:
        self._conn.commit()

    def rollback(self) -> None:
        self._conn.rollback()

    def close(self) -> None:
        self._conn.close()


def _import_psycopg() -> tuple[Any, Any]:
    """Import psycopg and optional psycopg_pool lazily so SQLite mode stays dependency-free."""
    try:
        import psycopg  # type: ignore[import-not-found]
    except ImportError as exc:
        raise RuntimeError(
            "Driver PostgreSQL 'psycopg' belum terpasang. Jalankan `pip install -e '.[postgres]'` "
            "(atau `'.[postgres-binary]'`) untuk memakai backend PostgreSQL."
        ) from exc

    try:
        import psycopg_pool  # type: ignore[import-not-found]
    except ImportError:
        psycopg_pool = None

    return psycopg, psycopg_pool


def build_psycopg_connect_kwargs(config: DatabaseConfig) -> dict[str, Any]:
    """Build keyword arguments for psycopg.connect / ConnectionPool."""
    kwargs: dict[str, Any] = {
        "autocommit": False,
        "connect_timeout": config.connect_timeout,
        "prepare_threshold": config.prepare_threshold,
    }
    if config.sslmode:
        kwargs["sslmode"] = config.sslmode
    return kwargs


def _connect_postgres_raw(config: DatabaseConfig) -> Any:
    psycopg, _ = _import_psycopg()
    kwargs = build_psycopg_connect_kwargs(config)
    try:
        return psycopg.connect(config.target, **kwargs)
    except psycopg.OperationalError as exc:
        raise DomainError(503, "database_unavailable", "Layanan database tidak tersedia sementara.") from exc


class PostgresPoolManager:
    """Managed psycopg_pool.ConnectionPool wrapper for PostgreSQL runtime servers."""

    def __init__(self, config: DatabaseConfig) -> None:
        psycopg, psycopg_pool = _import_psycopg()
        if psycopg_pool is None:
            raise RuntimeError(
                "Package 'psycopg_pool' belum terpasang. Pasang `psycopg[pool]` untuk connection pooling."
            )
        self.config = config
        self._psycopg = psycopg
        self._pool_timeout_exc = psycopg_pool.PoolTimeout
        self._pool = psycopg_pool.ConnectionPool(
            conninfo=config.target,
            min_size=config.pool_min_size,
            max_size=config.pool_max_size,
            timeout=float(config.connect_timeout),
            kwargs=build_psycopg_connect_kwargs(config),
            open=True,
        )

    @contextmanager
    def connection(self) -> Iterator[Any]:
        try:
            with self._pool.connection() as conn:
                yield conn
        except (self._psycopg.OperationalError, self._pool_timeout_exc) as exc:
            raise DomainError(503, "database_unavailable", "Layanan database tidak tersedia sementara.") from exc

    def close(self) -> None:
        self._pool.close()


class _PostgresConnectionAdapter:
    """Adapter around psycopg.Connection exposing SQLite-compatible execute() and DbRow."""

    dialect = "postgres"

    def __init__(self, raw_conn: Any) -> None:
        self._conn = raw_conn

    def acquire_write_lock(self, scope_key: str) -> None:
        # Transaction-scoped advisory lock is safe under Supavisor/PgBouncer transaction pooling
        # and prevents concurrent write anomalies on the same tenant/principal under READ COMMITTED.
        with self._conn.cursor() as cur:
            cur.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))", (scope_key,))

    def execute(self, sql: str, params: Sequence[Any] = ()) -> _BufferedResult:
        with self._conn.cursor() as cur:
            if params:
                pg_sql = translate_qmark_to_pyformat(sql)
                cur.execute(pg_sql, tuple(params))
            else:
                cur.execute(sql)
            if cur.description is None:
                return _BufferedResult([], cur.rowcount)
            columns = tuple(desc.name for desc in cur.description)
            raw_rows = cur.fetchall()
            rows = [DbRow(columns, r) for r in raw_rows]
            return _BufferedResult(rows, cur.rowcount)

    def commit(self) -> None:
        self._conn.commit()

    def rollback(self) -> None:
        self._conn.rollback()


def _init_sqlite_db(db_path: str) -> str:
    if db_path != ":memory:":
        Path(db_path).parent.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(db_path, timeout=10.0)) as conn:
        conn.row_factory = sqlite3.Row
        conn.executescript(SCHEMA_SQL)
        # ponytail: SQLite has one legacy entitlement baseline; add numbered
        # migrations if future capabilities need separate upgrades.
        from app.policies import BASELINE_USER_CAPABILITIES

        conn.execute("BEGIN IMMEDIATE")
        conn.execute("CREATE TABLE IF NOT EXISTS local_migration_markers (name TEXT PRIMARY KEY)")
        marker = conn.execute("INSERT OR IGNORE INTO local_migration_markers (name) VALUES (?)", ("legacy_entitlement_baseline_v1",))
        if marker.rowcount:
            conn.executemany(
                "INSERT OR IGNORE INTO user_feature_entitlements (user_id, feature_key, enabled) SELECT user_id, ?, 1 FROM users",
                [(feature,) for feature in BASELINE_USER_CAPABILITIES],
            )
        marker = conn.execute("INSERT OR IGNORE INTO local_migration_markers (name) VALUES (?)", ("creative_entitlement_baseline_v1",))
        if marker.rowcount:
            conn.executemany(
                "INSERT OR IGNORE INTO user_feature_entitlements (user_id, feature_key, enabled) SELECT user_id, ?, 1 FROM users",
                [(feature,) for feature in ("creative.read", "creative.write")],
            )
        marker = conn.execute("INSERT OR IGNORE INTO local_migration_markers (name) VALUES (?)", ("finance_inventory_read_baseline_v1",))
        if marker.rowcount:
            conn.executemany(
                "INSERT OR IGNORE INTO user_feature_entitlements (user_id, feature_key, enabled) SELECT user_id, ?, 1 FROM users",
                [(feature,) for feature in ("finance.read", "inventory.read")],
            )
        if "admin_mfa_verified_at" not in {row["name"] for row in conn.execute("PRAGMA table_info(sessions)")}:
            conn.execute("ALTER TABLE sessions ADD COLUMN admin_mfa_verified_at TEXT")
        ai_config_schema = conn.execute(
            "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'ai_provider_configs'"
        ).fetchone()["sql"]
        if "'chat_fallback'" not in ai_config_schema:
            conn.execute("ALTER TABLE ai_provider_configs RENAME TO ai_provider_configs_legacy")
            conn.execute("""CREATE TABLE ai_provider_configs (
    service TEXT PRIMARY KEY CHECK (service IN ('message', 'generative', 'chat_fallback')),
    provider TEXT NOT NULL DEFAULT 'openai_compatible',
    base_url TEXT NOT NULL DEFAULT '',
    model TEXT NOT NULL DEFAULT '',
    api_key TEXT NOT NULL DEFAULT '',
    timeout_seconds REAL NOT NULL DEFAULT 30.0,
    enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    updated_by TEXT,
    updated_at TEXT NOT NULL
)""")
            conn.execute("INSERT INTO ai_provider_configs SELECT * FROM ai_provider_configs_legacy")
            conn.execute("DROP TABLE ai_provider_configs_legacy")
        if "photo_png" not in {row["name"] for row in conn.execute("PRAGMA table_info(creative_assets)")}:
            conn.execute("ALTER TABLE creative_assets ADD COLUMN photo_png BLOB")
        if "archived_at" not in {row["name"] for row in conn.execute("PRAGMA table_info(poster_drafts)")}:
            conn.execute("ALTER TABLE poster_drafts ADD COLUMN archived_at TEXT")
        offering_cols = {r["name"] for r in conn.execute("PRAGMA table_info(offerings)")}
        if "description" not in offering_cols:
            conn.execute("ALTER TABLE offerings ADD COLUMN description TEXT NOT NULL DEFAULT ''")
        if "service_cost_idr" not in offering_cols:
            conn.execute("ALTER TABLE offerings ADD COLUMN service_cost_idr INTEGER")
        if "is_archived" not in offering_cols:
            conn.execute("ALTER TABLE offerings ADD COLUMN is_archived INTEGER NOT NULL DEFAULT 0")
        if "archived_at" not in offering_cols:
            conn.execute("ALTER TABLE offerings ADD COLUMN archived_at TEXT")
        ws_cols = {r["name"] for r in conn.execute("PRAGMA table_info(workspaces)").fetchall()}
        if "is_demo" not in ws_cols:
            conn.execute("ALTER TABLE workspaces ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0")
        if "demo_slug" not in ws_cols:
            conn.execute("ALTER TABLE workspaces ADD COLUMN demo_slug TEXT")
        rows = conn.execute(
            """
            SELECT m.workspace_id, m.offering_id, m.movement_type, m.qty_delta, m.total_cost_idr
            FROM stock_movements m
            WHERE NOT EXISTS (
                SELECT 1 FROM inventory_pools p
                WHERE p.workspace_id = m.workspace_id AND p.offering_id = m.offering_id
            )
            """
        ).fetchall()
        pools: dict[tuple[str, str], list[Any]] = {}
        for r in rows:
            key = (r["workspace_id"], r["offering_id"])
            if key not in pools:
                pools[key] = [Decimal("0"), 0]
            pools[key][0] += Decimal(r["qty_delta"])
            cost = int(r["total_cost_idr"] or 0)
            pools[key][1] += cost if r["movement_type"] == "purchase_in" else -cost
        for (ws_id, off_id), (qty, val) in pools.items():
            conn.execute(
                """
                INSERT OR IGNORE INTO inventory_pools (workspace_id, offering_id, qty_on_hand, total_value_idr)
                VALUES (?, ?, ?, ?)
                """,
                (ws_id, off_id, str(qty.normalize() if qty != 0 else Decimal("0")), val),
            )
        conn.commit()
    return db_path


def init_db(
    db_path: str | DatabaseConfig | None = None,
    *,
    database_url: str | None = None,
    backend: str | None = None,
    auto_migrate: bool | None = None,
) -> str:
    """Initialize SQLite schema or verify/apply versioned PostgreSQL migrations."""
    config = resolve_db_config(db_path=db_path, database_url=database_url, backend=backend)
    if config.backend == "sqlite":
        return _init_sqlite_db(config.target)

    from app.migrations import MigrationError, apply_migrations, verify_migrations_current

    should_auto_migrate = config.auto_migrate if auto_migrate is None else auto_migrate
    raw_conn = _connect_postgres_raw(config)
    try:
        is_current, pending, _ = verify_migrations_current(raw_conn)
        raw_conn.commit()
    except Exception:
        if not raw_conn.closed:
            raw_conn.rollback()
        raise
    finally:
        raw_conn.close()

    if is_current:
        return config.display_target

    if should_auto_migrate:
        apply_migrations(config.target)
        return config.display_target

    raise MigrationError(
        f"Pending PostgreSQL migrations ({', '.join(pending)}). "
        "Jalankan `python3 -m app.migrations up` dengan role migrator terlebih dahulu."
    )


@contextmanager
def db_transaction(
    db_path: str | DatabaseConfig | None = None,
    immediate: bool = False,
    *,
    database_url: str | None = None,
    backend: str | None = None,
    pool: PostgresPoolManager | None = None,
) -> Iterator[_SqliteConnectionAdapter | _PostgresConnectionAdapter]:
    """Yield a connection inside an atomic transaction on either SQLite or PostgreSQL."""
    config = resolve_db_config(db_path=db_path, database_url=database_url, backend=backend)

    if config.backend == "sqlite":
        conn = sqlite3.connect(config.target, timeout=15.0, isolation_level=None)
        conn.row_factory = sqlite3.Row
        adapter = _SqliteConnectionAdapter(conn)
        try:
            conn.execute("PRAGMA foreign_keys = ON;")
            conn.execute("BEGIN IMMEDIATE;" if immediate else "BEGIN;")
            yield adapter
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()
        return

    if pool is not None:
        with pool.connection() as pg_conn:
            try:
                if config.statement_timeout_ms is not None:
                    with pg_conn.cursor() as cur:
                        cur.execute(f"SET LOCAL statement_timeout = {int(config.statement_timeout_ms)}")
                yield _PostgresConnectionAdapter(pg_conn)
                pg_conn.commit()
            except Exception:
                if not pg_conn.closed:
                    pg_conn.rollback()
                raise
        return

    pg_conn = _connect_postgres_raw(config)
    try:
        if config.statement_timeout_ms is not None:
            with pg_conn.cursor() as cur:
                cur.execute(f"SET LOCAL statement_timeout = {int(config.statement_timeout_ms)}")
        yield _PostgresConnectionAdapter(pg_conn)
        pg_conn.commit()
    except Exception:
        if not pg_conn.closed:
            pg_conn.rollback()
        raise
    finally:
        pg_conn.close()

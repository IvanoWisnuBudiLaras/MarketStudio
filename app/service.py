"""Application service layer: tenant isolation, idempotency, WA valuation, and audit."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import secrets
import uuid
from contextlib import nullcontext
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path
from typing import Any, Callable
from zoneinfo import ZoneInfo

from app.ai_copy import TONES, generate_copy
from app.ai_image import (
    STYLES, ImageProvider, configured_provider, normalize_image, provider_error, synthetic_prompt,
)
from app.catalog import render_catalog
from app.creative import (
    BUILTIN_ASSET_MAP,
    DEFAULT_ASSETS_DIR,
    LICENSED_LOCAL_ASSETS,
    SUPPORTED_EXPORT_FORMATS,
    compute_draft_revision_hash,
    encode_png_rgb,
    load_and_verify_asset,
    render_poster_artifact,
    validate_export_request,
    validate_poster_draft_input,
    validate_preview_request,
)
from app.db import (
    DEFAULT_DB_PATH,
    DatabaseConfig,
    PostgresPoolManager,
    db_transaction,
    resolve_db_config,
)
from app.private_demo import (
    INVITE_PREFIX,
    SESSION_DIGEST_PREFIX,
    demo_account,
    require_demo_access,
    reset_token_key,
    session_digest,
)
from app.policies import BASELINE_USER_CAPABILITIES, CAPABILITIES, effective_workspace_capability, is_workspace_role
from app.domain import (
    DEFAULT_TAX_REASON,
    POLICY_VERSION,
    BENCHMARK_SNAPSHOTS,
    DomainError,
    compute_price_benchmark,
    compute_price_simulation,
    ensure_idr_bound,
    is_transaction_write_permitted,
    round_idr,
    validate_benchmark_input,
    validate_business_onboarding_input,
    validate_npwp,
    validate_offering_input,
    validate_password_strength,
    validate_pricing_decision_input,
    validate_purchase_input,
    validate_registration_input,
    validate_sale_input,
    validate_simulation_input,
    validate_workspace_input,
)
from app.mailer import (
    SmtpConfig,
    build_password_reset_email,
    build_verification_email,
    resolve_registration_mode,
    resolve_smtp_config,
    send_auth_email,
)

JAKARTA_TZ = ZoneInfo("Asia/Jakarta")
DEMO_SCENARIO_SLUG = "warung_bakso_sembako_v1"
TOKO_BAHAN_PANGAN_SCENARIO_SLUG = "toko_bahan_pangan_v1"

# Local synthetic principals for baseline development/testing (never real credentials)
SYNTHETIC_PRINCIPALS: dict[str, str] = {
    "synthetic_owner": "dev-owner-pass",
    "actor_a": "dev-a-pass",
    "actor_b": "dev-b-pass",
    "actor_c": "dev-c-pass",
    "actor_operator": "dev-operator-pass",
    "actor_viewer": "dev-viewer-pass",
}


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _is_production_env() -> bool:
    return (os.environ.get("MARKETSTUDIO_ENV") or "").strip().lower() == "production"


def _normalize_occurred_at(raw: Any, provided: bool = False) -> str:
    if not provided and raw is None:
        return _utc_now()
    if not isinstance(raw, str) or not raw.strip():
        raise DomainError(422, "invalid_timestamp", "occurred_at harus berupa string ISO-8601 dengan timezone.")
    try:
        dt = datetime.fromisoformat(raw.replace("Z", "+00:00"))
    except ValueError as exc:
        raise DomainError(422, "invalid_timestamp", f"Format occurred_at tidak valid: {exc}") from exc
    if dt.tzinfo is None:
        raise DomainError(422, "invalid_timestamp", "occurred_at wajib menyertakan timezone/offset (tidak boleh naive).")
    return dt.astimezone(timezone.utc).isoformat()


def _hash_payload(payload: dict[str, Any]) -> str:
    canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def _hash_password(password: str) -> str:
    """Hash password using PBKDF2-HMAC-SHA256 with cryptographically random salt."""
    salt = secrets.token_bytes(16)
    key = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, 600_000)
    salt_b64 = base64.b64encode(salt).decode("ascii")
    key_b64 = base64.b64encode(key).decode("ascii")
    return f"pbkdf2_sha256$600000${salt_b64}${key_b64}"


def _verify_password(password: str, stored_hash: str) -> bool:
    """Verify password against stored PBKDF2 hash using constant-time comparison."""
    try:
        parts = stored_hash.split("$")
        if len(parts) != 4 or parts[0] != "pbkdf2_sha256":
            return False
        iterations = int(parts[1])
        salt = base64.b64decode(parts[2].encode("ascii"))
        expected_key = base64.b64decode(parts[3].encode("ascii"))
        computed_key = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations)
        return hmac.compare_digest(computed_key, expected_key)
    except Exception:
        return False


def _record_audit(
    conn: Any,
    workspace_id: str,
    actor: str,
    action: str,
    entity_type: str,
    entity_id: str,
    payload: dict[str, Any],
) -> None:
    conn.execute(
        """
        INSERT INTO audit_events (
            event_id, workspace_id, actor, action, entity_type, entity_id, payload_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            f"evt_{uuid.uuid4().hex[:12]}",
            workspace_id,
            actor,
            action,
            entity_type,
            entity_id,
            json.dumps(payload, sort_keys=True),
            _utc_now(),
        ),
    )


def _row_to_offering(row: Any) -> dict[str, Any]:
    req_stock = bool(row["requires_stock_movement"])
    keys = row.keys()
    if req_stock:
        raw_qty = row["pool_qty_on_hand"] if "pool_qty_on_hand" in keys else None
        raw_val = row["pool_total_value_idr"] if "pool_total_value_idr" in keys else None
        qty_dec = Decimal(raw_qty) if raw_qty is not None else Decimal("0")
        val_idr = int(raw_val) if raw_val is not None else 0
        qty_on_hand: str | None = format(qty_dec.normalize(), "f") if qty_dec != 0 else "0"
        inventory_value_idr: int | None = val_idr
        wa_unit_cost_idr: int | None = (
            round_idr(Decimal(val_idr) / qty_dec) if qty_dec > 0 else None
        )
    else:
        qty_on_hand = None
        inventory_value_idr = None
        wa_unit_cost_idr = None

    service_cost_idr: int | None = (
        int(row["service_cost_idr"])
        if "service_cost_idr" in keys and row["service_cost_idr"] is not None
        else None
    )
    is_archived: bool = bool(row["is_archived"]) if "is_archived" in keys else False
    archived_at: str | None = row["archived_at"] if "archived_at" in keys else None

    offering_type = row["offering_type"]
    unit_price_idr = int(row["unit_price_idr"])

    unit_cost_idr: int | None = None
    cost_status: str = "unknown"
    cost_source: str = "unknown"
    cost_source_label: str = "Belum diketahui"

    if offering_type == "goods":
        if wa_unit_cost_idr is not None:
            unit_cost_idr = wa_unit_cost_idr
            cost_status = "known"
            cost_source = "inventory_wa"
            cost_source_label = "Saldo Persediaan (WA)"
    elif offering_type == "service":
        if service_cost_idr is not None:
            unit_cost_idr = service_cost_idr
            cost_status = "known"
            cost_source = "service_input"
            cost_source_label = "Biaya Dasar Jasa"
    elif offering_type == "hybrid":
        if wa_unit_cost_idr is not None and service_cost_idr is not None:
            unit_cost_idr = wa_unit_cost_idr + service_cost_idr
            cost_status = "known"
            cost_source = "hybrid"
            cost_source_label = "Kombinasi (WA + Jasa)"
        elif wa_unit_cost_idr is not None:
            unit_cost_idr = wa_unit_cost_idr
            cost_status = "known"
            cost_source = "inventory_wa"
            cost_source_label = "Saldo Persediaan (WA)"
        elif service_cost_idr is not None:
            unit_cost_idr = service_cost_idr
            cost_status = "known"
            cost_source = "service_input"
            cost_source_label = "Biaya Dasar Jasa"

    if unit_cost_idr is not None:
        margin_idr: int | None = unit_price_idr - unit_cost_idr
        margin_pct: float | None = (
            round(((unit_price_idr - unit_cost_idr) / unit_price_idr) * 100, 2)
            if unit_price_idr > 0
            else 0.0
        )
    else:
        margin_idr = None
        margin_pct = None

    return {
        "offering_id": row["offering_id"],
        "workspace_id": row["workspace_id"],
        "name": row["name"],
        "description": row["description"],
        "offering_type": row["offering_type"],
        "unit_price_idr": unit_price_idr,
        "currency": "IDR",
        "unit": row["unit"],
        "requires_stock_movement": req_stock,
        "valuation_method": row["valuation_method"],
        "qty_on_hand": qty_on_hand,
        "inventory_value_idr": inventory_value_idr,
        "wa_unit_cost_idr": wa_unit_cost_idr,
        "service_cost_idr": service_cost_idr,
        "unit_cost_idr": unit_cost_idr,
        "cost_status": cost_status,
        "cost_source": cost_source,
        "cost_source_label": cost_source_label,
        "margin_idr": margin_idr,
        "margin_pct": margin_pct,
        "is_archived": is_archived,
        "archived_at": archived_at,
        "status": "archived" if is_archived else "active",
        "tax_status": row["tax_status"],
        "tax_reason": row["tax_reason"],
        "created_at": row["created_at"],
    }


def _row_to_workspace(row: Any) -> dict[str, Any]:
    keys = row.keys()
    return {
        "workspace_id": row["workspace_id"],
        "name": row["name"],
        "business_type": row["business_type"],
        "currency": row["currency"],
        "timezone": row["timezone"],
        "is_demo": bool(row["is_demo"]) if "is_demo" in keys else False,
        "demo_slug": row["demo_slug"] if "demo_slug" in keys else None,
        "created_at": row["created_at"],
    }


class BaselineService:
    """Modular monolith service for Workspaces, Offerings, Purchases, Sales, and Reports."""

    def __init__(
        self,
        db_path: str | DatabaseConfig | None = None,
        *,
        database_url: str | None = None,
        backend: str | None = None,
        pool: PostgresPoolManager | None = None,
        creative_assets_dir: str | Path | None = None,
        session_principals: dict[str, str] | None = None,
        smtp_config: SmtpConfig | None = None,
        registration_mode: str | None = None,
    ) -> None:
        self.db_config = resolve_db_config(db_path=db_path, database_url=database_url, backend=backend)
        self.backend = self.db_config.backend
        self.db_path = self.db_config.target if self.backend == "sqlite" else self.db_config.display_target
        self._session_principals = SYNTHETIC_PRINCIPALS if session_principals is None else session_principals
        self._smtp_config = smtp_config
        self._registration_mode = registration_mode
        self._pool = pool
        self._owns_pool = False
        self.creative_assets_dir = Path(creative_assets_dir) if creative_assets_dir is not None else DEFAULT_ASSETS_DIR

    def _active_smtp_config(self) -> SmtpConfig | None:
        return self._smtp_config if self._smtp_config is not None else resolve_smtp_config(require_in_production=False)

    def _active_registration_mode(self) -> str:
        if self._registration_mode is not None:
            return self._registration_mode
        return resolve_registration_mode()

    _RUNTIME_DEFAULTS = {
        "maintenance": False, "registration": True, "private_ai": True,
        "spreadsheet": True, "creative": True, "intelligence": True,
    }
    _CAPABILITY_SETTINGS = {"spreadsheet": "spreadsheet", "creative": "creative", "ai": "intelligence"}

    def runtime_setting(self, key: str) -> bool:
        with self._tx() as conn:
            return self._runtime_setting_tx(conn, key)

    def _runtime_setting_tx(self, conn: Any, key: str) -> bool:
        row = conn.execute("SELECT enabled FROM runtime_settings WHERE key = ?", (key,)).fetchone()
        return bool(row["enabled"]) if row else self._RUNTIME_DEFAULTS[key]

    def get_runtime_settings(self, principal: str) -> dict[str, bool]:
        with self._tx() as conn:
            self._assert_super_admin_tx(conn, principal)
            return {**self._RUNTIME_DEFAULTS, **{
                row["key"]: bool(row["enabled"]) for row in conn.execute("SELECT key, enabled FROM runtime_settings").fetchall()
            }}

    def update_runtime_setting(self, principal: str, data: dict[str, Any], request_id: str) -> dict[str, Any]:
        key, enabled, reason = (data.get(name) for name in ("key", "enabled", "reason"))
        if (
            set(data) != {"key", "enabled", "reason", "confirmed"} or data["confirmed"] is not True
            or not isinstance(key, str) or key not in self._RUNTIME_DEFAULTS or type(enabled) is not bool
            or not isinstance(reason, str) or not 1 <= len(reason.strip()) <= 300
        ):
            raise DomainError(422, "invalid_setting", "Pilih pengaturan, isi alasan, dan konfirmasi perubahan.")
        with self._tx(immediate=True) as conn:
            self._assert_super_admin_tx(conn, principal)
            conn.acquire_write_lock(f"settings:{key}")
            previous = self._runtime_setting_tx(conn, key)
            conn.execute(
                "INSERT INTO runtime_settings (key, enabled) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET enabled = excluded.enabled",
                (key, int(enabled)),
            )
            change = {"key": key, "previous": previous, "enabled": enabled, "reason": reason.strip(), "request_id": request_id}
            _record_audit(conn, "system", principal, "system.setting_updated", "setting", key, change)
            return change

    def require_available_for_write(self) -> None:
        if self.runtime_setting("maintenance"):
            raise DomainError(503, "maintenance_mode", "MarketStudio sementara dalam mode baca-saja.")

    def _can_access_unverified(self, conn: Any, user_id: str) -> bool:
        if self._active_registration_mode() != "trial":
            return False
        return bool(conn.execute(
            "SELECT event_id FROM audit_events WHERE action = ? AND entity_type = ? AND entity_id = ? LIMIT 1",
            ("auth.trial_registered", "user", user_id),
        ).fetchone())

    def close(self) -> None:
        """Close owned database pool resources cleanly."""
        if self._owns_pool and self._pool is not None:
            self._pool.close()
            self._owns_pool = False

    def _tx(self, immediate: bool = False):
        return db_transaction(self.db_config, immediate=immediate, pool=self._pool)

    def create_session(self, actor_id: str, passcode: str = "") -> dict[str, Any]:
        if _is_production_env():
            raise DomainError(403, "dev_auth_disabled", "Login identitas pengembang dinonaktifkan pada mode produksi.")
        clean_actor = actor_id.strip() if isinstance(actor_id, str) else ""
        expected = self._session_principals.get(clean_actor)
        is_dev_superadmin = (
            os.environ.get("MARKETSTUDIO_ENV") == "development"
            and clean_actor == "superadmin"
            and isinstance(passcode, str)
            and hmac.compare_digest(passcode.encode(), b"password")
        )
        if not is_dev_superadmin and (not expected or not isinstance(passcode, str) or not hmac.compare_digest(passcode.encode(), expected.encode())):
            raise DomainError(401, "unauthenticated", "Kredensial principal tidak valid.")
        token = f"sess_{uuid.uuid4().hex}"
        created_at = _utc_now()
        with self._tx(immediate=True) as conn:
            conn.execute(
                "INSERT INTO sessions (token, actor_id, created_at, revoked_at) VALUES (?, ?, ?, NULL)",
                (token, clean_actor, created_at),
            )
        return {"token": token, "actor_id": clean_actor, "created_at": created_at}

    def resolve_session(self, token: str | None) -> str:
        if not token:
            raise DomainError(401, "unauthenticated", "Session token wajib disertakan.")
        with self._tx() as conn:
            row = conn.execute(
                "SELECT token, actor_id, revoked_at, created_at FROM sessions WHERE token IN (?, ?)",
                (token, session_digest(token)),
            ).fetchone()
            if token.startswith(SESSION_DIGEST_PREFIX) or not row or row["revoked_at"] is not None:
                raise DomainError(401, "unauthenticated", "Session tidak valid atau telah dicabut.")
            if row["created_at"]:
                created_ts = datetime.fromisoformat(str(row["created_at"]).replace("Z", "+00:00"))
                if created_ts.tzinfo is None:
                    created_ts = created_ts.replace(tzinfo=timezone.utc)
                if (datetime.now(timezone.utc) - created_ts).total_seconds() > 604800:
                    raise DomainError(401, "session_expired", "Session telah kedaluwarsa. Silakan masuk kembali.")
            actor_id = str(row["actor_id"])
            if _is_production_env() and not actor_id.startswith("usr_"):
                raise DomainError(401, "unauthenticated", "Session tidak valid atau telah dicabut.")
            if actor_id.startswith("usr_"):
                user = conn.execute(
                    "SELECT status, is_email_verified FROM users WHERE user_id = ?",
                    (actor_id,),
                ).fetchone()
                if not user or user["status"] != "active" or (not bool(user["is_email_verified"]) and not self._can_access_unverified(conn, actor_id)):
                    raise DomainError(401, "unauthenticated", "Session tidak valid atau akun belum terverifikasi.")
                if self.backend == "postgres":
                    demo = demo_account(conn, actor_id)
                    require_demo_access(demo, status_code=401)
                    if demo:
                        activity_cutoff = (datetime.now(timezone.utc) - timedelta(minutes=1)).isoformat()
                        conn.execute("""
                            UPDATE sessions SET demo_last_activity = ?
                            WHERE token = ? AND demo_session_id IS NOT NULL AND revoked_at IS NULL
                                AND demo_last_activity <= ?
                        """, (_utc_now(), row["token"], activity_cutoff))
            return actor_id

    def require_admin_mfa(self, token: str | None, principal: str) -> None:
        from app.admin_auth import admin_totp_secret

        with self._tx() as conn:
            self._assert_super_admin_tx(conn, principal)
            row = conn.execute(
                "SELECT admin_mfa_verified_at FROM sessions WHERE token = ? AND actor_id = ? AND revoked_at IS NULL",
                (token, principal),
            ).fetchone()
        if admin_totp_secret() and row and row["admin_mfa_verified_at"]:
            verified = datetime.fromisoformat(str(row["admin_mfa_verified_at"]))
            if timedelta() <= datetime.now(timezone.utc) - verified <= timedelta(hours=8):
                return
        raise DomainError(401, "admin_mfa_required", "Masuk kembali dengan kode authenticator administrator.")

    def revoke_session(self, token: str) -> None:
        """Revoke active session token."""
        if not token or token.startswith(SESSION_DIGEST_PREFIX):
            return
        with self._tx(immediate=True) as conn:
            conn.execute(
                "UPDATE sessions SET revoked_at = ? WHERE token IN (?, ?) AND revoked_at IS NULL",
                (_utc_now(), token, session_digest(token)),
            )

    def _update_rate_limit(
        self, conn: Any, key: str, max_attempts: int, window_seconds: int, block_seconds: int,
    ) -> DomainError | None:
        conn.acquire_write_lock(f"rate:{key}")
        now = datetime.now(timezone.utc)
        row = conn.execute(
            "SELECT attempt_count, last_attempt_at, blocked_until FROM auth_rate_limits WHERE key = ?", (key,),
        ).fetchone()
        count = 1
        if row:
            if row["blocked_until"]:
                until = datetime.fromisoformat(row["blocked_until"])
                if now < until:
                    seconds = int((until - now).total_seconds()) + 1
                    return DomainError(429, "rate_limited", f"Terlalu banyak percobaan. Coba lagi dalam {seconds} detik.")
            elif now - datetime.fromisoformat(row["last_attempt_at"]) < timedelta(seconds=window_seconds):
                count = int(row["attempt_count"]) + 1

        blocked = count >= max_attempts
        until = (now + timedelta(seconds=block_seconds)).isoformat() if blocked else None
        conn.execute(
            """INSERT INTO auth_rate_limits (key, attempt_count, last_attempt_at, blocked_until) VALUES (?, ?, ?, ?)
               ON CONFLICT (key) DO UPDATE SET attempt_count = excluded.attempt_count,
                   last_attempt_at = excluded.last_attempt_at, blocked_until = excluded.blocked_until""",
            (key, count, now.isoformat(), until),
        )
        if blocked:
            return DomainError(429, "rate_limited", f"Terlalu banyak percobaan. Coba lagi dalam {block_seconds} detik.")
        return None

    def _enforce_rate_limits(self, *limits: tuple[str, int, int, int]) -> None:
        with self._tx(immediate=True) as conn:
            for limit in limits:
                error = self._update_rate_limit(conn, *limit)
                if error is not None:
                    break
            else:
                return
        # Commit the decision before returning a denial to the caller.
        raise error

    def _clear_rate_limit(self, conn: Any, key: str) -> None:
        conn.acquire_write_lock(f"rate:{key}")
        conn.execute("DELETE FROM auth_rate_limits WHERE key = ? AND blocked_until IS NULL", (key,))

    def register_user(
        self,
        payload: dict[str, Any],
        post_insert_hook: Callable[[Any, dict[str, Any]], None] | None = None,
        trial_client: str = "local",
    ) -> dict[str, Any]:
        """Register a user, with an optional NPWP."""
        if self._active_registration_mode() == "closed" or not self.runtime_setting("registration"):
            raise DomainError(
                403,
                "registration_closed",
                "Pendaftaran mandiri dinonaktifkan pada mode akses admin-only. Hubungi admin sistem.",
            )
        is_prod = _is_production_env()
        smtp_cfg = self._active_smtp_config()
        if is_prod and smtp_cfg is None and self._active_registration_mode() != "trial":
            raise DomainError(503, "email_delivery_unconfigured", "Konfigurasi pengiriman email (SMTP) produksi belum tersedia.")

        full_name, npwp_digits, npwp_masked, email, password = validate_registration_input(payload, npwp_optional=True)
        if self._active_registration_mode() == "trial":
            with self._tx() as conn:
                if conn.execute("SELECT user_id FROM users WHERE email = ?", (email,)).fetchone():
                    raise DomainError(409, "email_already_registered", "Alamat email sudah terdaftar.", {"email": "Email sudah digunakan."})
            client_key = hashlib.sha256(trial_client.encode("utf-8")).hexdigest()
            bucket = datetime.now(timezone.utc).strftime("trial_registration:%Y%m%d%H:") + client_key
            with self._tx(immediate=True) as rate_conn:
                rate_conn.acquire_write_lock(f"trial_registration_budget:{client_key}")
                row = rate_conn.execute("SELECT attempt_count FROM auth_rate_limits WHERE key = ?", (bucket,)).fetchone()
                limited = bool(row and int(row["attempt_count"]) >= 5)
                if not limited:
                    if row:
                        rate_conn.execute("UPDATE auth_rate_limits SET attempt_count = attempt_count + 1, last_attempt_at = ? WHERE key = ?", (_utc_now(), bucket))
                    else:
                        rate_conn.execute("INSERT INTO auth_rate_limits (key, attempt_count, last_attempt_at, blocked_until) VALUES (?, 1, ?, NULL)", (bucket, _utc_now()))
            if limited:
                raise DomainError(429, "rate_limited", "Batas pendaftaran trial sementara tercapai. Coba lagi nanti.")
        password_hash = _hash_password(password)
        npwp_digest = hashlib.sha256(npwp_digits.encode("utf-8")).hexdigest() if npwp_digits is not None else None
        npwp_encrypted = base64.b64encode(npwp_digits.encode("utf-8")).decode("ascii") if npwp_digits is not None else None

        with self._tx(immediate=True) as conn:
            if self._active_registration_mode() == "trial":
                conn.acquire_write_lock("trial_registration_capacity")
                count = conn.execute("SELECT COUNT(*) AS n FROM audit_events a JOIN users u ON u.user_id = a.entity_id WHERE a.action = ? AND a.entity_type = ?", ("auth.trial_registered", "user")).fetchone()
                if int(count["n"]) >= 100:
                    raise DomainError(429, "trial_capacity_reached", "Kapasitas akun trial telah tercapai.")
            conn.acquire_write_lock(f"auth_user:{email}")
            # Check unique email
            existing_email = conn.execute("SELECT user_id FROM users WHERE email = ?", (email,)).fetchone()
            if existing_email:
                raise DomainError(409, "email_already_registered", "Alamat email sudah terdaftar.", {"email": "Email sudah digunakan."})

            # Check unique NPWP
            existing_npwp = conn.execute("SELECT tax_identity_id FROM tax_identities WHERE npwp_digest = ?", (npwp_digest,)).fetchone() if npwp_digest is not None else None
            if existing_npwp:
                raise DomainError(409, "npwp_already_registered", "NPWP sudah terdaftar pada akun lain.", {"npwp": "NPWP sudah terdaftar."})

            user_id = f"usr_{uuid.uuid4().hex[:12]}"
            tax_identity_id = f"tax_{uuid.uuid4().hex[:12]}"
            now = _utc_now()

            conn.execute(
                """
                INSERT INTO users (user_id, full_name, email, password_hash, is_email_verified, status, created_at, updated_at)
                VALUES (?, ?, ?, ?, 0, 'active', ?, ?)
                """,
                (user_id, full_name, email, password_hash, now, now),
            )
            from app.policies import BASELINE_USER_CAPABILITIES
            for capability in BASELINE_USER_CAPABILITIES:
                conn.execute("INSERT INTO user_feature_entitlements (user_id, feature_key, enabled) VALUES (?, ?, ?)", (user_id, capability, True))

            if npwp_digest is not None:
                conn.execute(
                    """
                    INSERT INTO tax_identities (tax_identity_id, user_id, npwp_masked, npwp_encrypted, npwp_digest, issuing_country, identity_type, validation_status, created_at)
                    VALUES (?, ?, ?, ?, ?, 'ID', 'individual', 'format_valid', ?)
                    """,
                    (tax_identity_id, user_id, npwp_masked, npwp_encrypted, npwp_digest, now),
                )

            # Issue email verification token (valid 24 hours)
            token = secrets.token_urlsafe(32)
            expires_at = (datetime.now(timezone.utc) + timedelta(hours=24)).isoformat()
            conn.execute(
                """
                INSERT INTO email_verification_tokens (token, user_id, email, expires_at, consumed_at, created_at)
                VALUES (?, ?, ?, ?, NULL, ?)
                """,
                (token, user_id, email, expires_at, now),
            )

            result: dict[str, Any] = {
                "user_id": user_id,
                "full_name": full_name,
                "email": email,
                "npwp_masked": npwp_masked,
                "is_email_verified": False,
                "verification_sent": smtp_cfg is not None,
                "created_at": now,
            }
            if post_insert_hook is not None:
                post_insert_hook(conn, result)

            if self._active_registration_mode() == "trial":
                _record_audit(conn, "system", user_id, "auth.trial_registered", "user", user_id, {})
                result["login_allowed_without_verification"] = True
            if smtp_cfg is not None:
                subject, text_body = build_verification_email(
                    full_name=full_name,
                    token=token,
                    app_base_url=smtp_cfg.app_base_url,
                )
                send_auth_email(smtp_cfg, to_email=email, subject=subject, text_body=text_body)
            elif not is_prod and self._active_registration_mode() != "trial":
                result["verification_token"] = token

            return result

    def provision_admin_user(
        self,
        *,
        full_name: str,
        npwp: str | None = None,
        email: str,
        password: str,
        workspace_name: str | None = None,
        business_type: str = "hybrid",
        demo_slot: int | None = None,
    ) -> dict[str, Any]:
        """Provision a verified active admin user via server-side CLI without SMTP or public auto-verification."""
        clean_name, npwp_digits, npwp_masked, clean_email, valid_password = validate_registration_input(
            {
                "full_name": full_name,
                "npwp": npwp,
                "email": email,
                "password": password,
            },
            npwp_optional=True,
        )
        password_hash = _hash_password(valid_password)
        npwp_digest = hashlib.sha256(npwp_digits.encode("utf-8")).hexdigest() if npwp_digits is not None else None
        npwp_encrypted = base64.b64encode(npwp_digits.encode("utf-8")).decode("ascii") if npwp_digits is not None else None

        with self._tx(immediate=True) as conn:
            conn.acquire_write_lock(f"auth_user:{clean_email}")
            if conn.execute("SELECT user_id FROM users WHERE email = ?", (clean_email,)).fetchone():
                raise DomainError(409, "email_already_registered", "Alamat email sudah terdaftar.", {"email": "Email sudah digunakan."})
            if npwp_digest is not None and conn.execute("SELECT tax_identity_id FROM tax_identities WHERE npwp_digest = ?", (npwp_digest,)).fetchone():
                raise DomainError(409, "npwp_already_registered", "NPWP sudah terdaftar pada akun lain.", {"npwp": "NPWP sudah terdaftar."})

            user_id = f"usr_{uuid.uuid4().hex[:12]}"
            now = _utc_now()

            conn.execute(
                """
                INSERT INTO users (user_id, full_name, email, password_hash, is_email_verified, status, created_at, updated_at)
                VALUES (?, ?, ?, ?, 1, 'active', ?, ?)
                """,
                (user_id, clean_name, clean_email, password_hash, now, now),
            )
            from app.policies import BASELINE_USER_CAPABILITIES
            for capability in BASELINE_USER_CAPABILITIES:
                conn.execute("INSERT INTO user_feature_entitlements (user_id, feature_key, enabled) VALUES (?, ?, ?)", (user_id, capability, True))
            if npwp_digest is not None:
                conn.execute(
                    """
                    INSERT INTO tax_identities (tax_identity_id, user_id, npwp_masked, npwp_encrypted, npwp_digest, issuing_country, identity_type, validation_status, created_at)
                    VALUES (?, ?, ?, ?, ?, 'ID', 'individual', 'format_valid', ?)
                    """,
                    (f"tax_{uuid.uuid4().hex[:12]}", user_id, npwp_masked, npwp_encrypted, npwp_digest, now),
                )
            if demo_slot is not None:
                conn.execute("INSERT INTO private_demo_accounts (slot, user_id) VALUES (?, ?)", (demo_slot, user_id))
            _record_audit(
                conn,
                "system",
                user_id,
                "auth.admin_provisioned",
                "user",
                user_id,
                {"email": clean_email, "npwp_masked": npwp_masked} if demo_slot is None else {},
            )

        workspace_info: dict[str, Any] | None = None
        if workspace_name and workspace_name.strip():
            workspace_info = self.complete_business_onboarding(
                user_id,
                {"business_name": workspace_name.strip(), "business_type": business_type},
            )

        return {
            "user_id": user_id,
            "full_name": clean_name,
            "email": clean_email,
            "npwp_masked": npwp_masked,
            "is_email_verified": True,
            "status": "active",
            "workspace": workspace_info,
        }

    def verify_email(self, token: str) -> dict[str, Any]:
        """Verify email using single-use time-bound verification token."""
        if self._active_registration_mode() == "closed" or not self.runtime_setting("registration"):
            raise DomainError(
                403,
                "registration_closed",
                "Verifikasi email mandiri dinonaktifkan pada mode akses admin-only.",
            )
        if not isinstance(token, str) or not token.strip():
            raise DomainError(422, "invalid_token", "Token verifikasi wajib diisi.")
        clean_token = token.strip()

        with self._tx(immediate=True) as conn:
            lock = " FOR UPDATE" if self.backend == "postgres" else ""
            row = conn.execute(
                """
                SELECT token, user_id, email, expires_at, consumed_at
                FROM email_verification_tokens
                WHERE token = ?
                """ + lock,
                (clean_token,),
            ).fetchone()
            if not row:
                raise DomainError(404, "token_not_found", "Token verifikasi tidak valid atau tidak ditemukan.")
            if row["consumed_at"] is not None:
                raise DomainError(409, "token_consumed", "Token verifikasi sudah digunakan.")

            now_dt = datetime.now(timezone.utc)
            expires_dt = datetime.fromisoformat(row["expires_at"].replace("Z", "+00:00"))
            if now_dt >= expires_dt:
                raise DomainError(410, "token_expired", "Token verifikasi telah kedaluwarsa. Silakan minta token baru.")

            now = _utc_now()
            user_id = str(row["user_id"])
            conn.execute("UPDATE email_verification_tokens SET consumed_at = ? WHERE token = ?", (now, clean_token))
            conn.execute("UPDATE users SET is_email_verified = 1, updated_at = ? WHERE user_id = ?", (now, user_id))

            # Auto-create session on email verification
            session_token = f"sess_{uuid.uuid4().hex}"
            conn.execute(
                "INSERT INTO sessions (token, actor_id, created_at, revoked_at) VALUES (?, ?, ?, NULL)",
                (session_token, user_id, now),
            )

            user = conn.execute("SELECT full_name, email FROM users WHERE user_id = ?", (user_id,)).fetchone()
            return {
                "verified": True,
                "user_id": user_id,
                "email": user["email"],
                "full_name": user["full_name"],
                "session_token": session_token,
            }

    def login_user(
        self, payload: dict[str, Any], *, connection: tuple[str | None, str | None] = (None, None),
    ) -> dict[str, Any]:
        """Authenticate user via email and password with rate-limiting."""
        email_raw = payload.get("email")
        password_raw = payload.get("password")
        if not isinstance(email_raw, str) or not email_raw.strip() or not isinstance(password_raw, str) or not password_raw:
            raise DomainError(422, "validation_error", "Email dan password wajib diisi.")
        email = email_raw.strip().lower()
        if len(email) > 254:
            raise DomainError(422, "validation_error", "Alamat email terlalu panjang.")

        rate_key = f"login:{email}"
        self._enforce_rate_limits((rate_key, 5, 300, 900))

        with self._tx(immediate=True) as conn:
            # Serialize authentication with a password reset updating the same user row.
            lock = " FOR UPDATE" if self.backend == "postgres" else ""
            user = conn.execute("SELECT * FROM users WHERE email = ?" + lock, (email,)).fetchone()
            if not user or not _verify_password(password_raw, user["password_hash"]):
                raise DomainError(401, "invalid_credentials", "Email atau password salah.")

            if user["status"] != "active":
                raise DomainError(403, "account_suspended", "Akun Anda telah dinonaktifkan.")

            if not bool(user["is_email_verified"]) and not self._can_access_unverified(conn, str(user["user_id"])):
                raise DomainError(
                    403,
                    "email_not_verified",
                    "Email belum diverifikasi. Periksa kotak masuk Anda untuk kode verifikasi.",
                )

            user_id = str(user["user_id"])
            demo = demo_account(conn, user_id) if self.backend == "postgres" else None
            require_demo_access(demo)
            mfa_verified_at = None
            if _is_production_env() and conn.execute(
                "SELECT 1 FROM user_security_roles WHERE user_id = ? AND global_role = 'SUPER_ADMIN'", (user_id,),
            ).fetchone():
                from app.admin_auth import verified_counter

                counter = verified_counter(payload.get("totp_code"))
                key = f"admin_mfa:{user_id}"
                conn.acquire_write_lock(key)
                previous = conn.execute("SELECT attempt_count FROM auth_rate_limits WHERE key = ?", (key,)).fetchone()
                if previous and counter <= previous["attempt_count"]:
                    raise DomainError(403, "admin_mfa_required", "Gunakan kode authenticator baru.")
                mfa_verified_at = _utc_now()
                conn.execute(
                    """INSERT INTO auth_rate_limits (key, attempt_count, last_attempt_at) VALUES (?, ?, ?)
                       ON CONFLICT (key) DO UPDATE SET attempt_count = excluded.attempt_count, last_attempt_at = excluded.last_attempt_at""",
                    (key, counter, mfa_verified_at),
                )
            self._clear_rate_limit(conn, rate_key)
            token = f"sess_{uuid.uuid4().hex}"
            now = _utc_now()
            stored_token = session_digest(token) if demo else token
            conn.execute(
                "INSERT INTO sessions (token, actor_id, created_at, revoked_at, admin_mfa_verified_at) VALUES (?, ?, ?, NULL, ?)",
                (stored_token, user_id, now, mfa_verified_at),
            )

            if demo:
                conn.execute("""
                    UPDATE sessions SET demo_session_id = ?, demo_ip = ?, demo_user_agent = ?, demo_last_activity = ?
                    WHERE token = ?
                """, (uuid.uuid4().hex, *connection, now, stored_token))

            # Get user tax identity masked
            tax = conn.execute("SELECT npwp_masked FROM tax_identities WHERE user_id = ?", (user_id,)).fetchone()

            # Check if user has an existing workspace
            memberships = conn.execute(
                """
                SELECT w.workspace_id, w.name, w.business_type, m.role
                FROM workspace_memberships m
                JOIN workspaces w ON w.workspace_id = m.workspace_id
                WHERE m.actor_id = ? AND m.revoked_at IS NULL
                ORDER BY w.created_at ASC, w.workspace_id ASC
                """,
                (user_id,),
            ).fetchall()
            ws_membership = next((row for row in memberships if is_workspace_role(row["role"])
                                  and (not demo or row["workspace_id"] == demo["workspace_id"])), None)

            workspace_info = None
            if ws_membership:
                workspace_info = {
                    "workspace_id": ws_membership["workspace_id"],
                    "name": ws_membership["name"],
                    "business_type": ws_membership["business_type"],
                    "role": ws_membership["role"],
                }

            return {
                "token": token,
                "user_id": user_id,
                "actor_id": user_id,
                "full_name": user["full_name"],
                "email": user["email"],
                "npwp_masked": tax["npwp_masked"] if tax else None,
                "is_email_verified": bool(user["is_email_verified"]),
                "workspace": workspace_info,
                "created_at": now,
            }

    def request_password_reset(self, payload: dict[str, Any]) -> dict[str, Any]:
        """Request a password reset token. Anti-enumeration: returns identical message even if email not found."""
        if self._active_registration_mode() == "closed" or not self.runtime_setting("registration"):
            raise DomainError(
                403,
                "registration_closed",
                "Reset kata sandi mandiri dinonaktifkan pada mode akses admin-only. Hubungi admin sistem.",
            )
        is_prod = _is_production_env()
        smtp_cfg = self._active_smtp_config()
        if is_prod and smtp_cfg is None:
            raise DomainError(503, "email_delivery_unconfigured", "Konfigurasi pengiriman email (SMTP) produksi belum tersedia.")

        email_raw = payload.get("email")
        if not isinstance(email_raw, str) or not email_raw.strip():
            raise DomainError(422, "validation_error", "Email wajib diisi.", {"email": "Email wajib diisi."})
        email = email_raw.strip().lower()
        if len(email) > 254:
            raise DomainError(422, "validation_error", "Alamat email terlalu panjang.")
        self._enforce_rate_limits((f"password_reset:account:{email}", 4, 300, 900), ("password_reset:global", 31, 60, 60))

        with self._tx(immediate=True) as conn:
            user = conn.execute("SELECT user_id, full_name FROM users WHERE email = ? AND status = 'active'", (email,)).fetchone()
            token = None
            if user and not (self.backend == "postgres" and demo_account(conn, user["user_id"])):
                token = secrets.token_urlsafe(32)
                now = _utc_now()
                expires_at = (datetime.now(timezone.utc) + timedelta(hours=1)).isoformat()
                conn.execute("""
                    INSERT INTO password_reset_tokens (token, user_id, expires_at, consumed_at, created_at)
                    VALUES (?, ?, ?, NULL, ?)
                """, (token, user["user_id"], expires_at, now))
                if smtp_cfg is not None:
                    subject, text_body = build_password_reset_email(
                        full_name=str(user["full_name"]), token=token, app_base_url=smtp_cfg.app_base_url,
                    )
                    send_auth_email(smtp_cfg, to_email=email, subject=subject, text_body=text_body)
            expose_test_token = (
                not is_prod
                and smtp_cfg is None
                and os.getenv("MARKETSTUDIO_EXPOSE_TEST_RESET_TOKEN", "") == "1"
            )
            return {
                "message": "Jika alamat email terdaftar, instruksi reset password telah dikirimkan.",
                **({"reset_token": token} if expose_test_token else {}),
            }

    def reset_password(self, payload: dict[str, Any], *, demo_invitation: bool = False) -> dict[str, Any]:
        """Reset password using valid reset token."""
        if not demo_invitation and (self._active_registration_mode() == "closed" or not self.runtime_setting("registration")):
            raise DomainError(
                403,
                "registration_closed",
                "Reset kata sandi mandiri dinonaktifkan pada mode akses admin-only. Hubungi admin sistem.",
            )
        token_raw = payload.get("token")
        password_raw = payload.get("new_password", payload.get("password"))
        if not isinstance(token_raw, str) or not token_raw.strip():
            raise DomainError(422, "validation_error", "Token reset password wajib diisi.")
        invitation_token = token_raw.strip()
        if invitation_token.startswith(INVITE_PREFIX) != demo_invitation or (demo_invitation and self.backend != "postgres"):
            raise DomainError(404, "token_not_found", "Token reset password tidak valid atau tidak ditemukan.")
        if demo_invitation:
            self._enforce_rate_limits(("demo_invite:global", 40, 60, 60))
        clean_token = reset_token_key(invitation_token)
        new_password = validate_password_strength(password_raw)
        new_hash = _hash_password(new_password)

        with self._tx(immediate=True) as conn:
            lock = " FOR UPDATE" if self.backend == "postgres" else ""
            if self.backend == "postgres":
                # Take the user lock before the token lock, as demo reassignments do.
                owner = conn.execute("""
                    SELECT u.user_id, u.status FROM users u
                    JOIN password_reset_tokens t ON t.user_id = u.user_id
                    WHERE t.token = ? FOR UPDATE OF u
                """, (clean_token,)).fetchone()
                if owner:
                    demo = demo_account(conn, owner["user_id"])
                    if bool(demo) != demo_invitation:
                        raise DomainError(404, "token_not_found", "Token reset password tidak valid atau tidak ditemukan.")
                    require_demo_access(demo)
                    if demo and owner["status"] != "active":
                        raise DomainError(403, "account_suspended", "Akun Anda telah dinonaktifkan.")
            row = conn.execute(
                """
                SELECT token, user_id, expires_at, consumed_at
                FROM password_reset_tokens
                WHERE token = ?
                """ + lock,
                (clean_token,),
            ).fetchone()
            if not row:
                raise DomainError(404, "token_not_found", "Token reset password tidak valid atau tidak ditemukan.")
            if row["consumed_at"] is not None:
                raise DomainError(409, "token_consumed", "Token reset password sudah digunakan.")

            now_dt = datetime.now(timezone.utc)
            expires_dt = datetime.fromisoformat(row["expires_at"].replace("Z", "+00:00"))
            if now_dt >= expires_dt:
                raise DomainError(410, "token_expired", "Token reset password telah kedaluwarsa.")

            now = _utc_now()
            user_id = str(row["user_id"])
            conn.execute("UPDATE password_reset_tokens SET consumed_at = ? WHERE token = ?", (now, clean_token))
            conn.execute("UPDATE users SET password_hash = ?, updated_at = ? WHERE user_id = ?", (new_hash, now, user_id))
            # Revoke all active sessions for this user on password reset
            conn.execute("UPDATE sessions SET revoked_at = ? WHERE actor_id = ? AND revoked_at IS NULL", (now, user_id))

            return {"message": "Password berhasil diubah. Silakan masuk kembali dengan password baru Anda."}

    def get_current_user_profile(self, user_id: str) -> dict[str, Any]:
        """Fetch current user profile and bound workspace details."""
        with self._tx() as conn:
            user = conn.execute("SELECT * FROM users WHERE user_id = ?", (user_id,)).fetchone()
            if not user:
                raise DomainError(404, "user_not_found", "Pengguna tidak ditemukan.")

            tax = conn.execute("SELECT * FROM tax_identities WHERE user_id = ?", (user_id,)).fetchone()
            workspaces = conn.execute(
                """
                SELECT w.*, m.role FROM workspaces w
                JOIN workspace_memberships m ON m.workspace_id = w.workspace_id
                WHERE m.actor_id = ? AND m.revoked_at IS NULL
                ORDER BY w.created_at ASC
                """,
                (user_id,),
            ).fetchall()

            demo = demo_account(conn, user_id) if self.backend == "postgres" else None
            return {
                "user_id": user["user_id"],
                "full_name": user["full_name"],
                "email": user["email"],
                "is_email_verified": bool(user["is_email_verified"]),
                "tax_identity": {
                    "npwp_masked": tax["npwp_masked"] if tax else None,
                    "validation_status": tax["validation_status"] if tax else None,
                    "issuing_country": tax["issuing_country"] if tax else "ID",
                } if tax else None,
                "workspaces": [_row_to_workspace(w) for w in workspaces if is_workspace_role(w["role"])
                               and (not demo or w["workspace_id"] == demo["workspace_id"])],
            }

    def complete_business_onboarding(
        self,
        user_id: str,
        payload: dict[str, Any],
        post_insert_hook: Callable[[Any, dict[str, Any]], None] | None = None,
        *,
        private_demo: bool = False,
    ) -> dict[str, Any]:
        """Onboard business workspace bound to user (One Account, One Business)."""
        b_name, b_category, b_type, country, currency = validate_business_onboarding_input(payload)

        with self._tx(immediate=True) as conn:
            conn.acquire_write_lock(f"onboarding:{user_id}")
            demo = demo_account(conn, user_id) if self.backend == "postgres" else None
            if bool(demo) != private_demo:
                raise DomainError(403, "demo_workspace_restricted", "Workspace demo ditetapkan saat provisioning.")
            user = conn.execute("SELECT user_id, is_email_verified FROM users WHERE user_id = ?", (user_id,)).fetchone()
            if not user:
                raise DomainError(404, "user_not_found", "Pengguna tidak ditemukan.")
            if not bool(user["is_email_verified"]) and not self._can_access_unverified(conn, user_id):
                raise DomainError(403, "email_not_verified", "Email harus diverifikasi sebelum membuat profil usaha.")

            # Rule: One Account, One Business
            existing_ws = conn.execute(
                """
                SELECT w.workspace_id FROM workspaces w
                JOIN workspace_memberships m ON m.workspace_id = w.workspace_id
                WHERE m.actor_id = ? AND m.role = 'owner' AND m.revoked_at IS NULL
                """,
                (user_id,),
            ).fetchone()
            if existing_ws:
                raise DomainError(409, "business_already_exists", "Akun ini sudah memiliki ruang kerja usaha terdaftar.")

            workspace_id = f"ws_{uuid.uuid4().hex[:12]}"
            created_at = _utc_now()

            conn.execute(
                """
                INSERT INTO workspaces (workspace_id, name, business_type, currency, timezone, created_at)
                VALUES (?, ?, ?, ?, 'Asia/Jakarta', ?)
                """,
                (workspace_id, b_name, b_type, currency, created_at),
            )

            conn.execute(
                """
                INSERT INTO workspace_memberships (workspace_id, actor_id, role, created_at, revoked_at)
                VALUES (?, ?, 'owner', ?, NULL)
                """,
                (workspace_id, user_id, created_at),
            )

            if demo:
                conn.execute("UPDATE workspaces SET is_demo = ? WHERE workspace_id = ?", (True, workspace_id))
                conn.execute("UPDATE private_demo_accounts SET workspace_id = ? WHERE user_id = ?", (workspace_id, user_id))
            result = {
                "workspace_id": workspace_id,
                "name": b_name,
                "business_category": b_category,
                "business_type": b_type,
                "country": country,
                "currency": currency,
                "timezone": "Asia/Jakarta",
                "is_demo": bool(demo),
                "created_at": created_at,
            }
            if post_insert_hook is not None:
                post_insert_hook(conn, result)
            _record_audit(conn, workspace_id, user_id, "business.onboarded", "workspace", workspace_id, result)
            return result


    def add_membership(
        self,
        workspace_id: str,
        actor_id: str,
        role: str = "member",
    ) -> None:
        # ponytail: direct membership provisioning for baseline and test lifecycle; upgrade to formal invitation flow in #31
        with self._tx(immediate=True) as conn:
            conn.acquire_write_lock(f"workspace:{workspace_id}")
            ws = conn.execute(
                "SELECT workspace_id FROM workspaces WHERE workspace_id = ?",
                (workspace_id,),
            ).fetchone()
            if not ws:
                raise DomainError(404, "workspace_not_found", "Workspace tidak ditemukan.")
            created_at = _utc_now()
            conn.execute(
                "DELETE FROM workspace_memberships WHERE workspace_id = ? AND actor_id = ?",
                (workspace_id, actor_id),
            )
            conn.execute(
                """
                INSERT INTO workspace_memberships (workspace_id, actor_id, role, created_at, revoked_at)
                VALUES (?, ?, ?, ?, NULL)
                """,
                (workspace_id, actor_id, role, created_at),
            )

    def set_membership_role(
        self,
        workspace_id: str,
        actor_id: str,
        role: str,
    ) -> None:
        """Set or update workspace membership role for an actor."""
        self.add_membership(workspace_id, actor_id, role=role)

    def get_membership_role(
        self,
        workspace_id: str,
        actor_id: str,
    ) -> str | None:
        """Return the active role for an actor in a workspace, or None if not an active member."""
        with self._tx() as conn:
            row = conn.execute(
                """
                SELECT role, revoked_at FROM workspace_memberships
                WHERE workspace_id = ? AND actor_id = ?
                """,
                (workspace_id, actor_id),
            ).fetchone()
            if not row or row["revoked_at"] is not None or not is_workspace_role(row["role"]):
                return None
            return str(row["role"])

    def revoke_membership(self, workspace_id: str, actor_id: str) -> None:
        with self._tx(immediate=True) as conn:
            conn.acquire_write_lock(f"workspace:{workspace_id}")
            conn.execute(
                "UPDATE workspace_memberships SET revoked_at = ? WHERE workspace_id = ? AND actor_id = ?",
                (_utc_now(), workspace_id, actor_id),
            )

    def list_workspaces(self, actor_id: str) -> list[dict[str, Any]]:
        with self._tx() as conn:
            rows = conn.execute(
                """
                SELECT w.*, m.role AS membership_role FROM workspaces w
                JOIN workspace_memberships m ON m.workspace_id = w.workspace_id
                WHERE m.actor_id = ? AND m.revoked_at IS NULL
                ORDER BY w.created_at ASC
                """,
                (actor_id,),
            ).fetchall()
            demo = demo_account(conn, actor_id) if self.backend == "postgres" else None
            return [_row_to_workspace(r) for r in rows if is_workspace_role(r["membership_role"])
                    and (not demo or r["workspace_id"] == demo["workspace_id"])]

    def create_workspace(
        self,
        payload: dict[str, Any],
        idempotency_key: str | None = None,
        actor: str = "synthetic_owner",
    ) -> tuple[int, dict[str, Any]]:
        validated = validate_workspace_input(payload)
        req_hash = _hash_payload(payload)

        with self._tx(immediate=True) as conn:
            conn.acquire_write_lock(f"principal:{actor}")
            if self.backend == "postgres" and demo_account(conn, actor):
                raise DomainError(403, "demo_workspace_restricted", "Akun demo hanya dapat memakai workspace demo sendiri.")
            if idempotency_key:
                existing = conn.execute(
                    """
                    SELECT request_hash, status_code, response_body
                    FROM idempotency_keys
                    WHERE workspace_id = ? AND operation = ? AND idempotency_key = ?
                    """,
                    (f"principal:{actor}", "create_workspace", idempotency_key),
                ).fetchone()
                if existing:
                    replayed = json.loads(existing["response_body"])
                    ws_id = replayed["workspace_id"]
                    mem = conn.execute(
                        "SELECT role, revoked_at FROM workspace_memberships WHERE workspace_id = ? AND actor_id = ?",
                        (ws_id, actor),
                    ).fetchone()
                    if not mem or mem["revoked_at"] is not None or not is_workspace_role(mem["role"]):
                        raise DomainError(403, "forbidden_workspace", "Keanggotaan workspace telah dicabut.")
                    if existing["request_hash"] != req_hash:
                        raise DomainError(
                            409,
                            "idempotency_conflict",
                            "Idempotency-Key sudah dipakai dengan payload berbeda.",
                        )
                    return existing["status_code"], replayed

            workspace_id = f"ws_{uuid.uuid4().hex[:12]}"
            created_at = _utc_now()
            conn.execute(
                """
                INSERT INTO workspaces (workspace_id, name, business_type, currency, timezone, created_at)
                VALUES (?, ?, ?, 'IDR', ?, ?)
                """,
                (workspace_id, validated.name, validated.business_type, validated.timezone, created_at),
            )
            conn.execute(
                """
                INSERT INTO workspace_memberships (workspace_id, actor_id, role, created_at, revoked_at)
                VALUES (?, ?, 'owner', ?, NULL)
                """,
                (workspace_id, actor, created_at),
            )
            result = {
                "workspace_id": workspace_id,
                "name": validated.name,
                "business_type": validated.business_type,
                "currency": "IDR",
                "timezone": validated.timezone,
                "is_demo": False,
                "demo_slug": None,
                "created_at": created_at,
            }
            _record_audit(conn, workspace_id, actor, "workspace.created", "workspace", workspace_id, result)

            if idempotency_key:
                conn.execute(
                    """
                    INSERT INTO idempotency_keys (
                        workspace_id, operation, idempotency_key, request_hash, status_code, response_body, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?)
                    """,
                    (f"principal:{actor}", "create_workspace", idempotency_key, req_hash, 201, json.dumps(result), created_at),
                )
            return 201, result

    def _workspace_grants_tx(self, conn: Any, user_id: str | None) -> dict[str, bool]:
        if user_id and not user_id.startswith("usr_") and not _is_production_env():
            return dict.fromkeys(BASELINE_USER_CAPABILITIES, True)
        rows = conn.execute(
            "SELECT feature_key, enabled FROM user_feature_entitlements WHERE user_id = ?", (user_id,),
        ).fetchall()
        return {str(row["feature_key"]): bool(row["enabled"]) for row in rows}

    def get_workspace_capabilities(self, workspace_id: str, user_id: str, *, connection: Any = None) -> dict[str, bool]:
        with (self._tx() if connection is None else nullcontext(connection)) as conn:
            role = self._assert_workspace_access(conn, workspace_id, user_id)
            grants = self._workspace_grants_tx(conn, user_id)
            feature_settings = {row["key"]: bool(row["enabled"]) for row in conn.execute(
                "SELECT key, enabled FROM runtime_settings WHERE key IN ('spreadsheet', 'creative', 'intelligence')",
            ).fetchall()}
            return {
                capability: effective_workspace_capability(role, capability, grants)
                and feature_settings.get(self._CAPABILITY_SETTINGS.get(capability.split(".")[0], ""), True)
                for capability in CAPABILITIES
            }

    def require_workspace_capability(
        self, workspace_id: str, user_id: str, capability: str, *, private_ai: bool = False,
    ) -> None:
        with self._tx() as conn:
            self._assert_workspace_capability_tx(conn, workspace_id, user_id, capability)
            if private_ai and not self._runtime_setting_tx(conn, "private_ai"):
                raise DomainError(403, "ai_public_disabled", "Akses AI privat dinonaktifkan.")

    def _assert_workspace_capability_tx(self, conn: Any, workspace_id: str, user_id: str | None, capability: str) -> str:
        role = self._assert_workspace_access(conn, workspace_id, user_id)
        if capability in {"products.write", "transactions.create", "inventory.write"} and not is_transaction_write_permitted(role):
            message = "Akses ditolak: role ini tidak memiliki izin untuk mencatat transaksi." if capability == "transactions.create" else "Akses ditolak: role ini tidak memiliki izin untuk mencatat perubahan."
            raise DomainError(403, "forbidden", message)
        grants = self._workspace_grants_tx(conn, user_id)
        setting = self._CAPABILITY_SETTINGS.get(capability.split(".")[0])
        if not effective_workspace_capability(role, capability, grants) or (setting and not self._runtime_setting_tx(conn, setting)):
            raise DomainError(403, "feature_forbidden", "Fitur tidak diizinkan untuk akun ini.")
        return role

    def admit_private_ai(self, workspace_id: str, principal: str, capability: str, operation: str) -> None:
        self.require_workspace_capability(workspace_id, principal, capability)
        account_limit, global_limit = {
            "chat": (7, 25), "image": (3, 9), "caption": (4, 13), "review": (4, 13),
        }[operation]
        self._enforce_rate_limits(
            (f"private_ai:{operation}:{principal}", account_limit, 60, 60),
            (f"private_ai:{operation}:global", global_limit, 60, 60),
        )

    def record_private_ai_event(
        self, workspace_id: str, principal: str, request_id: str, operation: str, outcome: str,
        latency_ms: int | None = None, model: str | None = None, reported_tokens: int | None = None,
        rejected_tools: int = 0, suspected: tuple[str, ...] = (),
    ) -> None:
        with self._tx(immediate=True) as conn:
            cutoff = (datetime.now(timezone.utc) - timedelta(days=30)).isoformat()
            conn.execute("DELETE FROM audit_events WHERE action = 'ai.private_request' AND created_at < ?", (cutoff,))
            blocked = outcome in {"ai_consent_required", "rate_limited", "feature_forbidden", "forbidden", "not_found", "ai_public_disabled"}
            _record_audit(conn, workspace_id, principal, "ai.private_request", "ai_request", request_id, {
                "request_id": request_id, "operation": operation, "outcome": outcome,
                "classification": "blocked" if blocked or rejected_tools else "suspected" if suspected else "confirmed",
                "severity": "info" if not suspected and not rejected_tools and outcome in {"completed", "cancelled"} else "warning",
                "latency_ms": latency_ms, "model": model, "reported_tokens": reported_tokens,
                "rejected_tools": rejected_tools, "suspected": suspected,
            })

    def get_global_role(self, user_id: str) -> str:
        """Return the stored security role; accounts without an override remain USER."""
        if not isinstance(user_id, str) or not user_id.startswith("usr_"):
            return "USER"
        with self._tx() as conn:
            row = conn.execute("SELECT global_role FROM user_security_roles WHERE user_id = ?", (user_id,)).fetchone()
        return str(row["global_role"]) if row else "USER"

    @staticmethod
    def _assert_super_admin_tx(conn: Any, user_id: str) -> None:
        account = conn.execute(
            """SELECT 1 FROM user_security_roles r JOIN users u ON u.user_id = r.user_id
               WHERE r.user_id = ? AND r.global_role = 'SUPER_ADMIN' AND u.status = 'active'
               AND u.is_email_verified = 1""",
            (user_id,),
        ).fetchone()
        if not account:
            raise DomainError(403, "forbidden", "Akses administrasi ditolak.")

    def get_admin_overview(self, user_id: str) -> dict[str, int]:
        """Return actual aggregate counts only to the explicitly provisioned administrator."""
        with self._tx() as conn:
            self._assert_super_admin_tx(conn, user_id)
            user_count = conn.execute("SELECT COUNT(*) AS total FROM users").fetchone()["total"]
            active_count = conn.execute("SELECT COUNT(*) AS total FROM users WHERE status = 'active'").fetchone()["total"]
            workspace_count = conn.execute("SELECT COUNT(*) AS total FROM workspaces").fetchone()["total"]
            security_events = conn.execute(
                "SELECT COUNT(*) AS total FROM audit_events WHERE action LIKE ? OR action LIKE ?", ("security.%", "auth.%"),
            ).fetchone()["total"]
        return {"users": int(user_count), "active_accounts": int(active_count), "workspaces": int(workspace_count), "security_events": int(security_events)}

    def get_admin_system_health(self, user_id: str) -> dict[str, Any]:
        with self._tx() as conn:
            self._assert_super_admin_tx(conn, user_id)
            conn.execute("SELECT 1 AS healthy").fetchone()
        return {"backend": "reachable", "database": "reachable", "checked_at": _utc_now(), "worker_monitoring": "not_configured", "provider_monitoring": "not_configured"}

    def list_admin_users(self, actor_id: str, search: str = "", limit: int = 20, offset: int = 0, status: str = "", global_role: str = "") -> dict[str, Any]:
        if len(search) > 120 or not 1 <= limit <= 50 or not 0 <= offset <= 100000:
            raise DomainError(422, "validation_error", "Parameter pencarian tidak valid.")
        if status not in ("", "active", "suspended") or global_role not in ("", "USER", "SUPER_ADMIN"):
            raise DomainError(422, "validation_error", "Filter pengguna tidak valid.")
        query = "%" + search.strip().lower().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
        with self._tx() as conn:
            self._assert_super_admin_tx(conn, actor_id)
            where = "(LOWER(u.full_name) LIKE ? ESCAPE '\\' OR LOWER(u.user_id) LIKE ? ESCAPE '\\')"
            params: list[Any] = [query, query]
            if status:
                where += " AND u.status = ?"
                params.append(status)
            if global_role:
                where += " AND COALESCE(r.global_role, 'USER') = ?"
                params.append(global_role)
            total = conn.execute(f"SELECT COUNT(*) AS total FROM users u LEFT JOIN user_security_roles r ON r.user_id = u.user_id WHERE {where}", params).fetchone()["total"]
            rows = conn.execute(f"""SELECT u.user_id, u.full_name, u.email, u.status,
                COALESCE(r.global_role, 'USER') AS global_role,
                (SELECT COUNT(*) FROM workspace_memberships m WHERE m.actor_id = u.user_id AND m.revoked_at IS NULL) AS workspace_count
                FROM users u LEFT JOIN user_security_roles r ON r.user_id = u.user_id
                WHERE {where} ORDER BY u.created_at DESC, u.user_id LIMIT ? OFFSET ?""", (*params, limit, offset)).fetchall()
            items = []
            for row in rows:
                local, _, domain = str(row["email"]).partition("@")
                masked = (local[:1] + "***@" + domain) if domain else "***"
                items.append({"user_id": row["user_id"], "full_name": row["full_name"], "email_masked": masked, "status": row["status"], "global_role": row["global_role"], "workspace_count": int(row["workspace_count"])})
            return {"items": items, "total": int(total), "limit": limit, "offset": offset}

    def set_user_entitlement(self, actor_id: str, user_id: str, feature: Any, enabled: Any, reason: Any, *, request_id: str | None = None) -> dict[str, Any]:
        from app.policies import CAPABILITIES

        if feature not in CAPABILITIES or not isinstance(enabled, bool) or not isinstance(reason, str) or not reason.strip() or len(reason.strip()) > 500:
            raise DomainError(422, "validation_error", "Fitur, status, dan alasan wajib valid.")
        with self._tx(immediate=True) as conn:
            self._assert_super_admin_tx(conn, actor_id)
            if not conn.execute("SELECT user_id FROM users WHERE user_id = ?", (user_id,)).fetchone():
                raise DomainError(404, "user_not_found", "Pengguna tidak ditemukan.")
            conn.acquire_write_lock(f"entitlement:{user_id}:{feature}")
            previous = conn.execute("SELECT enabled FROM user_feature_entitlements WHERE user_id = ? AND feature_key = ?", (user_id, feature)).fetchone()
            old_value = bool(previous["enabled"]) if previous else None
            conn.execute("INSERT INTO user_feature_entitlements (user_id, feature_key, enabled, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, feature_key) DO UPDATE SET enabled = excluded.enabled, updated_at = excluded.updated_at", (user_id, feature, enabled, _utc_now()))
            _record_audit(conn, "system", actor_id, "security.entitlement_updated", "user", user_id, {"feature": feature, "previous": old_value, "enabled": enabled, "reason": reason.strip(), "request_id": request_id})
        return {"user_id": user_id, "feature": feature, "enabled": enabled}

    def get_user_entitlements(self, actor_id: str, user_id: str) -> dict[str, Any]:
        from app.policies import CAPABILITIES

        with self._tx() as conn:
            self._assert_super_admin_tx(conn, actor_id)
            if not conn.execute("SELECT user_id FROM users WHERE user_id = ?", (user_id,)).fetchone():
                raise DomainError(404, "user_not_found", "Pengguna tidak ditemukan.")
            rows = conn.execute("SELECT feature_key, enabled FROM user_feature_entitlements WHERE user_id = ?", (user_id,)).fetchall()
            values = {str(row["feature_key"]): bool(row["enabled"]) for row in rows}
            memberships = conn.execute("""SELECT w.workspace_id, w.name, w.business_type, m.role
                FROM workspace_memberships m JOIN workspaces w ON w.workspace_id = m.workspace_id
                WHERE m.actor_id = ? AND m.revoked_at IS NULL ORDER BY w.name, w.workspace_id""", (user_id,)).fetchall()
            return {"user_id": user_id, "items": [{"feature": key, "enabled": values.get(key)} for key in CAPABILITIES],
                    "memberships": [{"workspace_id": row["workspace_id"], "name": row["name"], "business_type": row["business_type"], "role": row["role"]} for row in memberships]}

    def list_admin_audit(self, actor_id: str, user: str = "", workspace: str = "", action: str = "", limit: int = 20, offset: int = 0, from_time: str = "", to_time: str = "", target_user: str = "", category: str = "", request_id: str = "", severity: str = "", outcome: str = "") -> dict[str, Any]:
        if any(len(value) > 120 for value in (user, workspace, action, target_user, request_id, outcome)) or not 1 <= limit <= 50 or not 0 <= offset <= 100000:
            raise DomainError(422, "validation_error", "Parameter filter tidak valid.")
        if category not in ("", "security", "ai", "activity", "system", "audit") or severity not in ("", "info", "warning"):
            raise DomainError(422, "validation_error", "Kategori audit tidak valid.")
        times = []
        for value in (from_time, to_time):
            if not value:
                times.append(None)
                continue
            try:
                parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
                if parsed.tzinfo is None or parsed.utcoffset() is None:
                    raise ValueError
                times.append(parsed.astimezone(timezone.utc))
            except (ValueError, OverflowError):
                raise DomainError(422, "validation_error", "Waktu filter harus ISO-8601 dengan zona waktu.") from None
        if times[0] and times[1] and times[0] > times[1]:
            raise DomainError(422, "validation_error", "Awal waktu harus sebelum akhir waktu.")
        with self._tx() as conn:
            self._assert_super_admin_tx(conn, actor_id)
            conditions = []
            values: list[Any] = []
            for column, value in (("actor", user), ("workspace_id", workspace), ("action", action)):
                if value.strip():
                    conditions.append(f"{column} = ?")
                    values.append(value.strip())
            if category == "security":
                conditions.append("(action LIKE ? OR action LIKE ?)")
                values.extend(("security.%", "auth.%"))
            elif category == "ai":
                conditions.append("(action LIKE ? OR action LIKE ?)")
                values.extend(("ai.%", "creative_image.%"))
            elif category == "system":
                conditions.append("action LIKE 'system.%'")
            elif category == "audit":
                conditions.append("action IN ('security.entitlement_updated', 'system.setting_updated')")
            elif category == "activity":
                conditions.append("(action NOT LIKE ? AND action NOT LIKE ? AND action NOT LIKE ? AND action NOT LIKE ? AND action NOT LIKE ?)")
                values.extend(("security.%", "auth.%", "ai.%", "creative_image.%", "system.%"))
            for field, expected in (("request_id", request_id), ("severity", severity), ("outcome", outcome)):
                if expected.strip():
                    payload_field = f"CAST(payload_json AS jsonb) ->> '{field}'" if self.backend == "postgres" else f"json_extract(payload_json, '$.{field}')"
                    conditions.append(f"CASE WHEN action IN ('security.entitlement_updated', 'ai.private_request', 'system.setting_updated') THEN {payload_field} END = ?")
                    values.append(expected.strip())
            if target_user.strip():
                conditions.append("entity_type = ? AND entity_id = ?")
                values.extend(("user", target_user.strip()))
            for operator, value in ((">=", times[0]), ("<=", times[1])):
                if value is not None:
                    conditions.append(f"created_at {operator} ?")
                    values.append(value.isoformat())
            where = " WHERE " + " AND ".join(conditions) if conditions else ""
            total = conn.execute(f"SELECT COUNT(*) AS total FROM audit_events{where}", values).fetchone()["total"]
            rows = conn.execute(
                f"""SELECT event_id, workspace_id, actor, action, entity_type, entity_id, created_at,
                    CASE WHEN action = 'security.entitlement_updated' THEN payload_json END AS entitlement_change,
                    CASE WHEN action = 'ai.private_request' THEN payload_json END AS ai_event,
                    CASE WHEN action = 'system.setting_updated' THEN payload_json END AS setting_change
                    FROM audit_events{where} ORDER BY created_at DESC, event_id DESC LIMIT ? OFFSET ?""",
                (*values, limit, offset),
            ).fetchall()
            items = []
            for row in rows:
                item = dict(row)
                item["created_at"] = str(item["created_at"])
                change = item.pop("entitlement_change")
                if change:
                    data = json.loads(change)
                    item["entitlement_change"] = {key: data.get(key) for key in ("feature", "previous", "enabled", "request_id")}
                ai_event = item.pop("ai_event")
                if ai_event:
                    data = json.loads(ai_event)
                    item["ai_event"] = {key: data.get(key) for key in ("request_id", "outcome", "operation", "severity", "classification", "latency_ms", "model", "reported_tokens", "rejected_tools", "suspected")}
                setting_change = item.pop("setting_change")
                if setting_change:
                    data = json.loads(setting_change)
                    item["setting_change"] = {key: data.get(key) for key in ("key", "previous", "enabled", "reason", "request_id")}
                items.append(item)
            return {"items": items, "total": int(total), "limit": limit, "offset": offset}

    def list_admin_workspaces(self, actor_id: str, search: str = "", limit: int = 20, offset: int = 0) -> dict[str, Any]:
        if len(search) > 120 or not 1 <= limit <= 50 or not 0 <= offset <= 100000:
            raise DomainError(422, "validation_error", "Parameter pencarian tidak valid.")
        query = "%" + search.strip().lower().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
        with self._tx() as conn:
            self._assert_super_admin_tx(conn, actor_id)
            where = "(LOWER(w.name) LIKE ? ESCAPE '\\' OR LOWER(w.workspace_id) LIKE ? ESCAPE '\\')"
            total = conn.execute(f"SELECT COUNT(*) AS total FROM workspaces w WHERE {where}", (query, query)).fetchone()["total"]
            rows = conn.execute(f"""SELECT w.workspace_id, w.name, w.business_type, w.created_at,
                (SELECT MIN(m.actor_id) FROM workspace_memberships m WHERE m.workspace_id = w.workspace_id AND m.role = 'owner' AND m.revoked_at IS NULL) AS owner_id,
                (SELECT COUNT(*) FROM workspace_memberships m WHERE m.workspace_id = w.workspace_id AND m.revoked_at IS NULL) AS member_count
                FROM workspaces w WHERE {where} ORDER BY w.created_at DESC, w.workspace_id LIMIT ? OFFSET ?""", (query, query, limit, offset)).fetchall()
            items = [{"workspace_id": row["workspace_id"], "name": row["name"], "business_type": row["business_type"], "owner_id": row["owner_id"], "member_count": int(row["member_count"]), "created_at": str(row["created_at"])} for row in rows]
            return {"items": items, "total": int(total), "limit": limit, "offset": offset}

    def get_admin_workspace_members(self, actor_id: str, workspace_id: str, limit: int, offset: int) -> dict[str, Any]:
        if not 1 <= limit <= 50 or not 0 <= offset <= 100000:
            raise DomainError(422, "validation_error", "Parameter pencarian tidak valid.")
        with self._tx() as conn:
            self._assert_super_admin_tx(conn, actor_id)
            if not conn.execute("SELECT 1 FROM workspaces WHERE workspace_id = ?", (workspace_id,)).fetchone():
                raise DomainError(404, "workspace_not_found", "Workspace tidak ditemukan.")
            where = "WHERE m.workspace_id = ? AND m.revoked_at IS NULL"
            total = conn.execute(
                f"SELECT COUNT(*) AS total FROM workspace_memberships m {where}", (workspace_id,),
            ).fetchone()["total"]
            rows = conn.execute(
                f"""SELECT m.actor_id, m.role, u.full_name, u.status
                    FROM workspace_memberships m LEFT JOIN users u ON u.user_id = m.actor_id {where}
                    ORDER BY m.actor_id LIMIT ? OFFSET ?""",
                (workspace_id, limit, offset),
            ).fetchall()
            return {"items": [dict(row) for row in rows], "total": int(total), "limit": limit, "offset": offset}

    def provision_super_admin(self, user_id: str) -> dict[str, str]:
        """Promote one verified active user using an operator-controlled database connection."""
        if not isinstance(user_id, str) or not user_id.startswith("usr_"):
            raise DomainError(422, "validation_error", "ID pengguna tidak valid.")
        with self._tx(immediate=True) as conn:
            conn.acquire_write_lock("security:super_admin")
            if self.backend == "postgres" and demo_account(conn, user_id):
                raise DomainError(403, "demo_super_admin_forbidden", "Akun demo tidak dapat menjadi Super Admin.")
            user = conn.execute("SELECT user_id, status, is_email_verified FROM users WHERE user_id = ?", (user_id,)).fetchone()
            if not user or user["status"] != "active" or not user["is_email_verified"]:
                raise DomainError(404, "eligible_user_not_found", "Pengguna aktif terverifikasi tidak ditemukan.")
            current = conn.execute("SELECT user_id FROM user_security_roles WHERE global_role = 'SUPER_ADMIN'").fetchone()
            if current and current["user_id"] != user_id:
                raise DomainError(409, "super_admin_exists", "Super Admin sudah tersedia.")
            if not current:
                conn.execute("INSERT INTO user_security_roles (user_id, global_role, updated_at) VALUES (?, 'SUPER_ADMIN', ?) ON CONFLICT(user_id) DO UPDATE SET global_role = 'SUPER_ADMIN', updated_at = excluded.updated_at", (user_id, _utc_now()))
                _record_audit(conn, "system", "operator:provision-cli", "security.super_admin_provisioned", "user", user_id, {})
            return {"user_id": user_id, "global_role": "SUPER_ADMIN"}

    def _assert_workspace_access(
        self,
        conn: Any,
        workspace_id: str,
        actor_id: str | None,
    ) -> str:
        if not actor_id:
            raise DomainError(401, "unauthenticated", "Aktor tidak terautentikasi.")
        ws = conn.execute(
            "SELECT workspace_id FROM workspaces WHERE workspace_id = ?",
            (workspace_id,),
        ).fetchone()
        demo = demo_account(conn, actor_id) if self.backend == "postgres" else None
        private_owner = conn.execute(
            "SELECT user_id FROM private_demo_accounts WHERE workspace_id = ?", (workspace_id,),
        ).fetchone() if self.backend == "postgres" else None
        if (demo and demo["workspace_id"] != workspace_id) or (private_owner and private_owner["user_id"] != actor_id):
            raise DomainError(404, "workspace_not_found", "Workspace tidak ditemukan atau akses ditolak.")
        membership = conn.execute(
            """
            SELECT role, revoked_at FROM workspace_memberships
            WHERE workspace_id = ? AND actor_id = ?
            """,
            (workspace_id, actor_id),
        ).fetchone()
        if not ws or not membership or membership["revoked_at"] is not None or not is_workspace_role(membership["role"]):
            raise DomainError(
                404,
                "workspace_not_found",
                "Workspace tidak ditemukan atau akses ditolak.",
            )
        return str(membership["role"])

    def require_poster_access(self, workspace_id: str, actor_id: str) -> None:
        """Authorize poster requests before decoding their body."""
        with self._tx() as conn:
            self._assert_poster_access(conn, workspace_id, actor_id)

    def _check_idempotency(
        self,
        conn: Any,
        workspace_id: str,
        operation: str,
        idempotency_key: str | None,
        req_hash: str,
    ) -> tuple[int, dict[str, Any]] | None:
        if not idempotency_key:
            return None
        existing = conn.execute(
            """
            SELECT request_hash, status_code, response_body
            FROM idempotency_keys
            WHERE workspace_id = ? AND operation = ? AND idempotency_key = ?
            """,
            (workspace_id, operation, idempotency_key),
        ).fetchone()
        if not existing:
            return None
        if existing["request_hash"] != req_hash:
            raise DomainError(
                409,
                "idempotency_conflict",
                "Idempotency-Key sudah dipakai dengan payload berbeda.",
            )
        return existing["status_code"], json.loads(existing["response_body"])

    def _save_idempotency(
        self,
        conn: Any,
        workspace_id: str,
        operation: str,
        idempotency_key: str | None,
        req_hash: str,
        status_code: int,
        result: dict[str, Any],
        created_at: str,
    ) -> None:
        if not idempotency_key:
            return
        conn.execute(
            """
            INSERT INTO idempotency_keys (
                workspace_id, operation, idempotency_key, request_hash, status_code, response_body, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (workspace_id, operation, idempotency_key, req_hash, status_code, json.dumps(result), created_at),
        )

    def _offering_read_scope_tx(self, conn: Any, workspace_id: str, actor_id: str | None) -> tuple[bool, bool, bool]:
        allowed = []
        for capability in ("finance.read", "inventory.read", "products.read"):
            try:
                self._assert_workspace_capability_tx(conn, workspace_id, actor_id, capability)
                allowed.append(True)
            except DomainError as exc:
                if exc.code != "feature_forbidden":
                    raise
                allowed.append(False)
        return allowed[0], allowed[1], allowed[2]

    @staticmethod
    def _visible_offering(item: dict[str, Any], scope: tuple[bool, bool, bool]) -> dict[str, Any]:
        finance, inventory, products = scope
        if not products:
            return {key: item[key] for key in ("offering_id", "workspace_id", "is_archived", "status") if key in item}
        result = dict(item)
        if not inventory:
            result["qty_on_hand"] = None
        if not finance or not inventory:
            for key in ("inventory_value_idr", "wa_unit_cost_idr", "unit_cost_idr", "margin_idr", "margin_pct"):
                result[key] = None
            result.update(cost_status="restricted", cost_source="restricted", cost_source_label="Akses dibatasi")
        if not finance:
            result["service_cost_idr"] = None
        return result

    @staticmethod
    def _visible_pricing_decision(item: dict[str, Any], scope: tuple[bool, bool, bool]) -> dict[str, Any]:
        if not scope[2]:
            return {key: item[key] for key in ("decision_id", "workspace_id", "offering_id") if key in item}
        result = dict(item)
        if not all(scope):
            for key in ("unit_cost_idr", "margin_idr", "margin_pct", "strategy_notes"):
                result[key] = None
            result["cost_status"] = "restricted"
        return result

    def list_offerings(
        self,
        workspace_id: str,
        actor_id: str | None,
        status: str | None = None,
        actor_status: str | None = None,
        *,
        connection: Any = None,
    ) -> list[dict[str, Any]]:
        with (self._tx() if connection is None else nullcontext(connection)) as conn:
            self._assert_workspace_capability_tx(conn, workspace_id, actor_id, "products.read")
            query = """
                SELECT o.*, p.qty_on_hand AS pool_qty_on_hand, p.total_value_idr AS pool_total_value_idr
                FROM offerings o
                LEFT JOIN inventory_pools p
                    ON p.workspace_id = o.workspace_id AND p.offering_id = o.offering_id
                WHERE o.workspace_id = ?
            """
            params: list[Any] = [workspace_id]
            if status == "active":
                query += " AND o.is_archived = FALSE"
            elif status == "archived":
                query += " AND o.is_archived = TRUE"
            query += " ORDER BY o.created_at ASC"
            rows = conn.execute(query, tuple(params)).fetchall()
            scope = self._offering_read_scope_tx(conn, workspace_id, actor_id)
            return [self._visible_offering(_row_to_offering(r), scope) for r in rows]

    def get_offering(
        self,
        workspace_id: str,
        offering_id: str,
        actor_id: str | None,
        actor_status: str | None = None,
    ) -> dict[str, Any]:
        with self._tx() as conn:
            self._assert_workspace_capability_tx(conn, workspace_id, actor_id, "products.read")
            row = conn.execute(
                """
                SELECT o.*, p.qty_on_hand AS pool_qty_on_hand, p.total_value_idr AS pool_total_value_idr
                FROM offerings o
                LEFT JOIN inventory_pools p
                    ON p.workspace_id = o.workspace_id AND p.offering_id = o.offering_id
                WHERE o.workspace_id = ? AND o.offering_id = ?
                """,
                (workspace_id, offering_id),
            ).fetchone()
            if not row:
                raise DomainError(404, "offering_not_found", "Offering tidak ditemukan pada workspace ini.")
            return self._visible_offering(_row_to_offering(row), self._offering_read_scope_tx(conn, workspace_id, actor_id))

    def create_offering(
        self,
        workspace_id: str,
        actor_id: str | None,
        payload: dict[str, Any],
        idempotency_key: str | None = None,
        actor: str = "synthetic_owner",
        actor_status: str | None = None,
    ) -> tuple[int, dict[str, Any]]:
        with self._tx(immediate=True) as conn:
            conn.acquire_write_lock(f"workspace:{workspace_id}")
            self._assert_workspace_capability_tx(conn, workspace_id, actor_id, "products.write")
            validated = validate_offering_input(payload)
            req_hash = _hash_payload(payload)

            replay = self._check_idempotency(conn, workspace_id, "create_offering", idempotency_key, req_hash)
            if replay:
                status, item = replay
                scope = self._offering_read_scope_tx(conn, workspace_id, actor_id)
                return status, self._visible_offering(item, scope)

            offering_id = f"off_{uuid.uuid4().hex[:12]}"
            created_at = _utc_now()
            conn.execute(
                """
                INSERT INTO offerings (
                    offering_id, workspace_id, name, offering_type, unit_price_idr,
                    unit, requires_stock_movement, valuation_method,
                    tax_status, tax_reason, tax_amount, created_at, description,
                    service_cost_idr, is_archived, archived_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, FALSE, NULL)
                """,
                (
                    offering_id,
                    workspace_id,
                    validated.name,
                    validated.offering_type,
                    validated.unit_price_idr,
                    validated.unit,
                    bool(validated.requires_stock_movement),
                    validated.valuation_method,
                    validated.tax_status,
                    validated.tax_reason,
                    created_at,
                    validated.description,
                    validated.service_cost_idr,
                ),
            )
            row = conn.execute(
                """
                SELECT o.*, p.qty_on_hand AS pool_qty_on_hand, p.total_value_idr AS pool_total_value_idr
                FROM offerings o
                LEFT JOIN inventory_pools p
                    ON p.workspace_id = o.workspace_id AND p.offering_id = o.offering_id
                WHERE o.workspace_id = ? AND o.offering_id = ?
                """,
                (workspace_id, offering_id),
            ).fetchone()
            result = _row_to_offering(row)
            _record_audit(conn, workspace_id, actor, "offering.created", "offering", offering_id, result)
            self._save_idempotency(
                conn, workspace_id, "create_offering", idempotency_key, req_hash, 201, result, created_at
            )
            return 201, self._visible_offering(result, self._offering_read_scope_tx(conn, workspace_id, actor_id))

    def archive_offering(
        self,
        workspace_id: str,
        offering_id: str,
        actor_id: str | None,
        actor: str = "synthetic_owner",
        actor_status: str | None = None,
        reason: Any = None,
    ) -> dict[str, Any]:
        with self._tx(immediate=True) as conn:
            conn.acquire_write_lock(f"workspace:{workspace_id}")
            role = self._assert_workspace_capability_tx(conn, workspace_id, actor_id, "products.write")
            if not is_transaction_write_permitted(role):
                raise DomainError(403, "forbidden", "Akses ditolak: role ini tidak memiliki izin untuk mencatat perubahan.")
            row = conn.execute(
                "SELECT * FROM offerings WHERE workspace_id = ? AND offering_id = ?",
                (workspace_id, offering_id),
            ).fetchone()
            if not row:
                raise DomainError(404, "offering_not_found", "Offering tidak ditemukan pada workspace ini.")
            if not isinstance(reason, str) or not reason.strip() or len(reason.strip()) > 500:
                raise DomainError(422, "validation_error", "Alasan wajib diisi, maksimal 500 karakter.", {"reason": "Isi alasan 1–500 karakter."})
            archived_at = _utc_now()
            conn.execute(
                "UPDATE offerings SET is_archived = TRUE, archived_at = ? WHERE workspace_id = ? AND offering_id = ?",
                (archived_at, workspace_id, offering_id),
            )
            updated_row = conn.execute(
                """
                SELECT o.*, p.qty_on_hand AS pool_qty_on_hand, p.total_value_idr AS pool_total_value_idr
                FROM offerings o
                LEFT JOIN inventory_pools p
                    ON p.workspace_id = o.workspace_id AND p.offering_id = o.offering_id
                WHERE o.workspace_id = ? AND o.offering_id = ?
                """,
                (workspace_id, offering_id),
            ).fetchone()
            result = _row_to_offering(updated_row)
            _record_audit(conn, workspace_id, actor, "offering.archived", "offering", offering_id, {**result, "reason": reason.strip()})
            return self._visible_offering(result, self._offering_read_scope_tx(conn, workspace_id, actor_id))

    def unarchive_offering(
        self,
        workspace_id: str,
        offering_id: str,
        actor_id: str | None,
        actor: str = "synthetic_owner",
        actor_status: str | None = None,
        reason: Any = None,
    ) -> dict[str, Any]:
        with self._tx(immediate=True) as conn:
            conn.acquire_write_lock(f"workspace:{workspace_id}")
            role = self._assert_workspace_capability_tx(conn, workspace_id, actor_id, "products.write")
            if not is_transaction_write_permitted(role):
                raise DomainError(403, "forbidden", "Akses ditolak: role ini tidak memiliki izin untuk mencatat perubahan.")
            row = conn.execute(
                "SELECT * FROM offerings WHERE workspace_id = ? AND offering_id = ?",
                (workspace_id, offering_id),
            ).fetchone()
            if not row:
                raise DomainError(404, "offering_not_found", "Offering tidak ditemukan pada workspace ini.")
            if not isinstance(reason, str) or not reason.strip() or len(reason.strip()) > 500:
                raise DomainError(422, "validation_error", "Alasan wajib diisi, maksimal 500 karakter.", {"reason": "Isi alasan 1–500 karakter."})
            conn.execute(
                "UPDATE offerings SET is_archived = FALSE, archived_at = NULL WHERE workspace_id = ? AND offering_id = ?",
                (workspace_id, offering_id),
            )
            updated_row = conn.execute(
                """
                SELECT o.*, p.qty_on_hand AS pool_qty_on_hand, p.total_value_idr AS pool_total_value_idr
                FROM offerings o
                LEFT JOIN inventory_pools p
                    ON p.workspace_id = o.workspace_id AND p.offering_id = o.offering_id
                WHERE o.workspace_id = ? AND o.offering_id = ?
                """,
                (workspace_id, offering_id),
            ).fetchone()
            result = _row_to_offering(updated_row)
            _record_audit(conn, workspace_id, actor, "offering.unarchived", "offering", offering_id, {**result, "reason": reason.strip()})
            return self._visible_offering(result, self._offering_read_scope_tx(conn, workspace_id, actor_id))

    def save_pricing_decision(
        self,
        workspace_id: str,
        offering_id: str,
        actor_id: str | None,
        payload: dict[str, Any],
        idempotency_key: str | None = None,
        actor: str = "synthetic_owner",
        actor_status: str | None = None,
    ) -> tuple[int, dict[str, Any]]:
        with self._tx(immediate=True) as conn:
            conn.acquire_write_lock(f"workspace:{workspace_id}")
            self._assert_workspace_capability_tx(conn, workspace_id, actor_id, "products.write")
            req_hash = _hash_payload(payload)
            replay = self._check_idempotency(conn, workspace_id, f"pricing_{offering_id}", idempotency_key, req_hash)
            if replay:
                status, item = replay
                scope = self._offering_read_scope_tx(conn, workspace_id, actor_id)
                return status, {"decision": self._visible_pricing_decision(item["decision"], scope), "offering": self._visible_offering(item["offering"], scope)}

            row = conn.execute(
                """
                SELECT o.*, p.qty_on_hand AS pool_qty_on_hand, p.total_value_idr AS pool_total_value_idr
                FROM offerings o
                LEFT JOIN inventory_pools p
                    ON p.workspace_id = o.workspace_id AND p.offering_id = o.offering_id
                WHERE o.workspace_id = ? AND o.offering_id = ?
                """,
                (workspace_id, offering_id),
            ).fetchone()
            if not row:
                raise DomainError(404, "offering_not_found", "Offering tidak ditemukan pada workspace ini.")

            validated = validate_pricing_decision_input(payload, offering_type=row["offering_type"])
            previous_price = int(row["unit_price_idr"])
            new_price = validated.new_price_idr

            if validated.service_cost_idr is not None:
                conn.execute(
                    "UPDATE offerings SET unit_price_idr = ?, service_cost_idr = ? WHERE workspace_id = ? AND offering_id = ?",
                    (new_price, validated.service_cost_idr, workspace_id, offering_id),
                )
            else:
                conn.execute(
                    "UPDATE offerings SET unit_price_idr = ? WHERE workspace_id = ? AND offering_id = ?",
                    (new_price, workspace_id, offering_id),
                )

            updated_row = conn.execute(
                """
                SELECT o.*, p.qty_on_hand AS pool_qty_on_hand, p.total_value_idr AS pool_total_value_idr
                FROM offerings o
                LEFT JOIN inventory_pools p
                    ON p.workspace_id = o.workspace_id AND p.offering_id = o.offering_id
                WHERE o.workspace_id = ? AND o.offering_id = ?
                """,
                (workspace_id, offering_id),
            ).fetchone()
            offering_dict = _row_to_offering(updated_row)

            decision_id = f"prc_{uuid.uuid4().hex[:12]}"
            created_at = _utc_now()
            conn.execute(
                """
                INSERT INTO pricing_decisions (
                    decision_id, workspace_id, offering_id, previous_price_idr,
                    new_price_idr, unit_cost_idr, cost_status, margin_idr,
                    margin_pct, strategy_notes, actor_id, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    decision_id,
                    workspace_id,
                    offering_id,
                    previous_price,
                    new_price,
                    offering_dict["unit_cost_idr"],
                    offering_dict["cost_status"],
                    offering_dict["margin_idr"],
                    offering_dict["margin_pct"],
                    validated.strategy_notes,
                    actor_id or actor,
                    created_at,
                ),
            )

            decision_dict = {
                "decision_id": decision_id,
                "workspace_id": workspace_id,
                "offering_id": offering_id,
                "previous_price_idr": previous_price,
                "new_price_idr": new_price,
                "unit_cost_idr": offering_dict["unit_cost_idr"],
                "cost_status": offering_dict["cost_status"],
                "margin_idr": offering_dict["margin_idr"],
                "margin_pct": offering_dict["margin_pct"],
                "strategy_notes": validated.strategy_notes,
                "actor_id": actor_id or actor,
                "created_at": created_at,
            }

            audit_payload = {
                "decision_id": decision_id,
                "offering_id": offering_id,
                "previous_price_idr": previous_price,
                "new_price_idr": new_price,
                "strategy_notes": validated.strategy_notes,
                "unit_cost_idr": offering_dict["unit_cost_idr"],
                "cost_status": offering_dict["cost_status"],
                "margin_idr": offering_dict["margin_idr"],
                "margin_pct": offering_dict["margin_pct"],
            }
            _record_audit(conn, workspace_id, actor, "offering.pricing_updated", "offering", offering_id, audit_payload)

            result = {
                "decision": decision_dict,
                "offering": offering_dict,
            }
            self._save_idempotency(
                conn, workspace_id, f"pricing_{offering_id}", idempotency_key, req_hash, 200, result, created_at
            )
            scope = self._offering_read_scope_tx(conn, workspace_id, actor_id)
            return 200, {"decision": self._visible_pricing_decision(decision_dict, scope), "offering": self._visible_offering(offering_dict, scope)}

    def list_pricing_decisions(
        self,
        workspace_id: str,
        offering_id: str,
        actor_id: str | None,
        actor_status: str | None = None,
    ) -> list[dict[str, Any]]:
        with self._tx() as conn:
            self._assert_workspace_capability_tx(conn, workspace_id, actor_id, "products.read")
            rows = conn.execute(
                """
                SELECT * FROM pricing_decisions
                WHERE workspace_id = ? AND offering_id = ?
                ORDER BY created_at DESC
                """,
                (workspace_id, offering_id),
            ).fetchall()
            scope = self._offering_read_scope_tx(conn, workspace_id, actor_id)
            return [self._visible_pricing_decision(dict(r), scope) for r in rows]

    @staticmethod
    def _visible_purchase(item: dict[str, Any], scope: tuple[bool, bool, bool]) -> dict[str, Any]:
        result = dict(item)
        if not scope[0]:
            result["total_cost_idr"] = None
        if not scope[1]:
            result["qty"] = None
        return result

    def create_purchase(
        self,
        workspace_id: str,
        actor_id: str | None,
        payload: dict[str, Any],
        idempotency_key: str | None = None,
        actor: str = "synthetic_owner",
        actor_status: str | None = None,
        post_insert_hook: Callable[[Any, dict[str, Any]], None] | None = None,
    ) -> tuple[int, dict[str, Any]]:
        with self._tx(immediate=True) as conn:
            conn.acquire_write_lock(f"workspace:{workspace_id}")
            self._assert_workspace_capability_tx(conn, workspace_id, actor_id, "transactions.create")
            self._assert_workspace_capability_tx(conn, workspace_id, actor_id, "inventory.write")
            validated = validate_purchase_input(payload)
            req_hash = _hash_payload(payload)

            replay = self._check_idempotency(conn, workspace_id, "create_purchase", idempotency_key, req_hash)
            if replay:
                status, item = replay
                return status, self._visible_purchase(item, self._offering_read_scope_tx(conn, workspace_id, actor_id))

            off = conn.execute(
                "SELECT * FROM offerings WHERE workspace_id = ? AND offering_id = ?",
                (workspace_id, validated.offering_id),
            ).fetchone()
            if not off:
                raise DomainError(404, "offering_not_found", "Offering tidak ditemukan pada workspace ini.")
            if bool(off["is_archived"]):
                raise DomainError(
                    422,
                    "offering_archived",
                    f"Offering '{off['name']}' telah diarsipkan dan tidak dapat digunakan untuk transaksi baru.",
                    {"offering_id": f"Offering '{off['name']}' telah diarsipkan."},
                )
            if not off["requires_stock_movement"]:
                raise DomainError(
                    422,
                    "service_no_stock",
                    "Offering jasa tidak memerlukan pembelian/pergerakan stok.",
                )

            occurred_at = _normalize_occurred_at(
                payload.get("occurred_at"), provided=("occurred_at" in payload)
            )
            max_mov = conn.execute(
                "SELECT MAX(occurred_at) AS max_ts FROM stock_movements WHERE workspace_id = ? AND offering_id = ?",
                (workspace_id, validated.offering_id),
            ).fetchone()
            if (
                max_mov
                and max_mov["max_ts"]
                and datetime.fromisoformat(occurred_at) < datetime.fromisoformat(max_mov["max_ts"])
            ):
                raise DomainError(
                    422,
                    "out_of_order_timestamp",
                    "occurred_at tidak boleh lebih awal dari mutasi stok terakhir.",
                )
            recorded_at = _utc_now()
            purchase_id = f"pur_{uuid.uuid4().hex[:12]}"
            batch_id = f"bat_{uuid.uuid4().hex[:12]}"
            movement_id = f"mov_{uuid.uuid4().hex[:12]}"
            cash_id = f"csh_{uuid.uuid4().hex[:12]}"
            qty_str = str(validated.qty)
            unit_cost_dec = Decimal(validated.total_cost_idr) / validated.qty

            conn.execute(
                """
                INSERT INTO purchases (
                    purchase_id, workspace_id, offering_id, qty, total_cost_idr,
                    payment_method, occurred_at, recorded_at
                ) VALUES (?, ?, ?, ?, ?, 'cash', ?, ?)
                """,
                (purchase_id, workspace_id, validated.offering_id, qty_str, validated.total_cost_idr, occurred_at, recorded_at),
            )
            conn.execute(
                """
                INSERT INTO inventory_batches (
                    batch_id, workspace_id, offering_id, purchase_id, qty_initial, qty_remaining,
                    total_cost_idr, occurred_at, recorded_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (batch_id, workspace_id, validated.offering_id, purchase_id, qty_str, qty_str, validated.total_cost_idr, occurred_at, recorded_at),
            )
            conn.execute(
                """
                INSERT INTO stock_movements (
                    movement_id, workspace_id, offering_id, movement_type, qty_delta,
                    unit_cost_idr, total_cost_idr, reference_type, reference_id, occurred_at, recorded_at
                ) VALUES (?, ?, ?, 'purchase_in', ?, ?, ?, 'purchase', ?, ?, ?)
                """,
                (movement_id, workspace_id, validated.offering_id, qty_str, str(unit_cost_dec), validated.total_cost_idr, purchase_id, occurred_at, recorded_at),
            )
            conn.execute(
                """
                INSERT INTO cash_movements (
                    cash_id, workspace_id, direction, amount_idr, reference_type, reference_id, occurred_at, recorded_at
                ) VALUES (?, ?, 'out', ?, 'purchase', ?, ?, ?)
                """,
                (cash_id, workspace_id, validated.total_cost_idr, purchase_id, occurred_at, recorded_at),
            )
            pool = conn.execute(
                "SELECT qty_on_hand, total_value_idr FROM inventory_pools WHERE workspace_id = ? AND offering_id = ?",
                (workspace_id, validated.offering_id),
            ).fetchone()
            if pool:
                new_qty = Decimal(pool["qty_on_hand"]) + validated.qty
                new_val = int(pool["total_value_idr"]) + validated.total_cost_idr
                ensure_idr_bound(new_val, "total_value_idr")
                conn.execute(
                    "UPDATE inventory_pools SET qty_on_hand = ?, total_value_idr = ? WHERE workspace_id = ? AND offering_id = ?",
                    (str(new_qty), new_val, workspace_id, validated.offering_id),
                )
            else:
                conn.execute(
                    "INSERT INTO inventory_pools (workspace_id, offering_id, qty_on_hand, total_value_idr) VALUES (?, ?, ?, ?)",
                    (workspace_id, validated.offering_id, qty_str, validated.total_cost_idr),
                )

            result = {
                "purchase_id": purchase_id,
                "workspace_id": workspace_id,
                "offering_id": validated.offering_id,
                "batch_id": batch_id,
                "qty": qty_str,
                "total_cost_idr": validated.total_cost_idr,
                "currency": "IDR",
                "occurred_at": occurred_at,
                "recorded_at": recorded_at,
            }
            if post_insert_hook is not None:
                post_insert_hook(conn, result)
            _record_audit(conn, workspace_id, actor, "purchase.created", "purchase", purchase_id, result)
            self._save_idempotency(
                conn, workspace_id, "create_purchase", idempotency_key, req_hash, 201, result, recorded_at
            )
            return 201, self._visible_purchase(result, self._offering_read_scope_tx(conn, workspace_id, actor_id))

    @staticmethod
    def _visible_sale(item: dict[str, Any], scope: tuple[bool, bool, bool]) -> dict[str, Any]:
        if all(scope):
            return item
        result = dict(item)
        for key in ("total_cogs_idr", "gross_profit_idr"):
            result[key] = None
        result["cogs_status"] = "restricted"
        result["lines"] = [{**line, "cogs_idr": None, "cost_status": "restricted"} for line in item["lines"]]
        if not scope[0]:
            result["total_revenue_idr"] = None
            result["lines"] = [{**line, "revenue_idr": None} for line in result["lines"]]
        if not scope[2]:
            result["lines"] = [{**line, "offering_type": None} for line in result["lines"]]
        return result

    def create_sale(
        self,
        workspace_id: str,
        actor_id: str | None,
        payload: dict[str, Any],
        idempotency_key: str | None = None,
        actor: str = "synthetic_owner",
        actor_status: str | None = None,
        fault_injector: Callable[[Any], None] | None = None,
        fault_stage: str = "pre_commit",
    ) -> tuple[int, dict[str, Any]]:
        with self._tx(immediate=True) as conn:
            conn.acquire_write_lock(f"workspace:{workspace_id}")
            # ponytail: role-based write authorization for candidate write operation POST /sales; upgrade to granular RBAC matrix when multi-user permission management is scheduled
            role = self._assert_workspace_capability_tx(conn, workspace_id, actor_id, "transactions.create")
            if not is_transaction_write_permitted(role):
                raise DomainError(
                    403,
                    "forbidden",
                    "Akses ditolak: role ini tidak memiliki izin untuk mencatat transaksi.",
                )
            validated = validate_sale_input(payload)
            req_hash = _hash_payload(payload)

            replay = self._check_idempotency(conn, workspace_id, "create_sale", idempotency_key, req_hash)
            if replay:
                status, item = replay
                return status, self._visible_sale(item, self._offering_read_scope_tx(conn, workspace_id, actor_id))

            occurred_at = _normalize_occurred_at(
                payload.get("occurred_at"), provided=("occurred_at" in payload)
            )
            recorded_at = _utc_now()
            sale_id = f"sal_{uuid.uuid4().hex[:12]}"

            total_revenue_idr = 0
            total_cogs_idr: int | None = 0
            sale_cogs_status = "assessed"
            line_results: list[dict[str, Any]] = []

            for line in validated.lines:
                off = conn.execute(
                    "SELECT * FROM offerings WHERE workspace_id = ? AND offering_id = ?",
                    (workspace_id, line.offering_id),
                ).fetchone()
                if not off:
                    raise DomainError(404, "offering_not_found", f"Offering {line.offering_id} tidak ditemukan.")
                if bool(off["is_archived"]):
                    raise DomainError(
                        422,
                        "offering_archived",
                        f"Offering '{off['name']}' telah diarsipkan dan tidak dapat digunakan untuk transaksi baru.",
                        {"lines": f"Offering '{off['name']}' telah diarsipkan."},
                    )

                revenue_idr = (
                    line.total_price_idr
                    if line.total_price_idr is not None
                    else round_idr(line.qty * Decimal(off["unit_price_idr"]))
                )
                ensure_idr_bound(revenue_idr, "revenue_idr")
                total_revenue_idr += revenue_idr
                ensure_idr_bound(total_revenue_idr, "total_revenue_idr")

                line_cogs_idr: int | None = None
                line_cost_status = "open"

                if off["requires_stock_movement"]:
                    self._assert_workspace_capability_tx(conn, workspace_id, actor_id, "inventory.write")
                    if line.direct_cost_idr is not None:
                        raise DomainError(
                            422,
                            "validation_error",
                            "Biaya langsung aktual hanya didukung untuk penjualan jasa atau non-stok.",
                            {"direct_cost_idr": "Biaya langsung aktual tidak berlaku untuk barang berstok."},
                        )
                    max_mov = conn.execute(
                        "SELECT MAX(occurred_at) AS max_ts FROM stock_movements WHERE workspace_id = ? AND offering_id = ?",
                        (workspace_id, line.offering_id),
                    ).fetchone()
                    if (
                        max_mov
                        and max_mov["max_ts"]
                        and datetime.fromisoformat(occurred_at) < datetime.fromisoformat(max_mov["max_ts"])
                    ):
                        raise DomainError(
                            422,
                            "out_of_order_timestamp",
                            "occurred_at tidak boleh lebih awal dari mutasi stok terakhir.",
                        )

                    pool = conn.execute(
                        "SELECT qty_on_hand, total_value_idr FROM inventory_pools WHERE workspace_id = ? AND offering_id = ?",
                        (workspace_id, line.offering_id),
                    ).fetchone()
                    qty_on_hand = Decimal(pool["qty_on_hand"]) if pool else Decimal("0")
                    total_val_idr = int(pool["total_value_idr"]) if pool else 0

                    if qty_on_hand < line.qty:
                        raise DomainError(
                            409,
                            "insufficient_stock",
                            f"Stok tidak mencukupi untuk {off['name']} (tersedia {qty_on_hand}, diminta {line.qty}).",
                        )

                    if line.qty == qty_on_hand:
                        line_cogs_idr = total_val_idr
                        new_qty = Decimal("0")
                        new_val_idr = 0
                        wa_unit_cost = Decimal(total_val_idr) / qty_on_hand
                    else:
                        wa_unit_cost = Decimal(total_val_idr) / qty_on_hand
                        line_cogs_idr = round_idr(line.qty * wa_unit_cost)
                        new_qty = qty_on_hand - line.qty
                        new_val_idr = total_val_idr - line_cogs_idr

                    line_cost_status = "assessed"
                    if total_cogs_idr is not None:
                        total_cogs_idr += line_cogs_idr

                    conn.execute(
                        "UPDATE inventory_pools SET qty_on_hand = ?, total_value_idr = ? WHERE workspace_id = ? AND offering_id = ?",
                        (str(new_qty), new_val_idr, workspace_id, line.offering_id),
                    )

                    # Keep inventory_batches.qty_remaining synchronized with inventory_pools (FEFO via v3_batch_expiry)
                    batches = conn.execute(
                        """
                        SELECT b.batch_id, b.qty_remaining
                        FROM inventory_batches b
                        LEFT JOIN v3_batch_expiry e ON e.batch_id = b.batch_id
                        WHERE b.workspace_id = ? AND b.offering_id = ? AND CAST(b.qty_remaining AS NUMERIC) > 0
                        ORDER BY CASE WHEN e.expires_at IS NULL THEN 1 ELSE 0 END ASC,
                                 e.expires_at ASC,
                                 b.occurred_at ASC,
                                 b.batch_id ASC
                        """,
                        (workspace_id, line.offering_id),
                    ).fetchall()
                    rem_deduct = line.qty
                    for b in batches:
                        if rem_deduct <= 0:
                            break
                        b_rem = Decimal(b["qty_remaining"])
                        take = min(b_rem, rem_deduct)
                        conn.execute(
                            "UPDATE inventory_batches SET qty_remaining = ? WHERE batch_id = ?",
                            (str(b_rem - take), b["batch_id"]),
                        )
                        rem_deduct -= take

                    if fault_injector is not None and fault_stage == "stock_movements":
                        fault_injector(conn)

                    conn.execute(
                        """
                        INSERT INTO stock_movements (
                            movement_id, workspace_id, offering_id, movement_type, qty_delta,
                            unit_cost_idr, total_cost_idr, reference_type, reference_id, occurred_at, recorded_at
                        ) VALUES (?, ?, ?, 'sale_out', ?, ?, ?, 'sale', ?, ?, ?)
                        """,
                        (
                            f"mov_{uuid.uuid4().hex[:12]}",
                            workspace_id,
                            line.offering_id,
                            str(-line.qty),
                            str(wa_unit_cost),
                            line_cogs_idr,
                            sale_id,
                            occurred_at,
                            recorded_at,
                        ),
                    )
                else:
                    # Service / non-stock line: no stock movement, use actual direct_cost_idr if provided
                    if line.direct_cost_idr is not None:
                        line_cogs_idr = line.direct_cost_idr
                        line_cost_status = "assessed"
                        if total_cogs_idr is not None:
                            total_cogs_idr += line_cogs_idr
                    else:
                        sale_cogs_status = "open"
                        total_cogs_idr = None

                line_id = f"lin_{uuid.uuid4().hex[:12]}"
                line_results.append(
                    {
                        "line_id": line_id,
                        "offering_id": line.offering_id,
                        "offering_type": off["offering_type"],
                        "qty": str(line.qty),
                        "revenue_idr": revenue_idr,
                        "cogs_idr": line_cogs_idr,
                        "cost_status": line_cost_status,
                    }
                )

            if total_cogs_idr is not None:
                ensure_idr_bound(total_cogs_idr, "total_cogs_idr")

            conn.execute(
                """
                INSERT INTO sales (
                    sale_id, workspace_id, total_revenue_idr, total_cogs_idr, cogs_status,
                    policy_version, tax_status, tax_reason, occurred_at, recorded_at
                ) VALUES (?, ?, ?, ?, ?, ?, 'not_assessed', ?, ?, ?)
                """,
                (
                    sale_id,
                    workspace_id,
                    total_revenue_idr,
                    total_cogs_idr,
                    sale_cogs_status,
                    POLICY_VERSION,
                    DEFAULT_TAX_REASON,
                    occurred_at,
                    recorded_at,
                ),
            )
            for lr in line_results:
                conn.execute(
                    """
                    INSERT INTO sale_lines (
                        line_id, sale_id, workspace_id, offering_id, offering_type,
                        qty, revenue_idr, cogs_idr, cost_status
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        lr["line_id"],
                        sale_id,
                        workspace_id,
                        lr["offering_id"],
                        lr["offering_type"],
                        lr["qty"],
                        lr["revenue_idr"],
                        lr["cogs_idr"],
                        lr["cost_status"],
                    ),
                )

            conn.execute(
                """
                INSERT INTO cash_movements (
                    cash_id, workspace_id, direction, amount_idr, reference_type, reference_id, occurred_at, recorded_at
                ) VALUES (?, ?, 'in', ?, 'sale', ?, ?, ?)
                """,
                (f"csh_{uuid.uuid4().hex[:12]}", workspace_id, total_revenue_idr, sale_id, occurred_at, recorded_at),
            )

            gross_profit_idr = (
                total_revenue_idr - total_cogs_idr if total_cogs_idr is not None else None
            )
            result = {
                "sale_id": sale_id,
                "workspace_id": workspace_id,
                "total_revenue_idr": total_revenue_idr,
                "total_cogs_idr": total_cogs_idr,
                "cogs_status": sale_cogs_status,
                "gross_profit_idr": gross_profit_idr,
                "policy_version": POLICY_VERSION,
                "tax_status": "not_assessed",
                "tax_reason": DEFAULT_TAX_REASON,
                "currency": "IDR",
                "lines": line_results,
                "occurred_at": occurred_at,
                "recorded_at": recorded_at,
            }
            _record_audit(conn, workspace_id, actor, "sale.created", "sale", sale_id, result)
            self._save_idempotency(
                conn, workspace_id, "create_sale", idempotency_key, req_hash, 201, result, recorded_at
            )

            if fault_injector is not None and fault_stage == "pre_commit":
                fault_injector(conn)

            return 201, self._visible_sale(result, self._offering_read_scope_tx(conn, workspace_id, actor_id))

    def get_daily_report(
        self,
        workspace_id: str,
        actor_id: str | None,
        date_str: str | None = None,
        actor_status: str | None = None,
        *,
        connection: Any = None,
    ) -> dict[str, Any]:
        with (self._tx() if connection is None else nullcontext(connection)) as conn:
            for capability in ("finance.read", "inventory.read", "products.read"):
                self._assert_workspace_capability_tx(conn, workspace_id, actor_id, capability)

            ws_row = conn.execute(
                "SELECT timezone FROM workspaces WHERE workspace_id = ?",
                (workspace_id,),
            ).fetchone()
            ws_tz_name = ws_row["timezone"] if ws_row else "Asia/Jakarta"
            ws_tz = ZoneInfo(ws_tz_name)

            if date_str:
                try:
                    target_date = datetime.strptime(date_str, "%Y-%m-%d").date()
                except ValueError as exc:
                    raise DomainError(422, "invalid_date", "Format tanggal harus YYYY-MM-DD.") from exc
            else:
                target_date = datetime.now(ws_tz).date()

            start_local = datetime(target_date.year, target_date.month, target_date.day, tzinfo=ws_tz)
            end_local = start_local + timedelta(days=1)
            start_utc = start_local.astimezone(timezone.utc).isoformat()
            end_utc = end_local.astimezone(timezone.utc).isoformat()

            sales_rows = conn.execute(
                """
                SELECT * FROM sales
                WHERE workspace_id = ? AND occurred_at >= ? AND occurred_at < ?
                ORDER BY occurred_at ASC
                """,
                (workspace_id, start_utc, end_utc),
            ).fetchall()

            revenue_idr = sum(r["total_revenue_idr"] for r in sales_rows)
            has_open_cogs = any(r["cogs_status"] == "open" for r in sales_rows)
            if has_open_cogs:
                cogs_idr: int | None = None
                cogs_status = "open"
                gross_profit_idr: int | None = None
                gross_profit_status = "unavailable"
            else:
                cogs_idr = sum((r["total_cogs_idr"] or 0) for r in sales_rows)
                cogs_status = "assessed"
                gross_profit_idr = revenue_idr - cogs_idr
                gross_profit_status = "assessed"

            cash_rows = conn.execute(
                """
                SELECT * FROM cash_movements
                WHERE workspace_id = ? AND occurred_at >= ? AND occurred_at < ?
                ORDER BY occurred_at ASC
                """,
                (workspace_id, start_utc, end_utc),
            ).fetchall()
            cash_in_idr = sum(r["amount_idr"] for r in cash_rows if r["direction"] == "in")
            cash_out_idr = sum(r["amount_idr"] for r in cash_rows if r["direction"] == "out")
            net_cash_flow_idr = cash_in_idr - cash_out_idr

            # Ending inventory snapshot reconstructed strictly from stock_movements < end_utc
            mov_rows = conn.execute(
                """
                SELECT m.offering_id, o.name, o.unit, m.movement_type, m.qty_delta, m.total_cost_idr
                FROM stock_movements m
                JOIN offerings o ON o.offering_id = m.offering_id
                WHERE m.workspace_id = ? AND m.occurred_at < ?
                """,
                (workspace_id, end_utc),
            ).fetchall()

            inv_by_off: dict[str, dict[str, Any]] = {}
            for m in mov_rows:
                oid = m["offering_id"]
                if oid not in inv_by_off:
                    inv_by_off[oid] = {
                        "offering_id": oid,
                        "name": m["name"],
                        "unit": m["unit"],
                        "qty": Decimal("0"),
                        "value_idr": 0,
                    }
                inv_by_off[oid]["qty"] += Decimal(m["qty_delta"])
                cost = int(m["total_cost_idr"] or 0)
                if m["movement_type"] == "purchase_in":
                    inv_by_off[oid]["value_idr"] += cost
                else:
                    inv_by_off[oid]["value_idr"] -= cost

            inv_items = []
            total_inv_qty = Decimal("0")
            total_inv_value_idr = 0
            for oid, item in inv_by_off.items():
                val_idr = item["value_idr"]
                total_inv_qty += item["qty"]
                total_inv_value_idr += val_idr
                inv_items.append(
                    {
                        "offering_id": item["offering_id"],
                        "name": item["name"],
                        "unit": item["unit"],
                        "qty_remaining": str(item["qty"]),
                        "value_idr": val_idr,
                    }
                )

            purchase_rows = conn.execute(
                """
                SELECT p.*, o.name AS offering_name, o.unit AS unit
                FROM purchases p
                LEFT JOIN offerings o ON o.offering_id = p.offering_id
                WHERE p.workspace_id = ? AND p.occurred_at >= ? AND p.occurred_at < ?
                ORDER BY p.occurred_at ASC
                """,
                (workspace_id, start_utc, end_utc),
            ).fetchall()
            sale_ids = [r["sale_id"] for r in sales_rows]
            lines_by_sale: dict[str, list[dict[str, Any]]] = {}
            if sale_ids:
                placeholders = ",".join("?" for _ in sale_ids)
                line_rows = conn.execute(
                    f"""
                    SELECT l.*, o.name AS offering_name, o.unit AS unit
                    FROM sale_lines l
                    LEFT JOIN offerings o ON o.offering_id = l.offering_id
                    WHERE l.workspace_id = ? AND l.sale_id IN ({placeholders})
                    ORDER BY l.line_id ASC
                    """,
                    (workspace_id, *sale_ids),
                ).fetchall()
                for lr in line_rows:
                    lines_by_sale.setdefault(lr["sale_id"], []).append(dict(lr))
            sales_drill: list[dict[str, Any]] = []
            for r in sales_rows:
                sale_item = dict(r)
                sale_item["lines"] = lines_by_sale.get(r["sale_id"], [])
                sales_drill.append(sale_item)
            movement_rows = conn.execute(
                """
                SELECT m.*, o.name AS offering_name, o.unit AS unit
                FROM stock_movements m
                LEFT JOIN offerings o ON o.offering_id = m.offering_id
                WHERE m.workspace_id = ? AND m.occurred_at >= ? AND m.occurred_at < ?
                ORDER BY m.occurred_at ASC
                """,
                (workspace_id, start_utc, end_utc),
            ).fetchall()
            audit_rows = conn.execute(
                """
                SELECT event_id, workspace_id, actor, action, entity_type, entity_id, created_at
                FROM audit_events
                WHERE workspace_id = ? AND created_at >= ? AND created_at < ?
                  AND entity_type IN ('purchase', 'sale', 'offering', 'workspace')
                ORDER BY created_at DESC LIMIT 50
                """,
                (workspace_id, start_utc, end_utc),
            ).fetchall()

            return {
                "workspace_id": workspace_id,
                "period": {
                    "date": target_date.isoformat(),
                    "timezone": ws_tz_name,
                    "start_utc": start_utc,
                    "end_utc": end_utc,
                },
                "policy_version": POLICY_VERSION,
                "tax_status": "not_assessed",
                "tax_reason": DEFAULT_TAX_REASON,
                "currency": "IDR",
                "revenue_idr": revenue_idr,
                "cogs_idr": cogs_idr,
                "cogs_status": cogs_status,
                "gross_profit_idr": gross_profit_idr,
                "gross_profit_status": gross_profit_status,
                "cash_in_idr": cash_in_idr,
                "cash_out_idr": cash_out_idr,
                "net_cash_flow_idr": net_cash_flow_idr,
                "ending_inventory": {
                    "total_qty": str(total_inv_qty),
                    "total_value_idr": total_inv_value_idr,
                    "items": inv_items,
                },
                "drill_down": {
                    "purchases": [dict(r) for r in purchase_rows],
                    "sales": sales_drill,
                    "stock_movements": [dict(r) for r in movement_rows],
                    "cash_movements": [dict(r) for r in cash_rows],
                    "audit_events": [dict(r) for r in audit_rows],
                },
            }

    def bootstrap_demo_workspace(
        self,
        actor_id: str,
        scenario_slug: str = DEMO_SCENARIO_SLUG,
    ) -> tuple[int, dict[str, Any]]:
        """Idempotently provision an isolated synthetic demo workspace with exact oracle fixtures."""
        if not actor_id:
            raise DomainError(401, "unauthenticated", "Aktor tidak terautentikasi.")
        if scenario_slug not in {DEMO_SCENARIO_SLUG, TOKO_BAHAN_PANGAN_SCENARIO_SLUG}:
            raise DomainError(
                422,
                "invalid_demo_scenario",
                "Skenario demo tidak dikenal.",
                {"scenario_slug": f"Gunakan '{DEMO_SCENARIO_SLUG}'."},
            )

        now_jkt = datetime.now(JAKARTA_TZ)
        demo_date = now_jkt.date().isoformat()
        start_of_day = datetime(now_jkt.year, now_jkt.month, now_jkt.day, tzinfo=JAKARTA_TZ)
        if (now_jkt - start_of_day).total_seconds() >= 180:
            t1_dt = now_jkt - timedelta(seconds=120)
            t2_dt = now_jkt - timedelta(seconds=60)
            t3_dt = now_jkt - timedelta(seconds=10)
        else:
            t1_dt = start_of_day
            t2_dt = start_of_day
            t3_dt = start_of_day
        t1 = t1_dt.astimezone(timezone.utc).isoformat()
        t2 = t2_dt.astimezone(timezone.utc).isoformat()
        t3 = t3_dt.astimezone(timezone.utc).isoformat()

        with self._tx(immediate=True) as conn:
            conn.acquire_write_lock(f"principal:{actor_id}")
            existing = conn.execute(
                """
                SELECT w.* FROM workspaces w
                JOIN workspace_memberships m ON m.workspace_id = w.workspace_id
                WHERE m.actor_id = ? AND m.revoked_at IS NULL
                    AND w.is_demo = ? AND w.demo_slug = ?
                ORDER BY w.created_at ASC LIMIT 1
                """,
                (actor_id, True, scenario_slug),
            ).fetchone()
            if existing:
                seed_row = conn.execute(
                    "SELECT MIN(occurred_at) AS first_ts FROM purchases WHERE workspace_id = ?",
                    (existing["workspace_id"],),
                ).fetchone()
                seed_ts = (
                    seed_row["first_ts"]
                    if seed_row and seed_row["first_ts"]
                    else existing["created_at"]
                )
                seed_dt = datetime.fromisoformat(str(seed_ts).replace("Z", "+00:00"))
                if seed_dt.tzinfo is None:
                    seed_dt = seed_dt.replace(tzinfo=timezone.utc)
                existing_demo_date = seed_dt.astimezone(JAKARTA_TZ).date().isoformat()
                return 200, {
                    "workspace": _row_to_workspace(existing),
                    "created": False,
                    "idempotent_replay": True,
                    "scenario_slug": scenario_slug,
                    "demo_date": existing_demo_date,
                }

            now_utc = _utc_now()
            ws_id = f"ws_{uuid.uuid4().hex[:12]}"

            if scenario_slug == TOKO_BAHAN_PANGAN_SCENARIO_SLUG:
                ws_name = "Toko Bahan Pangan"
                b_type = "goods_retail"
                conn.execute(
                    """
                    INSERT INTO workspaces (
                        workspace_id, name, business_type, currency, timezone, is_demo, demo_slug, created_at
                    ) VALUES (?, ?, ?, 'IDR', 'Asia/Jakarta', ?, ?, ?)
                    """,
                    (ws_id, ws_name, b_type, True, scenario_slug, now_utc),
                )
                conn.execute(
                    """
                    INSERT INTO workspace_memberships (workspace_id, actor_id, role, created_at, revoked_at)
                    VALUES (?, ?, 'owner', ?, NULL)
                    """,
                    (ws_id, actor_id, now_utc),
                )

                off_beras_id = f"off_{uuid.uuid4().hex[:12]}"
                conn.execute(
                    """
                    INSERT INTO offerings (
                        offering_id, workspace_id, name, offering_type, unit_price_idr,
                        unit, requires_stock_movement, valuation_method,
                        tax_status, tax_reason, tax_amount, created_at
                    ) VALUES (?, ?, 'Beras Medium', 'goods', 14500, 'kg', 1, 'WA', 'not_assessed', ?, NULL, ?)
                    """,
                    (off_beras_id, ws_id, DEFAULT_TAX_REASON, now_utc),
                )
                _record_audit(
                    conn,
                    ws_id,
                    actor_id,
                    "offering.created",
                    "offering",
                    off_beras_id,
                    {"offering_id": off_beras_id, "name": "Beras Medium", "offering_type": "goods", "unit_price_idr": 14500, "unit": "kg"},
                )

                # Purchase: 10 kg @ Rp120.000 (biaya per unit Rp12.000/kg)
                pur_id = f"pur_{uuid.uuid4().hex[:12]}"
                bat_id = f"bat_{uuid.uuid4().hex[:12]}"
                conn.execute(
                    """
                    INSERT INTO purchases (
                        purchase_id, workspace_id, offering_id, qty, total_cost_idr,
                        payment_method, occurred_at, recorded_at
                    ) VALUES (?, ?, ?, '10', 120000, 'cash', ?, ?)
                    """,
                    (pur_id, ws_id, off_beras_id, t1, now_utc),
                )
                conn.execute(
                    """
                    INSERT INTO inventory_batches (
                        batch_id, workspace_id, offering_id, purchase_id, qty_initial, qty_remaining,
                        total_cost_idr, occurred_at, recorded_at
                    ) VALUES (?, ?, ?, ?, '10', '8', 120000, ?, ?)
                    """,
                    (bat_id, ws_id, off_beras_id, pur_id, t1, now_utc),
                )
                conn.execute(
                    """
                    INSERT INTO stock_movements (
                        movement_id, workspace_id, offering_id, movement_type, qty_delta,
                        unit_cost_idr, total_cost_idr, reference_type, reference_id, occurred_at, recorded_at
                    ) VALUES (?, ?, ?, 'purchase_in', '10', '12000', 120000, 'purchase', ?, ?, ?)
                    """,
                    (f"mov_{uuid.uuid4().hex[:12]}", ws_id, off_beras_id, pur_id, t1, now_utc),
                )
                conn.execute(
                    """
                    INSERT INTO cash_movements (
                        cash_id, workspace_id, direction, amount_idr, reference_type, reference_id, occurred_at, recorded_at
                    ) VALUES (?, ?, 'out', 120000, 'purchase', ?, ?, ?)
                    """,
                    (f"csh_{uuid.uuid4().hex[:12]}", ws_id, pur_id, t1, now_utc),
                )
                _record_audit(
                    conn,
                    ws_id,
                    actor_id,
                    "purchase.created",
                    "purchase",
                    pur_id,
                    {"purchase_id": pur_id, "offering_id": off_beras_id, "qty": "10", "total_cost_idr": 120000},
                )

                # Sale: 2 kg @ Rp14.500 (omzet Rp29.000, HPP Rp24.000, laba kotor Rp5.000)
                sale_id = f"sal_{uuid.uuid4().hex[:12]}"
                line_id = f"lin_{uuid.uuid4().hex[:12]}"
                conn.execute(
                    """
                    INSERT INTO sales (
                        sale_id, workspace_id, total_revenue_idr, total_cogs_idr, cogs_status,
                        policy_version, tax_status, tax_reason, occurred_at, recorded_at
                    ) VALUES (?, ?, 29000, 24000, 'assessed', ?, 'not_assessed', ?, ?, ?)
                    """,
                    (sale_id, ws_id, POLICY_VERSION, DEFAULT_TAX_REASON, t2, now_utc),
                )
                conn.execute(
                    """
                    INSERT INTO sale_lines (
                        line_id, sale_id, workspace_id, offering_id, offering_type,
                        qty, revenue_idr, cogs_idr, cost_status
                    ) VALUES (?, ?, ?, ?, 'goods', '2', 29000, 24000, 'assessed')
                    """,
                    (line_id, sale_id, ws_id, off_beras_id),
                )
                conn.execute(
                    """
                    INSERT INTO stock_movements (
                        movement_id, workspace_id, offering_id, movement_type, qty_delta,
                        unit_cost_idr, total_cost_idr, reference_type, reference_id, occurred_at, recorded_at
                    ) VALUES (?, ?, ?, 'sale_out', '-2', '12000', 24000, 'sale', ?, ?, ?)
                    """,
                    (f"mov_{uuid.uuid4().hex[:12]}", ws_id, off_beras_id, sale_id, t2, now_utc),
                )
                conn.execute(
                    """
                    INSERT INTO cash_movements (
                        cash_id, workspace_id, direction, amount_idr, reference_type, reference_id, occurred_at, recorded_at
                    ) VALUES (?, ?, 'in', 29000, 'sale', ?, ?, ?)
                    """,
                    (f"csh_{uuid.uuid4().hex[:12]}", ws_id, sale_id, t2, now_utc),
                )

                conn.execute(
                    "INSERT INTO inventory_pools (workspace_id, offering_id, qty_on_hand, total_value_idr) VALUES (?, ?, '8', 96000)",
                    (ws_id, off_beras_id),
                )
                _record_audit(
                    conn,
                    ws_id,
                    actor_id,
                    "sale.created",
                    "sale",
                    sale_id,
                    {"sale_id": sale_id, "total_revenue_idr": 29000, "total_cogs_idr": 24000, "gross_profit_idr": 5000},
                )

                ws_dict = {
                    "workspace_id": ws_id,
                    "name": ws_name,
                    "business_type": b_type,
                    "currency": "IDR",
                    "timezone": "Asia/Jakarta",
                    "is_demo": True,
                    "demo_slug": scenario_slug,
                    "created_at": now_utc,
                }
                _record_audit(
                    conn,
                    ws_id,
                    actor_id,
                    "demo.bootstrapped",
                    "workspace",
                    ws_id,
                    {"scenario_slug": scenario_slug, "demo_date": demo_date},
                )
                return 201, {
                    "workspace": ws_dict,
                    "created": True,
                    "idempotent_replay": False,
                    "scenario_slug": scenario_slug,
                    "demo_date": demo_date,
                }

            ws_name = "Warung Bakso & Sembako (Demo Sintetis)"
            conn.execute(
                """
                INSERT INTO workspaces (
                    workspace_id, name, business_type, currency, timezone, is_demo, demo_slug, created_at
                ) VALUES (?, ?, 'umkm_hybrid', 'IDR', 'Asia/Jakarta', ?, ?, ?)
                """,
                (ws_id, ws_name, True, scenario_slug, now_utc),
            )
            conn.execute(
                """
                INSERT INTO workspace_memberships (workspace_id, actor_id, role, created_at, revoked_at)
                VALUES (?, ?, 'owner', ?, NULL)
                """,
                (ws_id, actor_id, now_utc),
            )

            off_bakso_id = f"off_{uuid.uuid4().hex[:12]}"
            off_beras_id = f"off_{uuid.uuid4().hex[:12]}"
            off_jasa_id = f"off_{uuid.uuid4().hex[:12]}"

            demo_offerings = [
                (off_bakso_id, "Bakso Urat", "goods", 15000, "pcs", True, "WA"),
                (off_beras_id, "Beras Medium", "goods", 14500, "kg", True, "WA"),
                (off_jasa_id, "Jasa Katering Acara", "service", 500000, "sesi", False, None),
            ]
            for oid, oname, otype, oprice, ounit, req_stk, val_method in demo_offerings:
                conn.execute(
                    """
                    INSERT INTO offerings (
                        offering_id, workspace_id, name, offering_type, unit_price_idr,
                        unit, requires_stock_movement, valuation_method,
                        tax_status, tax_reason, tax_amount, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'not_assessed', ?, NULL, ?)
                    """,
                    (oid, ws_id, oname, otype, oprice, ounit, req_stk, val_method, DEFAULT_TAX_REASON, now_utc),
                )
                _record_audit(
                    conn,
                    ws_id,
                    actor_id,
                    "offering.created",
                    "offering",
                    oid,
                    {"offering_id": oid, "name": oname, "offering_type": otype, "unit_price_idr": oprice, "unit": ounit},
                )

            # Purchase 1: Bakso Urat 10 pcs @ Rp9.000 = Rp90.000 (cash out Rp90.000)
            pur1_id = f"pur_{uuid.uuid4().hex[:12]}"
            bat1_id = f"bat_{uuid.uuid4().hex[:12]}"
            conn.execute(
                """
                INSERT INTO purchases (
                    purchase_id, workspace_id, offering_id, qty, total_cost_idr,
                    payment_method, occurred_at, recorded_at
                ) VALUES (?, ?, ?, '10', 90000, 'cash', ?, ?)
                """,
                (pur1_id, ws_id, off_bakso_id, t1, now_utc),
            )
            conn.execute(
                """
                INSERT INTO inventory_batches (
                    batch_id, workspace_id, offering_id, purchase_id, qty_initial, qty_remaining,
                    total_cost_idr, occurred_at, recorded_at
                ) VALUES (?, ?, ?, ?, '10', '6', 90000, ?, ?)
                """,
                (bat1_id, ws_id, off_bakso_id, pur1_id, t1, now_utc),
            )
            conn.execute(
                """
                INSERT INTO stock_movements (
                    movement_id, workspace_id, offering_id, movement_type, qty_delta,
                    unit_cost_idr, total_cost_idr, reference_type, reference_id, occurred_at, recorded_at
                ) VALUES (?, ?, ?, 'purchase_in', '10', '9000', 90000, 'purchase', ?, ?, ?)
                """,
                (f"mov_{uuid.uuid4().hex[:12]}", ws_id, off_bakso_id, pur1_id, t1, now_utc),
            )
            conn.execute(
                """
                INSERT INTO cash_movements (
                    cash_id, workspace_id, direction, amount_idr, reference_type, reference_id, occurred_at, recorded_at
                ) VALUES (?, ?, 'out', 90000, 'purchase', ?, ?, ?)
                """,
                (f"csh_{uuid.uuid4().hex[:12]}", ws_id, pur1_id, t1, now_utc),
            )
            _record_audit(
                conn,
                ws_id,
                actor_id,
                "purchase.created",
                "purchase",
                pur1_id,
                {"purchase_id": pur1_id, "offering_id": off_bakso_id, "qty": "10", "total_cost_idr": 90000},
            )

            # Purchase 2: Beras Medium 10 kg @ Rp12.000 = Rp120.000 (cash out Rp120.000)
            pur2_id = f"pur_{uuid.uuid4().hex[:12]}"
            bat2_id = f"bat_{uuid.uuid4().hex[:12]}"
            conn.execute(
                """
                INSERT INTO purchases (
                    purchase_id, workspace_id, offering_id, qty, total_cost_idr,
                    payment_method, occurred_at, recorded_at
                ) VALUES (?, ?, ?, '10', 120000, 'cash', ?, ?)
                """,
                (pur2_id, ws_id, off_beras_id, t2, now_utc),
            )
            conn.execute(
                """
                INSERT INTO inventory_batches (
                    batch_id, workspace_id, offering_id, purchase_id, qty_initial, qty_remaining,
                    total_cost_idr, occurred_at, recorded_at
                ) VALUES (?, ?, ?, ?, '10', '10', 120000, ?, ?)
                """,
                (bat2_id, ws_id, off_beras_id, pur2_id, t2, now_utc),
            )
            conn.execute(
                """
                INSERT INTO stock_movements (
                    movement_id, workspace_id, offering_id, movement_type, qty_delta,
                    unit_cost_idr, total_cost_idr, reference_type, reference_id, occurred_at, recorded_at
                ) VALUES (?, ?, ?, 'purchase_in', '10', '12000', 120000, 'purchase', ?, ?, ?)
                """,
                (f"mov_{uuid.uuid4().hex[:12]}", ws_id, off_beras_id, pur2_id, t2, now_utc),
            )
            conn.execute(
                """
                INSERT INTO cash_movements (
                    cash_id, workspace_id, direction, amount_idr, reference_type, reference_id, occurred_at, recorded_at
                ) VALUES (?, ?, 'out', 120000, 'purchase', ?, ?, ?)
                """,
                (f"csh_{uuid.uuid4().hex[:12]}", ws_id, pur2_id, t2, now_utc),
            )
            _record_audit(
                conn,
                ws_id,
                actor_id,
                "purchase.created",
                "purchase",
                pur2_id,
                {"purchase_id": pur2_id, "offering_id": off_beras_id, "qty": "10", "total_cost_idr": 120000},
            )

            # Sale 1: Bakso Urat 4 pcs = Rp60.000 (HPP Rp36.000, gross profit Rp24.000)
            sale_id = f"sal_{uuid.uuid4().hex[:12]}"
            line_id = f"lin_{uuid.uuid4().hex[:12]}"
            conn.execute(
                """
                INSERT INTO sales (
                    sale_id, workspace_id, total_revenue_idr, total_cogs_idr, cogs_status,
                    policy_version, tax_status, tax_reason, occurred_at, recorded_at
                ) VALUES (?, ?, 60000, 36000, 'assessed', ?, 'not_assessed', ?, ?, ?)
                """,
                (sale_id, ws_id, POLICY_VERSION, DEFAULT_TAX_REASON, t3, now_utc),
            )
            conn.execute(
                """
                INSERT INTO sale_lines (
                    line_id, sale_id, workspace_id, offering_id, offering_type,
                    qty, revenue_idr, cogs_idr, cost_status
                ) VALUES (?, ?, ?, ?, 'goods', '4', 60000, 36000, 'assessed')
                """,
                (line_id, sale_id, ws_id, off_bakso_id),
            )
            conn.execute(
                """
                INSERT INTO stock_movements (
                    movement_id, workspace_id, offering_id, movement_type, qty_delta,
                    unit_cost_idr, total_cost_idr, reference_type, reference_id, occurred_at, recorded_at
                ) VALUES (?, ?, ?, 'sale_out', '-4', '9000', 36000, 'sale', ?, ?, ?)
                """,
                (f"mov_{uuid.uuid4().hex[:12]}", ws_id, off_bakso_id, sale_id, t3, now_utc),
            )
            conn.execute(
                """
                INSERT INTO cash_movements (
                    cash_id, workspace_id, direction, amount_idr, reference_type, reference_id, occurred_at, recorded_at
                ) VALUES (?, ?, 'in', 60000, 'sale', ?, ?, ?)
                """,
                (f"csh_{uuid.uuid4().hex[:12]}", ws_id, sale_id, t3, now_utc),
            )

            # Ending pools: Bakso 6 pcs / Rp54.000; Beras 10 kg / Rp120.000 -> total Rp174.000
            conn.execute(
                "INSERT INTO inventory_pools (workspace_id, offering_id, qty_on_hand, total_value_idr) VALUES (?, ?, '6', 54000)",
                (ws_id, off_bakso_id),
            )
            conn.execute(
                "INSERT INTO inventory_pools (workspace_id, offering_id, qty_on_hand, total_value_idr) VALUES (?, ?, '10', 120000)",
                (ws_id, off_beras_id),
            )

            _record_audit(
                conn,
                ws_id,
                actor_id,
                "sale.created",
                "sale",
                sale_id,
                {"sale_id": sale_id, "total_revenue_idr": 60000, "total_cogs_idr": 36000, "gross_profit_idr": 24000},
            )
            ws_dict = {
                "workspace_id": ws_id,
                "name": ws_name,
                "business_type": "umkm_hybrid",
                "currency": "IDR",
                "timezone": "Asia/Jakarta",
                "is_demo": True,
                "demo_slug": scenario_slug,
                "created_at": now_utc,
            }
            _record_audit(
                conn,
                ws_id,
                actor_id,
                "demo.bootstrapped",
                "workspace",
                ws_id,
                {"scenario_slug": scenario_slug, "demo_date": demo_date},
            )

            return 201, {
                "workspace": ws_dict,
                "created": True,
                "idempotent_replay": False,
                "scenario_slug": scenario_slug,
                "demo_date": demo_date,
            }

    def simulate_price(
        self,
        workspace_id: str,
        actor_id: str,
        payload: dict[str, Any],
    ) -> dict[str, Any]:
        """Read-only price & discount simulation; never mutates offerings, stock, or ledger."""
        with self._tx() as conn:
            self._assert_workspace_capability_tx(conn, workspace_id, actor_id, "finance.read")
            validated = validate_simulation_input(payload)
            offering_name: str | None = None
            offering_type: str | None = None
            base_price_idr = validated.selling_price_idr
            unit_cost_idr = validated.unit_cost_idr

            if validated.offering_id is not None:
                self._assert_workspace_capability_tx(conn, workspace_id, actor_id, "products.read")
                self._assert_workspace_capability_tx(conn, workspace_id, actor_id, "inventory.read")
                off = conn.execute(
                    "SELECT * FROM offerings WHERE workspace_id = ? AND offering_id = ?",
                    (workspace_id, validated.offering_id),
                ).fetchone()
                if not off:
                    raise DomainError(
                        404,
                        "offering_not_found",
                        f"Offering {validated.offering_id} tidak ditemukan.",
                    )
                offering_name = off["name"]
                offering_type = off["offering_type"]
                if base_price_idr is None:
                    base_price_idr = int(off["unit_price_idr"])
                if unit_cost_idr is None and off["requires_stock_movement"]:
                    pool = conn.execute(
                        "SELECT qty_on_hand, total_value_idr FROM inventory_pools WHERE workspace_id = ? AND offering_id = ?",
                        (workspace_id, validated.offering_id),
                    ).fetchone()
                    if pool and Decimal(pool["qty_on_hand"]) > 0:
                        unit_cost_idr = round_idr(
                            Decimal(pool["total_value_idr"]) / Decimal(pool["qty_on_hand"])
                        )

            assert base_price_idr is not None
            result = compute_price_simulation(
                selling_price_idr=base_price_idr,
                discount_percent=validated.discount_percent,
                unit_cost_idr=unit_cost_idr,
            )
            return {
                "workspace_id": workspace_id,
                "offering_id": validated.offering_id,
                "offering_name": offering_name,
                "offering_type": offering_type,
                **result,
                "read_only": True,
                "simulation_note": "Simulasi bersifat read-only dan tidak mengubah offering, stok, atau ledger.",
            }

    def list_benchmark_snapshots(
        self,
        workspace_id: str,
        actor_id: str,
    ) -> list[dict[str, Any]]:
        """List attributed market price benchmark snapshots for a workspace."""
        with self._tx() as conn:
            self._assert_workspace_capability_tx(conn, workspace_id, actor_id, "products.read")
            return [dict(item) for item in BENCHMARK_SNAPSHOTS]

    def compare_price_benchmark(
        self,
        workspace_id: str,
        actor_id: str,
        payload: dict[str, Any],
    ) -> dict[str, Any]:
        """Read-only price benchmark comparison; never mutates offerings, stock, or ledger."""
        with self._tx() as conn:
            self._assert_workspace_capability_tx(conn, workspace_id, actor_id, "products.read")
            offering_id, observation = validate_benchmark_input(payload)
            off = conn.execute(
                "SELECT * FROM offerings WHERE workspace_id = ? AND offering_id = ?",
                (workspace_id, offering_id),
            ).fetchone()
            if not off:
                raise DomainError(
                    404,
                    "offering_not_found",
                    f"Offering {offering_id} tidak ditemukan.",
                )
            result = compute_price_benchmark(
                offering_unit=off["unit"],
                offering_unit_price_idr=int(off["unit_price_idr"]),
                observation=observation,
            )
            return {
                "workspace_id": workspace_id,
                "offering_id": offering_id,
                "offering_name": off["name"],
                "offering_type": off["offering_type"],
                **result,
                "read_only": True,
                "catalog_unchanged": True,
                "benchmark_note": "Benchmark bersifat read-only dan tidak mengubah harga katalog (unit_price_idr), stok, atau ledger.",
            }

    def get_ai_review_config(
        self,
        workspace_id: str,
        actor_id: str | None,
        *,
        private_access: bool = False,
    ) -> dict[str, Any]:
        from app.ai_review import get_ai_provider_config_status, is_public_mode

        if is_public_mode() and not private_access:
            raise DomainError(403, "ai_public_disabled", "Fitur AI dinonaktifkan pada mode publik.")
        with self._tx() as conn:
            self._assert_workspace_capability_tx(conn, workspace_id, actor_id, "ai.review")
        return {
            "workspace_id": workspace_id,
            **get_ai_provider_config_status(private_access=private_access),
        }

    def run_daily_ai_review(
        self,
        workspace_id: str,
        actor_id: str | None,
        payload: dict[str, Any] | None = None,
        provider_callable: Any = None,
        *,
        private_access: bool = False,
    ) -> dict[str, Any]:
        from app.ai_review import STUB_MODES, execute_ai_review, is_public_mode

        if is_public_mode() and not private_access:
            raise DomainError(403, "ai_public_disabled", "Fitur AI dinonaktifkan pada mode publik.")

        self.require_workspace_capability(workspace_id, actor_id, "ai.review")
        with self._tx() as conn:
            self._assert_workspace_access(conn, workspace_id, actor_id)

        body = payload if isinstance(payload, dict) else {}
        date_str = body.get("date")
        if date_str is not None and not isinstance(date_str, str):
            raise DomainError(422, "invalid_date", "Format tanggal harus string YYYY-MM-DD.")

        import math
        import os

        stub_mode = body.get("stub_mode") or None
        if stub_mode is not None:
            if private_access or (os.environ.get("MARKETSTUDIO_ENV") == "production" and os.environ.get("MARKETSTUDIO_ENABLE_AI_STUBS") != "1"):
                raise DomainError(403, "stub_disabled", "Stub mode dinonaktifkan di production.")
            if stub_mode not in STUB_MODES:
                raise DomainError(
                    422,
                    "invalid_stub_mode",
                    f"stub_mode tidak dikenal. Pilihan: {', '.join(sorted(STUB_MODES))}.",
                )

        raw_timeout = body.get("timeout_seconds", 8.0)
        if isinstance(raw_timeout, bool):
            raise DomainError(422, "invalid_timeout", "timeout_seconds harus berupa angka.")
        try:
            timeout_seconds = float(raw_timeout)
        except (TypeError, ValueError) as exc:
            raise DomainError(422, "invalid_timeout", "timeout_seconds harus berupa angka.") from exc
        if not math.isfinite(timeout_seconds) or timeout_seconds <= 0 or timeout_seconds > 30:
            raise DomainError(422, "invalid_timeout", "timeout_seconds harus di antara 0 dan 30 detik.")

        report = self.get_daily_report(workspace_id, actor_id, date_str=date_str)
        result = execute_ai_review(
            report,
            stub_mode=stub_mode,
            timeout_seconds=timeout_seconds,
            provider_callable=provider_callable,
            private_access=private_access,
        )
        return {
            "workspace_id": workspace_id,
            "read_only": True,
            "ledger_unchanged": True,
            **result,
        }

    # --- Creative Studio (#42): Licensed Local Assets, Poster Drafts, Preview & Export ---

    def _assert_poster_access(self, conn: Any, workspace_id: str, actor_id: str | None) -> None:
        self._assert_workspace_capability_tx(conn, workspace_id, actor_id, "creative.read")

    def _assert_poster_write_access(self, conn: Any, workspace_id: str, actor_id: str | None) -> None:
        self._assert_poster_access(conn, workspace_id, actor_id)
        self._assert_workspace_capability_tx(conn, workspace_id, actor_id, "creative.write")

    def _assert_creative_product_scope_tx(
        self, conn: Any, workspace_id: str, actor_id: str | None, offering_id: str | None, asset_id: str, *, contains_offering_facts: bool = False,
    ) -> None:
        if contains_offering_facts or offering_id is not None or asset_id.startswith("img_"):
            self._assert_workspace_capability_tx(conn, workspace_id, actor_id, "products.read")

    @staticmethod
    def _generated_asset_record(row: Any) -> dict[str, Any]:
        provenance = json.loads(row["provenance_json"])
        stub = provenance["provider"] == "stub_test"
        return {
            "asset_id": row["asset_id"],
            "title": "Simulasi gambar AI (stub)" if stub else "Gambar AI",
            "mime_type": "image/png",
            "asset_source": "ai_generated",
            "asset_license": "internal_use_only",
            "license_status": "verified",
            "attribution_text": "Simulasi AI (stub)" if stub else "Gambar dari penyedia AI",
            "asset_provenance": provenance,
            "sha256": provenance["sha256"],
            "is_builtin": False,
            "created_at": row["created_at"],
        }

    def generate_creative_image(
        self, workspace_id: str, actor_id: str, asset_id: str, payload: dict[str, Any],
        *, provider: ImageProvider | None = None,
    ) -> dict[str, Any]:
        from app.ai_review import is_public_mode

        if is_public_mode():
            raise DomainError(403, "ai_public_disabled", "Fitur AI dinonaktifkan pada mode publik.")
        self.require_workspace_capability(workspace_id, actor_id, "creative.generate")
        with self._tx(immediate=True) as conn:
            conn.acquire_write_lock(f"creative-image:{workspace_id}:{asset_id}")
            self._assert_poster_write_access(conn, workspace_id, actor_id)
            self._assert_workspace_capability_tx(conn, workspace_id, actor_id, "creative.generate")
            self._assert_workspace_capability_tx(conn, workspace_id, actor_id, "products.read")
            if not isinstance(payload, dict) or set(payload) != {"offering_id", "style"}:
                raise DomainError(422, "invalid_image_brief", "Pilih produk atau jasa dan gaya gambar sintetis.")
            offering_id, style = payload["offering_id"], payload["style"]
            if not isinstance(offering_id, str) or not isinstance(style, str) or style not in STYLES:
                raise DomainError(422, "invalid_image_brief", "Pilih produk atau jasa dan gaya gambar sintetis.")
            offering = conn.execute(
                "SELECT offering_type FROM offerings WHERE workspace_id = ? AND offering_id = ?",
                (workspace_id, offering_id),
            ).fetchone()
            if not offering:
                raise DomainError(404, "offering_not_found", "Offering tidak ditemukan pada workspace ini.")
            now = _utc_now()
            inserted = conn.execute(
                """INSERT INTO creative_image_attempts (workspace_id, asset_id, actor_id, status, created_at)
                   VALUES (?, ?, ?, 'pending', ?) ON CONFLICT (workspace_id, asset_id) DO NOTHING""",
                (workspace_id, asset_id, actor_id, now),
            )
            if not inserted.rowcount:
                raise DomainError(409, "image_attempt_exists", "Permintaan sudah digunakan. Mulai percobaan baru.")

        prompt = synthetic_prompt(offering["offering_type"], style)
        error = None
        try:
            provider = provider if provider is not None else configured_provider()
            png, width, height = normalize_image(provider.generate(prompt))
        except DomainError as exc:
            error = exc
        except TimeoutError:
            error = provider_error("image_provider_timeout")
        except Exception:
            error = provider_error()

        with self._tx(immediate=True) as conn:
            conn.acquire_write_lock(f"creative-image:{workspace_id}:{asset_id}")
            self._assert_poster_write_access(conn, workspace_id, actor_id)
            self._assert_workspace_capability_tx(conn, workspace_id, actor_id, "creative.generate")
            self._assert_workspace_capability_tx(conn, workspace_id, actor_id, "products.read")
            attempt = conn.execute(
                "SELECT status FROM creative_image_attempts WHERE workspace_id = ? AND asset_id = ?",
                (workspace_id, asset_id),
            ).fetchone()
            if attempt["status"] == "cancelled":
                raise DomainError(409, "image_cancelled", "Pembuatan gambar dibatalkan.")
            if error is not None:
                conn.execute(
                    "UPDATE creative_image_attempts SET status = 'failed' WHERE workspace_id = ? AND asset_id = ?",
                    (workspace_id, asset_id),
                )
            else:
                generated_at = _utc_now()
                provenance = {
                    "type": "generated",
                    "rights": "internal_use_only",
                    "offering_id": offering_id,
                    "brief": {"offering_type": offering["offering_type"], "style": style},
                    "prompt": prompt,
                    "provider": provider.name,
                    "generated_at": generated_at,
                    "sha256": hashlib.sha256(png).hexdigest(),
                    "width": width,
                    "height": height,
                }
                row = {"asset_id": asset_id, "created_at": generated_at, "provenance_json": json.dumps(provenance)}
                conn.execute(
                    """UPDATE creative_image_attempts SET status = 'ready', provenance_json = ?, png = ?,
                       created_at = ? WHERE workspace_id = ? AND asset_id = ?""",
                    (row["provenance_json"], png, generated_at, workspace_id, asset_id),
                )
                _record_audit(conn, workspace_id, actor_id, "creative_image.generated", "creative_asset",
                              asset_id, {"provider": provider.name, "offering_id": offering_id})
        if error is not None:
            raise error
        return {**self._generated_asset_record(row),
                "preview_data_url": "data:image/png;base64," + base64.b64encode(png).decode("ascii")}

    def cancel_creative_image(self, workspace_id: str, actor_id: str, asset_id: str) -> None:
        with self._tx(immediate=True) as conn:
            conn.acquire_write_lock(f"creative-image:{workspace_id}:{asset_id}")
            self._assert_poster_write_access(conn, workspace_id, actor_id)
            result = conn.execute(
                """INSERT INTO creative_image_attempts (workspace_id, asset_id, actor_id, status, created_at)
                   VALUES (?, ?, ?, 'cancelled', ?)
                   ON CONFLICT (workspace_id, asset_id) DO UPDATE SET status = 'cancelled'
                   WHERE actor_id = excluded.actor_id AND status IN ('pending', 'cancelled')""",
                (workspace_id, asset_id, actor_id, _utc_now()),
            )
            if not result.rowcount:
                raise DomainError(409, "image_cancel_conflict", "Permintaan gambar sudah selesai atau tidak tersedia.")

    def _resolve_asset_record(
        self,
        conn: Any,
        workspace_id: str,
        asset_id: str,
    ) -> dict[str, Any]:
        if asset_id in BUILTIN_ASSET_MAP:
            return dict(BUILTIN_ASSET_MAP[asset_id])
        generated = conn.execute(
            """SELECT asset_id, provenance_json, png, created_at FROM creative_image_attempts
               WHERE workspace_id = ? AND asset_id = ? AND status = 'ready'""",
            (workspace_id, asset_id),
        ).fetchone()
        if generated:
            return {**self._generated_asset_record(generated), "png": generated["png"]}
        row = conn.execute(
            "SELECT * FROM creative_assets WHERE workspace_id = ? AND asset_id = ?",
            (workspace_id, asset_id),
        ).fetchone()
        if not row:
            raise DomainError(
                404,
                "asset_not_found",
                f"Aset '{asset_id}' tidak ditemukan pada workspace ini.",
                {"asset_id": "Aset tidak ditemukan pada workspace aktif."},
            )
        provenance: dict[str, Any] = {}
        try:
            parsed = json.loads(row["asset_provenance_json"])
            if isinstance(parsed, dict):
                provenance = parsed
        except (TypeError, ValueError):
            provenance = {}
        return {
            "asset_id": row["asset_id"],
            "workspace_id": row["workspace_id"],
            "title": row["title"],
            "mime_type": row["mime_type"],
            "file_path": row["file_path"],
            "filename": Path(row["file_path"]).name,
            "asset_source": row["asset_source"],
            "asset_license": row["asset_license"],
            "license_status": row["license_status"],
            "attribution_text": row["attribution_text"],
            "asset_provenance": provenance,
            "is_builtin": False,
            "created_at": row["created_at"],
        }

    def _row_to_poster_draft(self, row: Any) -> dict[str, Any]:
        copy_prov = None
        if row["copy_provenance_json"]:
            try:
                copy_prov = json.loads(row["copy_provenance_json"])
            except (TypeError, ValueError):
                copy_prov = None
        asset_prov: dict[str, Any] = {}
        try:
            parsed_ap = json.loads(row["asset_provenance_json"])
            if isinstance(parsed_ap, dict):
                asset_prov = parsed_ap
        except (TypeError, ValueError):
            asset_prov = {}
        version = int(row["version"])
        last_prev_ver = (
            int(row["last_previewed_version"])
            if row["last_previewed_version"] is not None
            else None
        )
        preview_synced = (
            last_prev_ver == version
            and row["last_previewed_hash"] == row["revision_hash"]
        )
        return {
            "draft_id": row["draft_id"],
            "workspace_id": row["workspace_id"],
            "offering_id": row["offering_id"],
            "title": row["title"],
            "headline": row["headline"],
            "caption": row["caption"],
            "cta_text": row["cta_text"],
            "price_label": row["price_label"],
            "copy_source": row["copy_source"],
            "copy_provenance": copy_prov,
            "asset_id": row["asset_id"],
            "asset_source": row["asset_source"],
            "asset_license": row["asset_license"],
            "asset_provenance": asset_prov,
            "version": version,
            "revision_hash": row["revision_hash"],
            "status": "archived" if row["archived_at"] else row["status"],
            "archived_at": row["archived_at"],
            "published": False,
            "last_previewed_version": last_prev_ver,
            "last_previewed_hash": row["last_previewed_hash"],
            "last_previewed_at": row["last_previewed_at"],
            "preview_synced": preview_synced,
            "created_by": row["created_by"],
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
        }

    def list_creative_assets(
        self,
        workspace_id: str,
        actor_id: str | None,
    ) -> list[dict[str, Any]]:
        """List verified licensed local sample assets plus workspace-scoped custom assets."""
        with self._tx() as conn:
            self._assert_poster_access(conn, workspace_id, actor_id)
            can_read_products = self._offering_read_scope_tx(conn, workspace_id, actor_id)[2]
            items = [
                {
                    **item,
                    "asset_provenance": dict(item["asset_provenance"]),
                }
                for item in LICENSED_LOCAL_ASSETS
            ]
            rows = conn.execute(
                "SELECT * FROM creative_assets WHERE workspace_id = ? ORDER BY created_at DESC",
                (workspace_id,),
            ).fetchall()
            for r in rows:
                items.append(self._resolve_asset_record(conn, workspace_id, r["asset_id"]))
            if not can_read_products:
                return items
            generated = conn.execute(
                """SELECT asset_id, provenance_json, created_at FROM creative_image_attempts
                   WHERE workspace_id = ? AND status = 'ready' ORDER BY created_at DESC""",
                (workspace_id,),
            )
            items.extend(self._generated_asset_record(row) for row in generated.fetchall())
            return items

    def list_poster_drafts(
        self,
        workspace_id: str,
        actor_id: str | None,
    ) -> list[dict[str, Any]]:
        """List workspace-scoped poster drafts."""
        with self._tx() as conn:
            self._assert_poster_access(conn, workspace_id, actor_id)
            can_read_products = self._offering_read_scope_tx(conn, workspace_id, actor_id)[2]
            rows = conn.execute(
                """
                SELECT * FROM poster_drafts
                WHERE workspace_id = ?
                ORDER BY updated_at DESC, created_at DESC
                """,
                (workspace_id,),
            ).fetchall()
            return [
                self._row_to_poster_draft(row) for row in rows
                if can_read_products or (row["offering_id"] is None and not row["copy_provenance_json"] and not row["asset_id"].startswith("img_"))
            ]

    def get_poster_draft(
        self,
        workspace_id: str,
        draft_id: str,
        actor_id: str | None,
    ) -> dict[str, Any]:
        """Fetch one workspace-scoped poster draft."""
        with self._tx() as conn:
            self._assert_poster_access(conn, workspace_id, actor_id)
            row = conn.execute(
                "SELECT * FROM poster_drafts WHERE workspace_id = ? AND draft_id = ?",
                (workspace_id, draft_id),
            ).fetchone()
            if not row:
                raise DomainError(
                    404,
                    "poster_draft_not_found",
                    "Draft poster tidak ditemukan pada workspace ini.",
                )
            self._assert_creative_product_scope_tx(
                conn, workspace_id, actor_id, row["offering_id"], row["asset_id"],
                contains_offering_facts=bool(row["copy_provenance_json"]),
            )
            return self._row_to_poster_draft(row)

    def _insert_poster_draft(
        self,
        conn: Any,
        *,
        workspace_id: str,
        actor_id: str,
        cleaned: dict[str, Any],
        asset_record: dict[str, Any],
    ) -> dict[str, Any]:
        draft_id = f"drf_{uuid.uuid4().hex[:12]}"
        now_utc = _utc_now()
        asset_prov = {
            **dict(asset_record.get("asset_provenance") or {}),
            "attribution_text": asset_record["attribution_text"],
            "license_status": asset_record["license_status"],
            "mime_type": asset_record["mime_type"],
        }
        base_draft = {
            "draft_id": draft_id,
            "workspace_id": workspace_id,
            "offering_id": cleaned["offering_id"],
            "title": cleaned["title"],
            "headline": cleaned["headline"],
            "caption": cleaned["caption"],
            "cta_text": cleaned["cta_text"],
            "price_label": cleaned["price_label"],
            "copy_source": cleaned["copy_source"],
            "asset_id": asset_record["asset_id"],
            "asset_source": asset_record["asset_source"],
            "asset_license": asset_record["asset_license"],
            "version": 1,
        }
        revision_hash = compute_draft_revision_hash(base_draft)
        copy_prov_json = (
            json.dumps(cleaned["copy_provenance"], sort_keys=True)
            if cleaned.get("copy_provenance") is not None
            else None
        )
        asset_prov_json = json.dumps(asset_prov, sort_keys=True)

        conn.execute(
            """
            INSERT INTO poster_drafts (
                draft_id, workspace_id, offering_id, title, headline, caption,
                cta_text, price_label, copy_source, copy_provenance_json,
                asset_id, asset_source, asset_license, asset_provenance_json,
                version, revision_hash, status,
                last_previewed_version, last_previewed_hash, last_previewed_at,
                created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 'draft', NULL, NULL, NULL, ?, ?, ?)
            """,
            (
                draft_id,
                workspace_id,
                cleaned["offering_id"],
                cleaned["title"],
                cleaned["headline"],
                cleaned["caption"],
                cleaned["cta_text"],
                cleaned["price_label"],
                cleaned["copy_source"],
                copy_prov_json,
                asset_record["asset_id"],
                asset_record["asset_source"],
                asset_record["asset_license"],
                asset_prov_json,
                revision_hash,
                actor_id,
                now_utc,
                now_utc,
            ),
        )
        row = conn.execute(
            "SELECT * FROM poster_drafts WHERE workspace_id = ? AND draft_id = ?",
            (workspace_id, draft_id),
        ).fetchone()
        result = self._row_to_poster_draft(row)
        _record_audit(
            conn,
            workspace_id,
            actor_id,
            "poster_draft.created",
            "poster_draft",
            draft_id,
            {
                "draft_id": draft_id,
                "version": 1,
                "revision_hash": revision_hash,
                "asset_id": asset_record["asset_id"],
                "asset_license": asset_record["asset_license"],
                "status": "draft",
            },
        )
        return result

    def _assert_verified_asset_metadata(self, asset_record: dict[str, Any]) -> None:
        if (
            str(asset_record.get("license_status") or "").lower() != "verified"
            or not str(asset_record.get("asset_license") or "").strip()
            or not str(asset_record.get("asset_source") or "").strip()
            or not str(asset_record.get("attribution_text") or "").strip()
        ):
            raise DomainError(
                422,
                "unlicensed_asset",
                "Aset poster belum memiliki lisensi terverifikasi dan tidak dapat dipakai.",
                {"asset_id": "Aset harus memiliki lisensi terverifikasi."},
            )

    def create_poster_draft(
        self,
        workspace_id: str,
        actor_id: str | None,
        payload: dict[str, Any],
        idempotency_key: str | None = None,
        actor: str | None = None,
    ) -> tuple[int, dict[str, Any]]:
        """Create a persisted draft poster bound to a verified licensed asset (status='draft')."""
        with self._tx(immediate=True) as conn:
            conn.acquire_write_lock(f"creative:{workspace_id}")
            self._assert_poster_write_access(conn, workspace_id, actor_id)
            assert actor_id is not None
            body = payload if isinstance(payload, dict) else {}
            cleaned = validate_poster_draft_input(body, partial=False)
            self._assert_creative_product_scope_tx(conn, workspace_id, actor_id, cleaned["offering_id"], cleaned["asset_id"])
            req_hash = _hash_payload(body)

            replay = self._check_idempotency(
                conn, workspace_id, "create_poster_draft", idempotency_key, req_hash
            )
            if replay:
                return replay

            if cleaned["offering_id"] is not None:
                off = conn.execute(
                    "SELECT offering_id FROM offerings WHERE workspace_id = ? AND offering_id = ?",
                    (workspace_id, cleaned["offering_id"]),
                ).fetchone()
                if not off:
                    raise DomainError(
                        404,
                        "offering_not_found",
                        "Offering tidak ditemukan pada workspace ini.",
                        {"offering_id": "Offering tidak ditemukan pada workspace ini."},
                    )

            asset_record = self._resolve_asset_record(conn, workspace_id, cleaned["asset_id"])
            self._assert_verified_asset_metadata(asset_record)

            result = self._insert_poster_draft(
                conn,
                workspace_id=workspace_id,
                actor_id=actor or actor_id,
                cleaned=cleaned,
                asset_record=asset_record,
            )
            self._save_idempotency(
                conn,
                workspace_id,
                "create_poster_draft",
                idempotency_key,
                req_hash,
                201,
                result,
                result["created_at"],
            )
            return 201, result

    def create_caption_draft(
        self,
        workspace_id: str,
        actor_id: str,
        payload: dict[str, Any],
        idempotency_key: str | None,
        *,
        private_access: bool = False,
    ) -> tuple[int, dict[str, Any]]:
        offering_id = payload.get("offering_id")
        asset_id = payload.get("asset_id")
        tone = payload.get("tone")
        mode = payload.get("mode", "ai")
        if mode == "ai":
            from app.ai_review import is_public_mode

            if is_public_mode() and not private_access:
                raise DomainError(403, "ai_public_disabled", "Fitur AI dinonaktifkan pada mode publik.")
            self.require_workspace_capability(workspace_id, actor_id, "creative.generate")
        with self._tx() as conn:
            self._assert_poster_write_access(conn, workspace_id, actor_id)
            self._assert_workspace_capability_tx(conn, workspace_id, actor_id, "products.read")
            if mode == "ai":
                self._assert_workspace_capability_tx(conn, workspace_id, actor_id, "creative.generate")
            if (not isinstance(offering_id, str) or not offering_id
                    or not isinstance(asset_id, str) or not asset_id
                    or mode not in ("ai", "manual") or tone not in TONES):
                raise DomainError(422, "invalid_copy_input", "Pilih produk atau jasa, aset berizin, dan gaya bahasa.")
            request_hash = _hash_payload(payload)
            replay = self._check_idempotency(
                conn, workspace_id, "create_caption_draft", idempotency_key, request_hash,
            )
            if replay:
                return replay
            facts = self._caption_facts(conn, workspace_id, offering_id)
            self._assert_verified_asset_metadata(self._resolve_asset_record(conn, workspace_id, asset_id))

        headline, caption = facts["name"], ""
        provenance = {"offering_facts": facts}
        if mode == "ai":
            headline, caption, generation = generate_copy(facts, tone, private_access=True) if private_access else generate_copy(facts, tone)
            provenance.update(generation, generated_at=_utc_now())
        price = f'Rp {facts["unit_price_idr"]:,}'.replace(",", ".")
        cleaned = validate_poster_draft_input({
            "offering_id": offering_id,
            "asset_id": asset_id,
            "title": facts["name"][:120],
            "headline": headline[:140],
            "caption": caption,
            "price_label": price,
            "copy_source": "ai_copy" if mode == "ai" else "manual",
            "copy_provenance": provenance,
        })
        with self._tx(immediate=True) as conn:
            conn.acquire_write_lock(f"creative:{workspace_id}")
            self._assert_poster_write_access(conn, workspace_id, actor_id)
            self._assert_workspace_capability_tx(conn, workspace_id, actor_id, "products.read")
            if mode == "ai":
                self._assert_workspace_capability_tx(conn, workspace_id, actor_id, "creative.generate")
            replay = self._check_idempotency(
                conn, workspace_id, "create_caption_draft", idempotency_key, request_hash,
            )
            if replay:
                return replay
            if facts != self._caption_facts(conn, workspace_id, offering_id):
                raise DomainError(409, "offering_changed", "Fakta produk atau jasa berubah. Buat ulang draft.")
            asset = self._resolve_asset_record(conn, workspace_id, asset_id)
            self._assert_verified_asset_metadata(asset)
            result = self._insert_poster_draft(
                conn, workspace_id=workspace_id, actor_id=actor_id, cleaned=cleaned, asset_record=asset,
            )
            self._save_idempotency(
                conn, workspace_id, "create_caption_draft", idempotency_key, request_hash,
                201, result, result["created_at"],
            )
            return 201, result

    def _caption_facts(self, conn: Any, workspace_id: str, offering_id: str) -> dict[str, Any]:
        row = conn.execute(
            """SELECT name, offering_type, description, unit_price_idr, unit FROM offerings
               WHERE workspace_id = ? AND offering_id = ?""",
            (workspace_id, offering_id),
        ).fetchone()
        if not row:
            raise DomainError(404, "offering_not_found", "Produk atau jasa tidak ditemukan pada workspace ini.")
        return dict(row)

    def create_sample_poster_draft(
        self,
        workspace_id: str,
        actor_id: str | None,
        idempotency_key: str | None = None,
    ) -> tuple[int, dict[str, Any]]:
        """One-click creation of a sample poster draft using workspace offering + licensed CC0 asset."""
        with self._tx(immediate=True) as conn:
            conn.acquire_write_lock(f"creative:{workspace_id}")
            self._assert_poster_write_access(conn, workspace_id, actor_id)
            assert actor_id is not None
            self._assert_workspace_capability_tx(conn, workspace_id, actor_id, "products.read")
            req_hash = _hash_payload({"sample": True})
            replay = self._check_idempotency(
                conn, workspace_id, "create_sample_poster_draft", idempotency_key, req_hash
            )
            if replay:
                return replay

            off = conn.execute(
                "SELECT * FROM offerings WHERE workspace_id = ? ORDER BY created_at ASC LIMIT 1",
                (workspace_id,),
            ).fetchone()

            if off:
                name_lower = str(off["name"]).lower()
                if "beras" in name_lower:
                    asset_id = "asset_beras_harvest_v1"
                elif off["offering_type"] == "service" or "katering" in name_lower:
                    asset_id = "asset_catering_tray_v1"
                else:
                    asset_id = "asset_bakso_bowl_v1"
                price_fmt = f"Rp {int(off['unit_price_idr']):,}".replace(",", ".")
                cleaned = {
                    "offering_id": off["offering_id"],
                    "title": f"Promo {off['name']}"[:120],
                    "headline": f"Sedia {off['name']} Siap Pesan"[:140],
                    "caption": (
                        f"{off['name']} siap dipesan dengan harga {price_fmt} per {off['unit']}. "
                        "Hubungi kami untuk pemesanan."
                    ),
                    "cta_text": "Pesan Sekarang",
                    "price_label": f"{price_fmt} / {off['unit']}"[:60],
                    "copy_source": "sample",
                    "copy_provenance": {
                        "source": "workspace_offering_sample",
                        "offering_id": off["offering_id"],
                    },
                    "asset_id": asset_id,
                }
            else:
                cleaned = {
                    "offering_id": None,
                    "title": "Promo Bakso Urat Spesial",
                    "headline": "Hangat, Gurih & Siap Saji",
                    "caption": (
                        "Nikmati Bakso Urat Spesial yang hangat dan gurih. Pesan langsung di outlet."
                    ),
                    "cta_text": "Pesan di Outlet",
                    "price_label": "Rp 15.000 / pcs",
                    "copy_source": "sample",
                    "copy_provenance": {"source": "synthetic_poster_sample"},
                    "asset_id": "asset_bakso_bowl_v1",
                }

            asset_record = self._resolve_asset_record(conn, workspace_id, cleaned["asset_id"])
            result = self._insert_poster_draft(
                conn,
                workspace_id=workspace_id,
                actor_id=actor_id,
                cleaned=cleaned,
                asset_record=asset_record,
            )
            self._save_idempotency(
                conn,
                workspace_id,
                "create_sample_poster_draft",
                idempotency_key,
                req_hash,
                201,
                result,
                result["created_at"],
            )
            return 201, result

    def archive_poster_draft(
        self, workspace_id: str, draft_id: str, principal: str, archived: bool, reason: Any,
    ) -> dict[str, Any]:
        if not isinstance(reason, str) or not 1 <= len(reason.strip()) <= 300:
            raise DomainError(422, "invalid_archive_reason", "Alasan wajib diisi (1–300 karakter).")
        with self._tx(immediate=True) as conn:
            conn.acquire_write_lock(f"creative:{workspace_id}")
            self._assert_poster_write_access(conn, workspace_id, principal)
            row = conn.execute(
                "SELECT * FROM poster_drafts WHERE workspace_id = ? AND draft_id = ?", (workspace_id, draft_id),
            ).fetchone()
            if not row:
                raise DomainError(404, "poster_draft_not_found", "Draft poster tidak ditemukan pada workspace ini.")
            self._assert_creative_product_scope_tx(
                conn, workspace_id, principal, row["offering_id"], row["asset_id"],
                contains_offering_facts=bool(row["copy_provenance_json"]),
            )
            if bool(row["archived_at"]) != archived:
                now = _utc_now()
                row = conn.execute(
                    "UPDATE poster_drafts SET archived_at = ?, updated_at = ? WHERE workspace_id = ? AND draft_id = ? RETURNING *",
                    (now if archived else None, now, workspace_id, draft_id),
                ).fetchone()
                _record_audit(conn, workspace_id, principal, "poster_draft.archived" if archived else "poster_draft.restored",
                              "poster_draft", draft_id, {"reason": reason.strip()})
            return self._row_to_poster_draft(row)

    def update_poster_draft(
        self,
        workspace_id: str,
        draft_id: str,
        actor_id: str | None,
        payload: dict[str, Any],
    ) -> dict[str, Any]:
        """Update a poster draft, bumping version and invalidating prior preview lock."""
        with self._tx(immediate=True) as conn:
            conn.acquire_write_lock(f"creative:{workspace_id}")
            self._assert_poster_write_access(conn, workspace_id, actor_id)
            assert actor_id is not None
            row = conn.execute(
                "SELECT * FROM poster_drafts WHERE workspace_id = ? AND draft_id = ?",
                (workspace_id, draft_id),
            ).fetchone()
            if not row:
                raise DomainError(
                    404,
                    "poster_draft_not_found",
                    "Draft poster tidak ditemukan pada workspace ini.",
                )
            self._assert_creative_product_scope_tx(
                conn, workspace_id, actor_id, row["offering_id"], row["asset_id"],
                contains_offering_facts=bool(row["copy_provenance_json"]),
            )

            if row["archived_at"]:
                raise DomainError(409, "draft_archived", "Pulihkan draft sebelum mengubahnya.")
            body = payload if isinstance(payload, dict) else {}
            cleaned = validate_poster_draft_input(body, partial=True)
            cur_version = int(row["version"])
            if "expected_version" in cleaned and cleaned["expected_version"] != cur_version:
                raise DomainError(
                    409,
                    "draft_version_conflict",
                    f"Versi draft telah berubah (tersimpan v{cur_version}, dikirim v{cleaned['expected_version']}). Muat ulang draft terlebih dahulu.",
                )

            offering_id = cleaned["offering_id"] if "offering_id" in cleaned else row["offering_id"]
            if offering_id is not None:
                off = conn.execute(
                    "SELECT offering_id FROM offerings WHERE workspace_id = ? AND offering_id = ?",
                    (workspace_id, offering_id),
                ).fetchone()
                if not off:
                    raise DomainError(
                        404,
                        "offering_not_found",
                        "Offering tidak ditemukan pada workspace ini.",
                        {"offering_id": "Offering tidak ditemukan pada workspace ini."},
                    )

            asset_id = cleaned["asset_id"] if "asset_id" in cleaned else row["asset_id"]
            self._assert_creative_product_scope_tx(conn, workspace_id, actor_id, offering_id, asset_id)
            asset_record = self._resolve_asset_record(conn, workspace_id, asset_id)
            self._assert_verified_asset_metadata(asset_record)

            new_version = cur_version + 1
            title = cleaned.get("title", row["title"])
            headline = cleaned.get("headline", row["headline"])
            caption = cleaned.get("caption", row["caption"])
            cta_text = cleaned.get("cta_text", row["cta_text"])
            price_label = cleaned.get("price_label", row["price_label"])
            copy_source = cleaned.get("copy_source", row["copy_source"])
            copy_prov_json = (
                json.dumps(cleaned["copy_provenance"], sort_keys=True)
                if "copy_provenance" in cleaned and cleaned["copy_provenance"] is not None
                else (None if "copy_provenance" in cleaned else row["copy_provenance_json"])
            )
            asset_prov = {
                **dict(asset_record.get("asset_provenance") or {}),
                "attribution_text": asset_record["attribution_text"],
                "license_status": asset_record["license_status"],
                "mime_type": asset_record["mime_type"],
            }
            new_hash = compute_draft_revision_hash(
                {
                    "draft_id": draft_id,
                    "workspace_id": workspace_id,
                    "offering_id": offering_id,
                    "title": title,
                    "headline": headline,
                    "caption": caption,
                    "cta_text": cta_text,
                    "price_label": price_label,
                    "copy_source": copy_source,
                    "asset_id": asset_record["asset_id"],
                    "asset_source": asset_record["asset_source"],
                    "asset_license": asset_record["asset_license"],
                    "version": new_version,
                }
            )
            now_utc = _utc_now()
            if "copy_provenance" not in cleaned and copy_prov_json and (
                headline != row["headline"] or caption != row["caption"]
            ):
                copy_provenance = json.loads(copy_prov_json)
                copy_provenance["last_copy_edit_at"] = now_utc
                copy_provenance["last_copy_edit_version"] = new_version
                copy_prov_json = json.dumps(copy_provenance, sort_keys=True)
            conn.execute(
                """
                UPDATE poster_drafts SET
                    offering_id = ?, title = ?, headline = ?, caption = ?,
                    cta_text = ?, price_label = ?, copy_source = ?, copy_provenance_json = ?,
                    asset_id = ?, asset_source = ?, asset_license = ?, asset_provenance_json = ?,
                    version = ?, revision_hash = ?, status = 'draft',
                    last_previewed_version = NULL, last_previewed_hash = NULL, last_previewed_at = NULL,
                    last_previewed_format = NULL, last_previewed_sha256 = NULL,
                    updated_at = ?
                WHERE workspace_id = ? AND draft_id = ?
                """,
                (
                    offering_id,
                    title,
                    headline,
                    caption,
                    cta_text,
                    price_label,
                    copy_source,
                    copy_prov_json,
                    asset_record["asset_id"],
                    asset_record["asset_source"],
                    asset_record["asset_license"],
                    json.dumps(asset_prov, sort_keys=True),
                    new_version,
                    new_hash,
                    now_utc,
                    workspace_id,
                    draft_id,
                ),
            )
            updated_row = conn.execute(
                "SELECT * FROM poster_drafts WHERE workspace_id = ? AND draft_id = ?",
                (workspace_id, draft_id),
            ).fetchone()
            _record_audit(
                conn,
                workspace_id,
                actor_id,
                "poster_draft.updated",
                "poster_draft",
                draft_id,
                {
                    "draft_id": draft_id,
                    "version": new_version,
                    "revision_hash": new_hash,
                    "asset_id": asset_record["asset_id"],
                    "status": "draft",
                },
            )
            return self._row_to_poster_draft(updated_row)

    def preview_poster_draft(
        self,
        workspace_id: str,
        draft_id: str,
        actor_id: str | None,
        payload: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        """Verify licensed asset, render preview for current version, and lock preview revision."""
        with self._tx(immediate=True) as conn:
            conn.acquire_write_lock(f"creative:{workspace_id}")
            self._assert_poster_write_access(conn, workspace_id, actor_id)
            assert actor_id is not None
            row = conn.execute(
                "SELECT * FROM poster_drafts WHERE workspace_id = ? AND draft_id = ?",
                (workspace_id, draft_id),
            ).fetchone()
            if not row:
                raise DomainError(
                    404,
                    "poster_draft_not_found",
                    "Draft poster tidak ditemukan pada workspace ini.",
                )
            self._assert_creative_product_scope_tx(
                conn, workspace_id, actor_id, row["offering_id"], row["asset_id"],
                contains_offering_facts=bool(row["copy_provenance_json"]),
            )

            fmt, sim_fail = validate_preview_request(payload)
            ws_row = conn.execute(
                "SELECT name FROM workspaces WHERE workspace_id = ?",
                (workspace_id,),
            ).fetchone()
            ws_name = ws_row["name"] if ws_row else "MarketStudio"

            asset_record = self._resolve_asset_record(conn, workspace_id, row["asset_id"])
            loaded_asset = load_and_verify_asset(
                asset_record,
                self.creative_assets_dir,
                simulate_failure=sim_fail,
            )

            draft_dict = self._row_to_poster_draft(row)
            content, mime, _, digest = render_poster_artifact(draft_dict, loaded_asset, ws_name, fmt)

            now_utc = _utc_now()
            conn.execute(
                """
                UPDATE poster_drafts
                SET last_previewed_version = ?, last_previewed_hash = ?, last_previewed_at = ?,
                    last_previewed_format = ?, last_previewed_sha256 = ?
                WHERE workspace_id = ? AND draft_id = ?
                """,
                (draft_dict["version"], draft_dict["revision_hash"], now_utc, fmt, digest, workspace_id, draft_id),
            )
            updated_row = conn.execute(
                "SELECT * FROM poster_drafts WHERE workspace_id = ? AND draft_id = ?",
                (workspace_id, draft_id),
            ).fetchone()
            synced_draft = self._row_to_poster_draft(updated_row)

            _record_audit(
                conn,
                workspace_id,
                actor_id,
                "poster_draft.previewed",
                "poster_draft",
                draft_id,
                {
                    "draft_id": draft_id,
                    "version": synced_draft["version"],
                    "revision_hash": synced_draft["revision_hash"],
                    "preview_format": fmt,
                    "sha256": digest,
                    "asset_id": loaded_asset.asset_id,
                    "asset_license": loaded_asset.asset_license,
                    "status": "draft",
                },
            )

            data_url = f"data:{mime};base64,{base64.b64encode(content).decode('ascii')}"

            return {
                "workspace_id": workspace_id,
                "draft": synced_draft,
                "asset": {
                    "asset_id": loaded_asset.asset_id,
                    "title": loaded_asset.title,
                    "mime_type": loaded_asset.mime_type,
                    "asset_source": loaded_asset.asset_source,
                    "asset_license": loaded_asset.asset_license,
                    "license_status": loaded_asset.license_status,
                    "attribution_text": loaded_asset.attribution_text,
                    "asset_provenance": loaded_asset.asset_provenance,
                    "sha256": loaded_asset.sha256,
                    "width": loaded_asset.width,
                    "height": loaded_asset.height,
                },
                "preview_format": fmt,
                "preview_data_url": data_url,
                "preview_sha256": digest,
                "supported_formats": list(SUPPORTED_EXPORT_FORMATS),
                "publish_mutated": False,
                "ledger_unchanged": True,
            }

    def export_poster_draft(
        self,
        workspace_id: str,
        draft_id: str,
        actor_id: str | None,
        payload: dict[str, Any],
    ) -> dict[str, Any]:
        """Export poster bytes strictly matching the exact previewed draft_version without publishing."""
        with self._tx(immediate=True) as conn:
            self._assert_poster_write_access(conn, workspace_id, actor_id)
            assert actor_id is not None
            row = conn.execute(
                "SELECT * FROM poster_drafts WHERE workspace_id = ? AND draft_id = ?",
                (workspace_id, draft_id),
            ).fetchone()
            if not row:
                raise DomainError(
                    404,
                    "poster_draft_not_found",
                    "Draft poster tidak ditemukan pada workspace ini.",
                )
            self._assert_creative_product_scope_tx(
                conn, workspace_id, actor_id, row["offering_id"], row["asset_id"],
                contains_offering_facts=bool(row["copy_provenance_json"]),
            )

            fmt, expected_version, expected_hash, preview_sha256, sim_fail = validate_export_request(payload)
            cur_version = int(row["version"])
            if cur_version != expected_version or (
                expected_hash is not None and row["revision_hash"] != expected_hash
            ):
                raise DomainError(
                    409,
                    "draft_version_conflict",
                    (
                        f"Versi draft tidak cocok dengan pratinjau (diminta v{expected_version}, "
                        f"tersimpan v{cur_version}). Muat pratinjau ulang sebelum mengekspor."
                    ),
                )

            if (
                row["last_previewed_version"] != cur_version
                or row["last_previewed_hash"] != row["revision_hash"]
                or row["last_previewed_format"] != fmt
            ):
                raise DomainError(
                    409,
                    "preview_required",
                    "Tampilkan pratinjau untuk versi draft dan format ekspor yang dipilih.",
                )

            if row["archived_at"] or row["status"] != "draft":
                raise DomainError(
                    409,
                    "invalid_draft_status",
                    "Ekspor hanya diperbolehkan untuk draft berstatus 'draft'.",
                )

            ws_row = conn.execute(
                "SELECT name FROM workspaces WHERE workspace_id = ?",
                (workspace_id,),
            ).fetchone()
            ws_name = ws_row["name"] if ws_row else "MarketStudio"

            asset_record = self._resolve_asset_record(conn, workspace_id, row["asset_id"])
            loaded_asset = load_and_verify_asset(
                asset_record,
                self.creative_assets_dir,
                simulate_failure=sim_fail,
            )

            draft_dict = self._row_to_poster_draft(row)
            content_bytes, content_type, filename, sha256_hex = render_poster_artifact(
                draft_dict, loaded_asset, ws_name, fmt
            )
            if sha256_hex != row["last_previewed_sha256"] or sha256_hex != preview_sha256:
                raise DomainError(
                    409,
                    "preview_content_changed",
                    "Isi poster berubah sejak pratinjau. Tampilkan pratinjau kembali sebelum mengekspor.",
                )

            _record_audit(
                conn,
                workspace_id,
                actor_id,
                "poster_draft.exported",
                "poster_draft",
                draft_id,
                {
                    "draft_id": draft_id,
                    "version": draft_dict["version"],
                    "revision_hash": draft_dict["revision_hash"],
                    "format": fmt,
                    "filename": filename,
                    "sha256": sha256_hex,
                    "byte_size": len(content_bytes),
                    "asset_id": loaded_asset.asset_id,
                    "asset_source": loaded_asset.asset_source,
                    "asset_license": loaded_asset.asset_license,
                    "status": "draft",
                    "publish_mutated": False,
                },
            )

            return {
                "workspace_id": workspace_id,
                "draft": draft_dict,
                "asset": {
                    "asset_id": loaded_asset.asset_id,
                    "title": loaded_asset.title,
                    "mime_type": loaded_asset.mime_type,
                    "asset_source": loaded_asset.asset_source,
                    "asset_license": loaded_asset.asset_license,
                    "license_status": loaded_asset.license_status,
                    "attribution_text": loaded_asset.attribution_text,
                    "sha256": loaded_asset.sha256,
                },
                "format": fmt,
                "content_bytes": content_bytes,
                "content_type": content_type,
                "filename": filename,
                "sha256": sha256_hex,
                "publish_mutated": False,
                "ledger_unchanged": True,
            }

    def _assert_catalog_owner(self, conn: Any, workspace_id: str, actor_id: str) -> None:
        self._assert_poster_access(conn, workspace_id, actor_id)
        self._assert_workspace_capability_tx(conn, workspace_id, actor_id, "products.read")
        membership = conn.execute(
            """SELECT 1 FROM workspace_memberships WHERE workspace_id = ?
               AND actor_id = ? AND role = 'owner' AND revoked_at IS NULL""",
            (workspace_id, actor_id),
        ).fetchone()
        if not membership:
            raise DomainError(404, "workspace_not_found", "Workspace tidak ditemukan atau akses ditolak.")

    def _catalog_state(self, conn: Any, workspace_id: str) -> dict[str, Any]:
        rows = conn.execute(
            """SELECT version_id, state, public_token, selection_json, snapshot_json
               FROM catalog_versions WHERE workspace_id = ? AND state IN ('draft', 'active')""",
            (workspace_id,),
        ).fetchall()
        result = {"draft": None, "public_path": None}
        for row in rows:
            if row["state"] == "active":
                result["public_path"] = f'/katalog/{row["public_token"]}'
            else:
                result["draft"] = {
                    "version_id": row["version_id"],
                    "selection": json.loads(row["selection_json"]),
                    "html": render_catalog(json.loads(row["snapshot_json"])),
                }
        return result

    def get_catalog(self, workspace_id: str, actor_id: str) -> dict[str, Any]:
        with self._tx() as conn:
            self._assert_catalog_owner(conn, workspace_id, actor_id)
            return self._catalog_state(conn, workspace_id)

    def preview_catalog(self, workspace_id: str, actor_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        with self._tx(immediate=True) as conn:
            conn.acquire_write_lock(f"creative:{workspace_id}")
            self._assert_catalog_owner(conn, workspace_id, actor_id)
            self._assert_workspace_capability_tx(conn, workspace_id, actor_id, "creative.write")
            ids = payload.get("offering_ids")
            asset_id = payload.get("asset_id")
            copy_ref = payload.get("copy_draft")
            if (not isinstance(ids, list) or not 1 <= len(ids) <= 100
                    or any(not isinstance(value, str) or not 1 <= len(value) <= 128 for value in ids)
                    or len(set(ids)) != len(ids)):
                raise DomainError(422, "invalid_selection", "Pilih 1–100 produk atau jasa yang berbeda.")
            if asset_id is not None and (not isinstance(asset_id, str) or not 1 <= len(asset_id) <= 128):
                raise DomainError(422, "invalid_selection", "Pilihan gambar tidak valid.")

            offerings = []
            for offering_id in ids:
                row = conn.execute(
                    """SELECT name, offering_type, unit, unit_price_idr FROM offerings
                       WHERE workspace_id = ? AND offering_id = ?""",
                    (workspace_id, offering_id),
                ).fetchone()
                if not row:
                    raise DomainError(404, "offering_not_found", "Produk atau jasa tidak ditemukan.")
                offerings.append(dict(row))

            if copy_ref is not None:
                if (not isinstance(copy_ref, dict)
                        or not isinstance(copy_ref.get("draft_id"), str)
                        or type(copy_ref.get("version")) is not int):
                    raise DomainError(422, "invalid_copy_draft", "Pilihan draft caption tidak valid.")
                copy_row = conn.execute(
                    """SELECT offering_id, version, caption FROM poster_drafts
                       WHERE workspace_id = ? AND draft_id = ?""",
                    (workspace_id, copy_ref["draft_id"]),
                ).fetchone()
                if not copy_row:
                    raise DomainError(404, "poster_draft_not_found", "Draft caption tidak ditemukan.")
                if copy_row["version"] != copy_ref["version"]:
                    raise DomainError(409, "draft_version_conflict", "Draft caption sudah berubah. Pilih kembali versi terbaru.")
                if copy_row["offering_id"] not in ids or not copy_row["caption"]:
                    raise DomainError(422, "invalid_copy_draft", "Pilih produk atau jasa yang sesuai dengan draft caption.")
                offerings[ids.index(copy_row["offering_id"])]["caption"] = copy_row["caption"]

            asset = None
            if asset_id:
                record = self._resolve_asset_record(conn, workspace_id, asset_id)
                if record["asset_source"] == "ai_generated":
                    raise DomainError(422, "asset_internal_only", "Gambar AI hanya berizin untuk penggunaan internal.")
                image = load_and_verify_asset(record, self.creative_assets_dir)
                # Re-encode pixels so source file metadata cannot become public.
                png = encode_png_rgb(image.width, image.height, image.rgb_bytes)
                asset = {
                    "image": base64.b64encode(png).decode("ascii"),
                    "title": image.title,
                    "license": image.asset_license,
                    "attribution": image.attribution_text,
                }

            workspace = conn.execute("SELECT name FROM workspaces WHERE workspace_id = ?", (workspace_id,)).fetchone()
            selection = {"offering_ids": ids, "asset_id": asset_id}
            if copy_ref is not None:
                selection["copy_draft"] = {"draft_id": copy_ref["draft_id"], "version": copy_ref["version"]}
            snapshot = {"name": workspace["name"], "offerings": offerings, "asset": asset}
            conn.execute("DELETE FROM catalog_versions WHERE workspace_id = ? AND state = 'draft'", (workspace_id,))
            conn.execute(
                """INSERT INTO catalog_versions (version_id, workspace_id, state, selection_json, snapshot_json)
                   VALUES (?, ?, 'draft', ?, ?)""",
                (uuid.uuid4().hex, workspace_id, json.dumps(selection), json.dumps(snapshot)),
            )
            return self._catalog_state(conn, workspace_id)

    def publish_catalog(self, workspace_id: str, actor_id: str, version_id: Any) -> dict[str, Any]:
        with self._tx(immediate=True) as conn:
            conn.acquire_write_lock(f"creative:{workspace_id}")
            self._assert_catalog_owner(conn, workspace_id, actor_id)
            self._assert_workspace_capability_tx(conn, workspace_id, actor_id, "creative.write")
            if not isinstance(version_id, str):
                raise DomainError(422, "preview_required", "Tampilkan pratinjau katalog terlebih dahulu.")
            version = conn.execute(
                "SELECT state FROM catalog_versions WHERE workspace_id = ? AND version_id = ?",
                (workspace_id, version_id),
            ).fetchone()
            if not version or version["state"] == "revoked":
                raise DomainError(409, "stale_preview", "Pratinjau berubah. Tampilkan pratinjau baru.")
            if version["state"] == "draft":
                conn.execute("UPDATE catalog_versions SET state = 'revoked' WHERE workspace_id = ? AND state = 'active'",
                             (workspace_id,))
                conn.execute("UPDATE catalog_versions SET state = 'active', public_token = ? WHERE version_id = ?",
                             (secrets.token_urlsafe(24), version_id))
                _record_audit(conn, workspace_id, actor_id, "catalog.published", "catalog", version_id, {})
            return self._catalog_state(conn, workspace_id)

    def unpublish_catalog(self, workspace_id: str, actor_id: str, token: Any) -> dict[str, Any]:
        with self._tx(immediate=True) as conn:
            conn.acquire_write_lock(f"creative:{workspace_id}")
            self._assert_catalog_owner(conn, workspace_id, actor_id)
            self._assert_workspace_capability_tx(conn, workspace_id, actor_id, "creative.write")
            if not isinstance(token, str):
                raise DomainError(422, "invalid_catalog", "Versi publik tidak valid.")
            version = conn.execute(
                """SELECT version_id, state FROM catalog_versions
                   WHERE workspace_id = ? AND public_token = ?""",
                (workspace_id, token),
            ).fetchone()
            if not version:
                raise DomainError(404, "catalog_not_found", "Katalog tidak ditemukan.")
            if version["state"] == "active":
                conn.execute("UPDATE catalog_versions SET state = 'revoked' WHERE version_id = ?", (version["version_id"],))
                _record_audit(conn, workspace_id, actor_id, "catalog.unpublished", "catalog", version["version_id"], {})
            return self._catalog_state(conn, workspace_id)

    def get_public_catalog(self, token: str) -> str | None:
        with self._tx() as conn:
            row = conn.execute(
                "SELECT snapshot_json FROM catalog_versions WHERE public_token = ? AND state = 'active'", (token,)
            ).fetchone()
        return render_catalog(json.loads(row["snapshot_json"])) if row else None

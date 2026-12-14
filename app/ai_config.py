"""Persistent runtime configuration for AI Message and AI Generative providers."""

from __future__ import annotations

import ipaddress
import json
import math
import os
import re
import threading
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from typing import Any, Literal
from urllib.parse import urlsplit

from cryptography.fernet import Fernet, InvalidToken, MultiFernet

from app import egress
from app.domain import DomainError
from app.service import _record_audit

ServiceKind = Literal["message", "generative", "chat_fallback"]

ALLOWED_SERVICES: tuple[ServiceKind, ...] = ("message", "generative", "chat_fallback")
ALLOWED_PROVIDERS = ("openai_compatible", "gemini", "openrouter", "custom", "gemini_native", "anthropic")
_CTRL_RE = re.compile(r"[\x00-\x1f\x7f]")

_LOCK = threading.RLock()
_CACHE: dict[str, dict[str, Any]] = {}
_CAPABILITY_CACHE: dict[str, str] = {}
_LOADED_AT: float = 0.0
_CACHE_TTL_SECONDS = 5.0


def _cache_is_stale(now: float | None = None) -> bool:
    with _LOCK:
        loaded_at = _LOADED_AT
    return (now if now is not None else time.monotonic()) - loaded_at > _CACHE_TTL_SECONDS


def maybe_refresh_ai_config_cache(service_obj: Any) -> None:
    """Refresh the process cache from the database when another process changed it.

    The cache is keyed per service, never per tenant, so it cannot mix tenant data.
    A short TTL keeps multi-process deployments consistent after an admin update.
    """
    if _cache_is_stale():
        load_ai_configs_from_service(service_obj)


def mask_api_key(raw: str) -> str:
    """Return a masked representation of an API key without exposing secret characters."""
    cleaned = raw.strip()
    if not cleaned:
        return ""
    if len(cleaned) <= 8:
        return "••••"
    return f"{cleaned[:4]}••••{cleaned[-4:]}"


def validate_ai_endpoint_url(raw_url: str) -> tuple[str, bool]:
    """Validate an AI provider endpoint URL against SSRF and credential-leakage rules."""
    candidate = raw_url.strip()
    if not candidate or len(candidate) > 512 or _CTRL_RE.search(candidate):
        return "", False
    try:
        parsed = urlsplit(candidate)
    except ValueError:
        return "", False
    if parsed.username or parsed.password or parsed.query or parsed.fragment:
        return "", False
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        return "", False

    host = parsed.hostname.lower()
    environment = (os.environ.get("MARKETSTUDIO_ENV") or "").strip().lower()
    is_dev = environment == "development"
    allowed = {part.strip().lower().rstrip(".") for part in (os.environ.get("MARKETSTUDIO_AI_EGRESS_ALLOW") or "").split(",")}
    is_loopback = (host in ("127.0.0.1", "localhost", "::1") and (environment != "production" or host in allowed)
                   or (is_dev and host == "host.docker.internal"))

    if not is_loopback:
        if parsed.scheme != "https":
            return "", False
        try:
            ip = ipaddress.ip_address(host)
            if not ip.is_global or ip.is_multicast:
                return "", False
        except ValueError:
            # Domain name (not raw IP); allow over HTTPS
            pass

    return candidate.rstrip("/"), True


def _env_fallback(service: ServiceKind) -> dict[str, Any]:
    base_url = (
        os.environ.get("MARKETSTUDIO_9ROUTER_URL")
        or os.environ.get("NINE_ROUTER_BASE_URL")
        or os.environ.get("NINE_ROUTER_URL")
        or ""
    ).strip().rstrip("/")
    api_key = (
        os.environ.get("MARKETSTUDIO_9ROUTER_API_KEY")
        or os.environ.get("NINE_ROUTER_API_KEY")
        or ""
    ).strip()

    if service == "message":
        model = (os.environ.get("NINE_ROUTER_CHAT_MODEL") or "").strip()
        raw_timeout = (os.environ.get("NINE_ROUTER_CHAT_TIMEOUT_SECONDS") or "").strip()
        default_timeout = 30.0
    else:
        model = (os.environ.get("NINE_ROUTER_IMAGE_MODEL") or "").strip()
        raw_timeout = (os.environ.get("NINE_ROUTER_IMAGE_TIMEOUT_SECONDS") or "").strip()
        default_timeout = 60.0

    try:
        timeout = float(raw_timeout) if raw_timeout else default_timeout
    except ValueError:
        timeout = default_timeout

    configured = bool(base_url and model)
    return {
        "service": service,
        "provider": "openai_compatible",
        "base_url": base_url,
        "model": model,
        "api_key": api_key,
        "timeout_seconds": max(5.0, min(120.0, timeout)),
        "enabled": True,
        "source": "env" if configured else "unconfigured",
        "updated_at": None,
    }


_CREDENTIAL_PREFIX = "fernet:v1:"


def _credential_cipher() -> MultiFernet:
    keys = os.environ.get("MARKETSTUDIO_AI_CONFIG_KEYS", "").split(",")
    try:
        return MultiFernet([Fernet(key.strip().encode("ascii")) for key in keys])
    except (ValueError, UnicodeError):
        raise DomainError(503, "ai_config_key_unavailable", "Kunci enkripsi konfigurasi AI belum tersedia atau tidak valid.") from None


def _credential_context(service: str, provider: str, base_url: str) -> bytes:
    return json.dumps([service, provider, base_url], separators=(",", ":")).encode("utf-8") + b"\x00"


def _read_credential(stored: str, service: str, provider: str, base_url: str, *, upgrade: bool = False) -> str:
    if not stored:
        return ""
    if not stored.startswith(_CREDENTIAL_PREFIX):
        if upgrade:
            return stored
        raise DomainError(503, "ai_config_key_upgrade_required", "Simpan ulang konfigurasi untuk mengenkripsi kredensial lama.")
    try:
        plaintext = _credential_cipher().decrypt(stored.removeprefix(_CREDENTIAL_PREFIX).encode("ascii"))
        context = _credential_context(service, provider, base_url)
        if not plaintext.startswith(context):
            raise InvalidToken
        return plaintext[len(context):].decode("utf-8")
    except (InvalidToken, UnicodeError):
        raise DomainError(503, "ai_config_key_unavailable", "Kredensial tersimpan tidak dapat dibuka dengan kunci konfigurasi AI.") from None


def _row_to_entry(row: Any) -> dict[str, Any]:
    service = str(row["service"])
    provider = str(row["provider"] or "openai_compatible")
    base_url = str(row["base_url"] or "").strip()
    stored = str(row["api_key"] or "")
    credential_error = None
    try:
        api_key = _read_credential(stored, service, provider, base_url)
    except DomainError as failure:
        api_key = ""
        credential_error = failure.message
    return {
        "service": service,
        "provider": provider,
        "base_url": base_url,
        "model": str(row["model"] or "").strip(),
        "api_key": api_key,
        "has_stored_key": bool(stored),
        "credential_error": credential_error,
        "timeout_seconds": float(row["timeout_seconds"] or 30.0),
        "enabled": bool(row["enabled"]),
        "source": "database",
        "updated_at": row["updated_at"],
    }


def load_ai_configs_from_service(service_obj: Any) -> None:
    """Hydrate in-memory AI config cache from the database."""
    global _LOADED_AT
    with service_obj._tx() as conn:
        rows = conn.execute("SELECT * FROM ai_provider_configs").fetchall()
        capability_rows = conn.execute("SELECT capability, model FROM ai_capability_models").fetchall()
    with _LOCK:
        _CACHE.clear()
        for row in rows:
            entry = _row_to_entry(row)
            _CACHE[entry["service"]] = entry
        _CAPABILITY_CACHE.clear()
        for row in capability_rows:
            model = _valid_capability_model(str(row["capability"]), row["model"])
            if model:
                _CAPABILITY_CACHE[str(row["capability"])] = model
        _LOADED_AT = time.monotonic()


def _valid_capability_model(capability: str, raw: object) -> str:
    from app.ai_capabilities import CAPABILITIES, valid_model_id

    spec = CAPABILITIES.get(capability)
    return valid_model_id(raw) if spec is not None and spec.supported else ""


def get_capability_model(capability: str) -> str:
    """Return the admin override for a capability, or '' to use the service default."""
    with _LOCK:
        return _CAPABILITY_CACHE.get(capability, "")


def get_admin_capability_models() -> list[dict[str, Any]]:
    """No-secret view of the AI capability registry with any model override."""
    from app.ai_capabilities import CAPABILITIES

    with _LOCK:
        overrides = dict(_CAPABILITY_CACHE)
    return [
        {
            "capability": spec.name, "service": spec.service, "modality": spec.modality,
            "supported": spec.supported, "model": overrides.get(spec.name, ""),
        }
        for spec in CAPABILITIES.values()
    ]


def save_capability_model(
    service_obj: Any, principal: str, data: dict[str, Any], request_id: str,
) -> dict[str, Any]:
    """Persist or clear a per-capability model override with audit."""
    from app.ai_capabilities import CAPABILITIES

    capability = str(data.get("capability") or "").strip()
    spec = CAPABILITIES.get(capability)
    if spec is None or not spec.supported:
        raise DomainError(422, "invalid_capability", "Kemampuan AI tidak dikenal atau belum didukung.")
    raw_model = data.get("model")
    model = _valid_capability_model(capability, raw_model)
    if raw_model not in ("", None) and not model:
        raise DomainError(422, "invalid_model", "Model AI tidak valid.")
    reason = data.get("reason")
    if data.get("confirmed") is not True or not isinstance(reason, str) or not 1 <= len(reason.strip()) <= 300:
        raise DomainError(422, "invalid_setting", "Konfirmasi dan alasan diperlukan untuk mengubah model AI.")
    now = datetime.now(timezone.utc).isoformat()
    with service_obj._tx() as conn:
        if model:
            conn.execute(
                "INSERT INTO ai_capability_models (capability, model, updated_by, updated_at) VALUES (?, ?, ?, ?) "
                "ON CONFLICT (capability) DO UPDATE SET model = excluded.model, updated_by = excluded.updated_by, updated_at = excluded.updated_at",
                (capability, model, principal, now),
            )
        else:
            conn.execute("DELETE FROM ai_capability_models WHERE capability = ?", (capability,))
        _record_audit(conn, "", principal, "ai.capability_model_updated", "ai_capability", capability,
                      {"reason": reason.strip(), "model": model or None})
    load_ai_configs_from_service(service_obj)
    return next(item for item in get_admin_capability_models() if item["capability"] == capability)


def get_effective_ai_config(service: ServiceKind) -> dict[str, Any]:
    """Return effective config from DB cache if present, otherwise environment variables."""
    with _LOCK:
        cached = _CACHE.get(service)
        if cached is not None:
            entry = dict(cached)
            if entry.get("credential_error"):
                entry["requested_enabled"] = entry["enabled"]
                entry["enabled"] = False
            return entry
    if service == "chat_fallback":
        return {
            "service": service, "provider": "openai_compatible", "base_url": "", "model": "",
            "api_key": "", "timeout_seconds": 30.0, "enabled": False, "source": "unconfigured", "updated_at": None,
        }
    return _env_fallback(service)


def _sanitize_view(cfg: dict[str, Any]) -> dict[str, Any]:
    raw_key = str(cfg.get("api_key") or "")
    configured = bool(cfg.get("enabled") and cfg.get("base_url") and cfg.get("model"))
    return {
        "service": cfg["service"],
        "provider": cfg["provider"],
        "base_url": cfg["base_url"],
        "model": cfg["model"],
        "has_api_key": bool(raw_key or cfg.get("has_stored_key")),
        "credential_error": cfg.get("credential_error"),
        "api_key_masked": mask_api_key(raw_key),
        "timeout_seconds": cfg["timeout_seconds"],
        "enabled": bool(cfg.get("requested_enabled", cfg["enabled"])),
        "configured": configured,
        "source": cfg["source"],
        "updated_at": cfg.get("updated_at"),
    }


def get_admin_ai_configs(service_obj: Any) -> dict[str, Any]:
    """Return sanitized configuration for both message and generative AI services."""
    load_ai_configs_from_service(service_obj)
    return {
        "message": _sanitize_view(get_effective_ai_config("message")),
        "generative": _sanitize_view(get_effective_ai_config("generative")),
        "chat_fallback": _sanitize_view(get_effective_ai_config("chat_fallback")),
    }


def save_admin_ai_config(
    service_obj: Any,
    principal: str,
    data: dict[str, Any],
    request_id: str,
    *,
    mfa_verified: bool = False,
    env_managed: bool = False,
) -> dict[str, Any]:
    """Validate and persist AI provider config for 'message' or 'generative'."""
    reason = data.get("reason")
    if not mfa_verified or data.get("confirmed") is not True or not isinstance(reason, str) or not 1 <= len(reason.strip()) <= 300:
        raise DomainError(422, "invalid_setting", "Konfirmasi, alasan, dan verifikasi MFA diperlukan untuk mengubah konfigurasi AI.")
    if env_managed:
        raise DomainError(409, "env_managed", "Konfigurasi AI dikelola melalui environment variable server.")
    reason = reason.strip()
    service_name = str(data.get("service") or "").strip().lower()
    if service_name not in ALLOWED_SERVICES:
        raise DomainError(422, "validation_error", "Layanan AI tidak dikenal.", {"service": "Pilihan layanan tidak valid."})

    provider = str(data.get("provider") or "openai_compatible").strip().lower()
    if provider not in ALLOWED_PROVIDERS or (service_name == "generative" and provider == "anthropic"):
        raise DomainError(422, "validation_error", "Provider AI tidak didukung.", {"provider": "Provider tidak valid."})

    raw_url = str(data.get("base_url") or "").strip()
    clean_url, valid_url = validate_ai_endpoint_url(raw_url)
    if raw_url and not valid_url:
        raise DomainError(
            422,
            "validation_error",
            "Base URL harus berupa alamat loopback lokal atau HTTPS publik yang valid.",
            {"base_url": "URL endpoint tidak valid atau tidak aman."},
        )

    model = str(data.get("model") or "").strip()
    if len(model) > 160 or _CTRL_RE.search(model):
        raise DomainError(422, "validation_error", "Model ID tidak valid.", {"model": "Model maksimal 160 karakter."})

    try:
        timeout = float(data.get("timeout_seconds", 30.0))
    except (TypeError, ValueError):
        raise DomainError(422, "validation_error", "Timeout harus berupa angka.", {"timeout_seconds": "Timeout tidak valid."}) from None
    if not math.isfinite(timeout) or timeout < 5.0 or timeout > 120.0:
        raise DomainError(422, "validation_error", "Timeout harus antara 5 sampai 120 detik.", {"timeout_seconds": "Rentang 5–120 detik."})

    enabled = bool(data.get("enabled", True))
    clear_api_key = bool(data.get("clear_api_key", False))
    incoming_key = str(data.get("api_key") or "").strip()
    if _CTRL_RE.search(incoming_key) or len(incoming_key) > 512:
        raise DomainError(422, "validation_error", "Format API key tidak valid.", {"api_key": "API key mengandung karakter tidak valid."})

    now = datetime.now(timezone.utc).isoformat()
    with service_obj._tx(immediate=True) as conn:
        conn.acquire_write_lock(f"ai-config:{service_name}")
        existing = conn.execute("SELECT api_key, base_url, provider FROM ai_provider_configs WHERE service = ?", (service_name,)).fetchone()
        if clear_api_key:
            final_key = ""
        elif incoming_key:
            final_key = incoming_key
        elif existing is not None:
            unchanged = existing["base_url"] == clean_url and existing["provider"] == provider
            if existing["api_key"] and not unchanged:
                raise DomainError(422, "provider_key_confirmation_required",
                                  "Masukkan kredensial baru atau hapus kredensial lama saat mengganti endpoint atau provider.")
            final_key = _read_credential(str(existing["api_key"] or ""), service_name, provider, clean_url, upgrade=True)
        else:
            final_key = ""

        stored_key = ""
        if final_key:
            plaintext = _credential_context(service_name, provider, clean_url) + final_key.encode("utf-8")
            stored_key = _CREDENTIAL_PREFIX + _credential_cipher().encrypt(plaintext).decode("ascii")

        conn.execute(
            """
            INSERT INTO ai_provider_configs (
                service, provider, base_url, model, api_key, timeout_seconds, enabled, updated_by, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT (service) DO UPDATE SET
                provider = excluded.provider,
                base_url = excluded.base_url,
                model = excluded.model,
                api_key = excluded.api_key,
                timeout_seconds = excluded.timeout_seconds,
                enabled = excluded.enabled,
                updated_by = excluded.updated_by,
                updated_at = excluded.updated_at
            """,
            (service_name, provider, clean_url, model, stored_key, timeout, 1 if enabled else 0, principal, now),
        )
        _record_audit(
            conn,
            workspace_id="__admin__",
            actor=principal,
            action="admin.ai_config.updated",
            entity_type="ai_provider_config",
            entity_id=service_name,
            payload={"service": service_name, "provider": provider, "enabled": enabled, "has_api_key": bool(final_key), "reason": reason, "request_id": request_id},
        )

    entry = {
        "service": service_name,
        "provider": provider,
        "base_url": clean_url,
        "model": model,
        "api_key": final_key,
        "timeout_seconds": timeout,
        "enabled": enabled,
        "source": "database",
        "updated_at": now,
    }
    global _LOADED_AT
    with _LOCK:
        _CACHE[service_name] = entry
        _LOADED_AT = time.monotonic()
    return _sanitize_view(entry)


class _RejectProviderRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def test_ai_config_connection(service_obj: Any, service_name: str) -> dict[str, Any]:
    """Perform a bounded connectivity check against the configured AI endpoint."""
    if service_name not in ALLOWED_SERVICES:
        raise DomainError(422, "validation_error", "Layanan AI tidak dikenal.")
    load_ai_configs_from_service(service_obj)
    cfg = get_effective_ai_config(service_name)  # type: ignore[arg-type]
    if cfg.get("credential_error"):
        return {"reachable": False, "status_code": None, "latency_ms": 0, "message": cfg["credential_error"]}
    raw_url = str(cfg.get("base_url") or "").strip()
    clean_url, valid_url = validate_ai_endpoint_url(raw_url)
    if not clean_url or not valid_url:
        return {"reachable": False, "status_code": None, "latency_ms": 0, "message": "Base URL belum dikonfigurasi atau tidak valid."}

    base = clean_url.rstrip("/")
    for suffix in ("/v1/chat/completions", "/v1/images/generations", "/v1"):
        if base.endswith(suffix):
            base = base[: -len(suffix)]
            break
    target = f"{base}/v1/models"

    headers = {"Accept": "application/json"}
    api_key = str(cfg.get("api_key") or "").strip()
    if cfg["provider"] == "gemini_native":
        base = clean_url if clean_url.endswith("/v1beta") else clean_url + "/v1beta"
        target = f"{base}/models"
        headers["x-goog-api-key"] = api_key
    elif cfg["provider"] == "anthropic":
        if clean_url.endswith("/v1/messages"):
            clean_url = clean_url.removesuffix("/messages")
        target = clean_url + ("/models" if clean_url.endswith("/v1") else "/v1/models")
        headers.update({"x-api-key": api_key, "anthropic-version": "2023-06-01"})
    elif api_key:
        headers["Authorization"] = f"Bearer {api_key}"

    req = urllib.request.Request(target, headers=headers, method="GET")
    started = time.monotonic()
    try:
        opener = egress.build_opener(_RejectProviderRedirect())
        with opener.open(req, timeout=min(6.0, float(cfg.get("timeout_seconds") or 6.0))) as resp:
            latency = int((time.monotonic() - started) * 1000)
            model = str(cfg.get("model") or "").strip()
            model_ids = None
            try:
                catalog = json.loads(resp.read(1024 * 1024))
                models = catalog.get("models" if cfg["provider"] == "gemini_native" else "data") if isinstance(catalog, dict) else None
                if isinstance(models, list):
                    model_ids = {
                        str(entry.get("id") or entry.get("name") or "").removeprefix("models/")
                        for entry in models if isinstance(entry, dict)
                    }
            except (ValueError, RecursionError):
                pass

            def model_in_catalog(model_id: str) -> bool | None:
                return model_id.removeprefix("models/") in model_ids if model_id and model_ids is not None else None

            model_available = model_in_catalog(model)
            capability_status = {}
            for spec in get_admin_capability_models():
                if spec["service"] != service_name or not spec["supported"]:
                    continue
                active_model = spec["model"] or ("" if spec["capability"] == "vision" else model)
                capability_status[spec["capability"]] = {
                    "configured": bool(active_model),
                    "enabled": bool(cfg["enabled"]),
                    "model_available": model_in_catalog(active_model),
                }

            model_message = {
                True: "Model bawaan tercantum.",
                False: "Model bawaan tidak tercantum.",
                None: "Daftar model belum terverifikasi.",
            }[model_available]
            return {
                "reachable": True,
                "status_code": resp.status,
                "latency_ms": latency,
                "model_available": model_available,
                "capability_status": capability_status,
                "inference_verified": False,
                "message": f"Endpoint merespons (HTTP {resp.status}, {latency} ms). {model_message} Kemampuan model dan inferensi belum diuji.",
            }
    except urllib.error.HTTPError as exc:
        latency = int((time.monotonic() - started) * 1000)
        detail = "token/kredensial ditolak" if exc.code in (401, 403) else "endpoint merespons error"
        return {
            "reachable": False,
            "status_code": exc.code,
            "latency_ms": latency,
            "message": f"Endpoint merespons HTTP {exc.code} ({latency} ms); {detail}.",
        }
    except Exception:
        latency = int((time.monotonic() - started) * 1000)
        return {
            "reachable": False,
            "status_code": None,
            "latency_ms": latency,
            "message": "Endpoint tidak dapat dijangkau atau timeout.",
        }

"""Independent P0 9Router image generation slice (ephemeral inline images, no persistence)."""

from __future__ import annotations

import base64
import binascii
import hashlib
import json
import math
import os
import re
import struct
import threading
import time
import urllib.error
import urllib.request
import zlib
from urllib.parse import quote, urlsplit
from typing import Any

from app import egress
from app.ai_config import get_effective_ai_config, validate_ai_endpoint_url
from app.ai_review import NoRedirect, get_9router_api_key, is_public_mode, resolve_9router_endpoint_url
from app.domain import DomainError
from app.resilience import breaker_for

MAX_PROMPT_CHARS = 1000
MAX_MODEL_CHARS = 128
MAX_IMAGE_BYTES = 8 * 1024 * 1024
MAX_BASE64_CHARS = ((MAX_IMAGE_BYTES + 2) // 3) * 4
MAX_PROVIDER_RESPONSE_BYTES = 12 * 1024 * 1024
MAX_DIMENSION = 4096
DEFAULT_TIMEOUT_SECONDS = 30.0
MIN_TIMEOUT_SECONDS = 1.0
MAX_TIMEOUT_SECONDS = 60.0

ALLOWED_SIZES = frozenset({"512x512", "1024x1024", "1024x1536", "1536x1024", "1200x800"})
ALLOWED_PAYLOAD_KEYS = frozenset({"prompt", "model", "size", "n"})

_CTRL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
_DATA_URL_RE = re.compile(r"\Adata:(image/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\s]+)\Z")
_JPEG_SOF_MARKERS = frozenset({
    0xC0, 0xC1, 0xC2, 0xC3,
    0xC5, 0xC6, 0xC7,
    0xC9, 0xCA, 0xCB,
    0xCD, 0xCE, 0xCF,
})
_IMAGE_SLOTS = threading.BoundedSemaphore(4)


def list_image_models(*, private_access: bool = False) -> dict[str, Any]:
    """Return only the single approved local image model metadata."""
    if is_public_mode() and not private_access:
        return {"object": "list", "configured": False, "data": []}
    try:
        model = _require_configured_9router(private_access=private_access)[1]
    except DomainError:
        return {"object": "list", "configured": False, "data": []}
    return {
        "object": "list",
        "configured": True,
        "data": [
            {
                "id": model,
                "object": "model",
                "owned_by": get_effective_ai_config("generative")["provider"],
            }
        ],
    }


def _resolve_timeout_seconds() -> float:
    cfg = get_effective_ai_config("generative")
    if cfg.get("source") == "database":
        return max(MIN_TIMEOUT_SECONDS, min(MAX_TIMEOUT_SECONDS, float(cfg.get("timeout_seconds") or DEFAULT_TIMEOUT_SECONDS)))
    raw = (os.environ.get("NINE_ROUTER_IMAGE_TIMEOUT_SECONDS") or "").strip()
    if not raw:
        return DEFAULT_TIMEOUT_SECONDS
    try:
        parsed = float(raw)
    except ValueError:
        return DEFAULT_TIMEOUT_SECONDS
    if not math.isfinite(parsed):
        return DEFAULT_TIMEOUT_SECONDS
    return max(MIN_TIMEOUT_SECONDS, min(MAX_TIMEOUT_SECONDS, parsed))


def _resolve_configured_image_model() -> str:
    from app.ai_config import get_capability_model

    cfg = get_effective_ai_config("generative")
    if cfg.get("source") == "database" and not cfg.get("enabled"):
        return ""
    override = get_capability_model("poster")
    if override:
        return override
    if cfg.get("source") == "database":
        raw = str(cfg.get("model") or "").strip()
    else:
        raw = (os.environ.get("NINE_ROUTER_IMAGE_MODEL") or "").strip()
    if not raw or len(raw) > MAX_MODEL_CHARS or _CTRL_RE.search(raw) or "\n" in raw or "\r" in raw:
        return ""
    return raw


def _require_configured_9router(*, private_access: bool = False) -> tuple[str, str, str, float]:
    if is_public_mode() and not private_access:
        raise DomainError(403, "ai_public_disabled", "Fitur AI dinonaktifkan pada mode publik.")
    cfg = get_effective_ai_config("generative")
    if cfg.get("source") == "database" and not cfg.get("enabled"):
        raise DomainError(503, "image_provider_unconfigured", "Layanan AI Generatif dinonaktifkan oleh administrator.")
    model = _resolve_configured_image_model()
    if not model:
        raise DomainError(
            503,
            "image_provider_unconfigured",
            "Model gambar AI Generatif belum dikonfigurasi.",
        )
    if cfg.get("source") == "database":
        clean_base, is_valid = validate_ai_endpoint_url(str(cfg.get("base_url") or ""))
        if not clean_base:
            raise DomainError(503, "image_provider_unconfigured", "Endpoint AI Generatif belum dikonfigurasi.")
        if not is_valid:
            raise DomainError(503, "image_provider_unavailable", "Endpoint AI Generatif harus berupa alamat loopback lokal atau HTTPS publik.")
        base = clean_base.rstrip("/")
        for known in ("/v1/chat/completions", "/v1/images/generations", "/v1"):
            if base.endswith(known):
                base = base[: -len(known)]
                break
        target_url = f"{base}/v1/images/generations"
        if cfg["provider"] == "anthropic":
            raise DomainError(503, "image_provider_unconfigured", "Provider Anthropic tidak menyediakan generasi gambar.")
        if cfg["provider"] == "gemini_native":
            base = clean_base if clean_base.endswith("/v1beta") else clean_base + "/v1beta"
            native_model = model.removeprefix("models/")
            if not native_model or "/" in native_model:
                raise DomainError(503, "image_provider_unconfigured", "Model gambar Gemini native tidak valid.")
            target_url = f"{base}/models/{quote(native_model, safe='')}:generateContent"
        key = str(cfg.get("api_key") or "").strip()
    else:
        target_url, is_private = resolve_9router_endpoint_url("/v1/images/generations", default_base=None)
        if not target_url:
            raise DomainError(
                503,
                "image_provider_unconfigured",
                "Endpoint gambar belum dikonfigurasi. Atur provider melalui Admin.",
            )
        if not is_private:
            raise DomainError(
                503,
                "image_provider_unavailable",
                "Endpoint 9Router harus berupa alamat loopback lokal yang aman.",
            )
        key = get_9router_api_key()
    if private_access and not key:
        raise DomainError(503, "image_provider_unconfigured", "Kredensial AI Generatif belum dikonfigurasi.")
    return target_url, model, key, _resolve_timeout_seconds()


def validate_generation_payload(payload: Any, *, allowed_models: set[str] | None = None) -> dict[str, Any]:
    """Validate bounded user-directed generation request without echoing raw prompt."""
    if not isinstance(payload, dict):
        raise DomainError(422, "validation_error", "Payload permintaan gambar harus berupa object.")
    unknown_keys = sorted(set(payload) - ALLOWED_PAYLOAD_KEYS)
    if unknown_keys:
        raise DomainError(
            422,
            "validation_error",
            "Field permintaan gambar tidak dikenal.",
            {k: "Field tidak diizinkan." for k in unknown_keys},
        )

    errors: dict[str, str] = {}
    raw_prompt = payload.get("prompt")
    clean_prompt = ""
    if not isinstance(raw_prompt, str):
        errors["prompt"] = "Prompt harus berupa teks."
    else:
        if _CTRL_RE.search(raw_prompt):
            errors["prompt"] = "Prompt mengandung karakter kontrol yang tidak diizinkan."
        else:
            clean_prompt = raw_prompt.strip()
            if not clean_prompt:
                errors["prompt"] = "Prompt tidak boleh kosong."
            elif len(clean_prompt) > MAX_PROMPT_CHARS:
                errors["prompt"] = f"Prompt maksimal {MAX_PROMPT_CHARS} karakter."

    valid_models = allowed_models if allowed_models is not None else set()
    raw_model = payload.get("model")
    if raw_model is not None:
        if not isinstance(raw_model, str) or not raw_model.strip():
            errors["model"] = "Model harus berupa teks yang valid."
        elif raw_model.strip() not in valid_models:
            errors["model"] = "Gunakan model gambar yang dikonfigurasi Admin."

    raw_n = payload.get("n")
    if raw_n is not None:
        if type(raw_n) is not int or raw_n != 1:
            errors["n"] = "Hanya 1 gambar per permintaan yang diizinkan."

    clean_size: str | None = None
    raw_size = payload.get("size")
    if raw_size is not None:
        if not isinstance(raw_size, str) or raw_size.strip() not in ALLOWED_SIZES:
            errors["size"] = f"Ukuran gambar harus salah satu dari: {', '.join(sorted(ALLOWED_SIZES))}."
        else:
            clean_size = raw_size.strip()

    if errors:
        raise DomainError(422, "validation_error", "Permintaan pembuatan gambar tidak valid.", errors)

    result: dict[str, Any] = {"prompt": clean_prompt, "n": 1}
    if clean_size is not None:
        result["size"] = clean_size
    return result


def _validate_png(raw: bytes) -> tuple[int, int]:
    if len(raw) < 33 or raw[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError("Invalid PNG header")
    pos = 8
    width = 0
    height = 0
    saw_ihdr = False
    saw_iend = False
    while pos < len(raw):
        if pos + 12 > len(raw):
            raise ValueError("Truncated PNG chunk")
        length = struct.unpack_from(">I", raw, pos)[0]
        chunk_type = raw[pos + 4 : pos + 8]
        data_start = pos + 8
        data_end = data_start + length
        crc_end = data_end + 4
        if crc_end > len(raw):
            raise ValueError("Truncated PNG chunk body")
        expected_crc = struct.unpack_from(">I", raw, data_end)[0]
        actual_crc = zlib.crc32(raw[pos + 4 : data_end]) & 0xFFFFFFFF
        if actual_crc != expected_crc:
            raise ValueError("Corrupt PNG chunk CRC")
        if chunk_type == b"IHDR":
            if saw_ihdr or pos != 8 or length != 13:
                raise ValueError("Invalid IHDR chunk")
            width, height = struct.unpack_from(">II", raw, data_start)
            if not (1 <= width <= MAX_DIMENSION and 1 <= height <= MAX_DIMENSION):
                raise ValueError("PNG dimensions out of bounds")
            saw_ihdr = True
        elif chunk_type == b"IEND":
            if not saw_ihdr or length != 0 or crc_end != len(raw):
                raise ValueError("Invalid IEND chunk")
            saw_iend = True
            break
        pos = crc_end
    if not (saw_ihdr and saw_iend):
        raise ValueError("Incomplete PNG")
    return width, height


def _validate_jpeg(raw: bytes) -> tuple[int, int]:
    if len(raw) < 12 or raw[:3] != b"\xff\xd8\xff" or raw[-2:] != b"\xff\xd9":
        raise ValueError("Invalid JPEG header or trailer")
    pos = 2
    width = 0
    height = 0
    saw_sof = False
    while pos < len(raw):
        if raw[pos] != 0xFF:
            raise ValueError("Expected JPEG marker")
        while pos < len(raw) and raw[pos] == 0xFF:
            pos += 1
        if pos >= len(raw):
            break
        marker = raw[pos]
        pos += 1
        if marker in (0x00, 0x01, 0xD8) or 0xD0 <= marker <= 0xD7:
            continue
        if marker == 0xD9:
            break
        if marker == 0xDA:
            if not saw_sof:
                raise ValueError("JPEG SOS before SOF")
            return width, height
        if pos + 2 > len(raw):
            raise ValueError("Truncated JPEG segment")
        seg_len = struct.unpack_from(">H", raw, pos)[0]
        if seg_len < 2 or pos + seg_len > len(raw):
            raise ValueError("Invalid JPEG segment length")
        if marker in _JPEG_SOF_MARKERS:
            if seg_len < 7:
                raise ValueError("Truncated JPEG SOF")
            height, width = struct.unpack_from(">HH", raw, pos + 3)
            if not (1 <= width <= MAX_DIMENSION and 1 <= height <= MAX_DIMENSION):
                raise ValueError("JPEG dimensions out of bounds")
            saw_sof = True
        pos += seg_len
    if not saw_sof:
        raise ValueError("Missing JPEG SOF")
    return width, height


def _validate_webp(raw: bytes) -> tuple[int, int]:
    if len(raw) < 24 or raw[:4] != b"RIFF" or raw[8:12] != b"WEBP":
        raise ValueError("Invalid WebP header")
    riff_size = struct.unpack_from("<I", raw, 4)[0]
    if riff_size + 8 != len(raw):
        raise ValueError("WebP size mismatch")
    chunk_tag = raw[12:16]
    if chunk_tag == b"VP8 ":
        if len(raw) < 30 or raw[23:26] != b"\x9d\x01\x2a":
            raise ValueError("Invalid VP8 WebP")
        width = struct.unpack_from("<H", raw, 26)[0] & 0x3FFF
        height = struct.unpack_from("<H", raw, 28)[0] & 0x3FFF
    elif chunk_tag == b"VP8L":
        if len(raw) < 25 or raw[20] != 0x2F:
            raise ValueError("Invalid VP8L WebP")
        bits = struct.unpack_from("<I", raw, 21)[0]
        width = (bits & 0x3FFF) + 1
        height = ((bits >> 14) & 0x3FFF) + 1
    elif chunk_tag == b"VP8X":
        if len(raw) < 30:
            raise ValueError("Invalid VP8X WebP")
        width = int.from_bytes(raw[24:27], "little") + 1
        height = int.from_bytes(raw[27:30], "little") + 1
    else:
        raise ValueError("Unsupported WebP chunk")
    if not (1 <= width <= MAX_DIMENSION and 1 <= height <= MAX_DIMENSION):
        raise ValueError("WebP dimensions out of bounds")
    return width, height


def validate_inline_image_bytes(raw: bytes, *, expected_mime: str | None = None) -> tuple[str, int, int]:
    """Validate bounded inline image bytes (PNG, JPEG, or WebP) and extract dimensions."""
    if not isinstance(raw, bytes) or not (12 <= len(raw) <= MAX_IMAGE_BYTES):
        raise DomainError(502, "image_output_invalid", "Ukuran byte gambar di luar batas yang diizinkan.")
    try:
        if raw.startswith(b"\x89PNG\r\n\x1a\n"):
            mime_type = "image/png"
            width, height = _validate_png(raw)
        elif raw.startswith(b"\xff\xd8\xff"):
            mime_type = "image/jpeg"
            width, height = _validate_jpeg(raw)
        elif raw[:4] == b"RIFF" and raw[8:12] == b"WEBP":
            mime_type = "image/webp"
            width, height = _validate_webp(raw)
        else:
            raise DomainError(
                502,
                "image_output_unsupported",
                "Format byte gambar tidak didukung (hanya PNG, JPEG, atau WebP inline yang diterima).",
            )
    except DomainError:
        raise
    except (ValueError, struct.error, zlib.error):
        raise DomainError(502, "image_output_invalid", "Struktur gambar inline rusak atau tidak valid.") from None

    if expected_mime is not None and mime_type != expected_mime:
        raise DomainError(502, "image_output_invalid", "Tipe MIME data URL tidak cocok dengan byte gambar.")
    return mime_type, width, height


def _fetch_provider_image(url: str, deadline: float, slot_lease: list[bool] | None = None) -> bytes:
    """Fetch one HTTPS artifact without provider credentials, redirects, or private egress."""
    try:
        parsed = urlsplit(url)
        if (len(url) > 2048 or parsed.scheme != "https" or not parsed.hostname or parsed.username
                or parsed.password or parsed.fragment or parsed.port == 0 or _CTRL_RE.search(url)):
            raise ValueError
    except ValueError:
        raise DomainError(502, "image_output_invalid", "URL gambar tidak valid atau tidak aman.") from None
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        raise DomainError(504, "image_provider_timeout", "Provider gambar melewati batas waktu.")
    slots = _IMAGE_SLOTS
    if slot_lease is None and not slots.acquire(blocking=False):
        raise DomainError(429, "image_provider_rate_limited", "Permintaan pembuatan gambar sedang sibuk. Coba lagi sesaat.")
    completed = threading.Event()
    result: list[bytes | BaseException] = []

    def download() -> None:
        try:
            result.append(_download_provider_image(url, deadline))
        except BaseException as exc:
            result.append(exc)
        finally:
            slots.release()
            completed.set()

    try:
        threading.Thread(target=download, daemon=True, name="provider-image-download").start()
    except BaseException:
        if slot_lease is None:
            slots.release()
        raise
    if slot_lease is not None:
        slot_lease[0] = True
    if not completed.wait(max(0, deadline - time.monotonic())) or time.monotonic() >= deadline:
        raise DomainError(504, "image_provider_timeout", "Provider gambar melewati batas waktu.")
    if isinstance(result[0], BaseException):
        raise result[0]
    return result[0]


def _download_provider_image(url: str, deadline: float) -> bytes:
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        raise DomainError(504, "image_provider_timeout", "Provider gambar melewati batas waktu.")
    try:
        request = urllib.request.Request(url, headers={"Accept": "image/png, image/jpeg, image/webp"})
        with egress.build_opener(NoRedirect(), public_only=True, deadline=deadline).open(request, timeout=remaining) as response:
            data = bytearray()
            while len(data) <= MAX_IMAGE_BYTES:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise TimeoutError
                sock = getattr(getattr(getattr(response, "fp", None), "raw", None), "_sock", None)
                if sock is not None:
                    sock.settimeout(remaining)
                chunk = response.read1(min(65536, MAX_IMAGE_BYTES + 1 - len(data)))
                if not chunk:
                    return bytes(data)
                data.extend(chunk)
        raise DomainError(502, "image_output_invalid", "Gambar penyedia melebihi batas ukuran.")
    except urllib.error.HTTPError as exc:
        exc.close()
        raise DomainError(502, "image_output_invalid", "Gambar penyedia tidak dapat diambil dengan aman.") from None
    except urllib.error.URLError as exc:
        if isinstance(getattr(exc, "reason", None), TimeoutError):
            raise DomainError(504, "image_provider_timeout", "Provider gambar melewati batas waktu.") from None
        raise DomainError(502, "image_output_invalid", "Gambar penyedia tidak dapat diambil dengan aman.") from None
    except TimeoutError:
        raise DomainError(504, "image_provider_timeout", "Provider gambar melewati batas waktu.") from None
    except (OSError, ValueError):
        raise DomainError(502, "image_output_invalid", "Gambar penyedia tidak dapat diambil dengan aman.") from None
def parse_9router_image_response(raw_body: bytes, *, configured_model: str, deadline: float | None = None, slot_lease: list[bool] | None = None) -> dict[str, Any]:
    """Parse inline output or securely retrieve a provider-returned HTTPS image."""
    try:
        parsed = json.loads(raw_body.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        raise DomainError(502, "image_output_invalid", "Respons penyedia gambar bukan JSON UTF-8 valid.") from None

    if not isinstance(parsed, dict):
        raise DomainError(502, "image_output_invalid", "Respons penyedia gambar harus berupa object JSON.")
    items = parsed.get("data")
    if not isinstance(items, list) or len(items) != 1 or not isinstance(items[0], dict):
        raise DomainError(
            502,
            "image_output_invalid",
            "Format respons penyedia gambar tidak sesuai kontrak satu gambar inline.",
        )

    entry = items[0]
    expected_mime: str | None = None
    b64_text: str | None = None

    raw_b64 = entry.get("b64_json")
    raw_url = entry.get("url")

    if raw_b64 is not None:
        if not isinstance(raw_b64, str) or not raw_b64.strip():
            raise DomainError(502, "image_output_invalid", "Field b64_json gambar tidak valid.")
        b64_text = raw_b64
    elif raw_url is not None:
        if not isinstance(raw_url, str) or not raw_url.strip():
            raise DomainError(502, "image_output_invalid", "Field url gambar tidak valid.")
        match = _DATA_URL_RE.fullmatch(raw_url.strip())
        if not match:
            if raw_url.strip().lower().startswith("data:"):
                raise DomainError(502, "image_output_unsupported", "Format data URL gambar tidak didukung.")
            if deadline is None:
                raise DomainError(502, "image_output_unsupported", "Pengambilan URL gambar tidak tersedia.")
            b64_text = base64.b64encode(_fetch_provider_image(raw_url.strip(), deadline, slot_lease)).decode("ascii")
        else:
            expected_mime = match.group(1)
            b64_text = match.group(2)
    else:
        raise DomainError(
            502,
            "image_output_unsupported",
            "Respons penyedia gambar tidak memuat output inline yang didukung.",
        )

    compact_b64 = "".join(b64_text.split())
    if not compact_b64 or len(compact_b64) > MAX_BASE64_CHARS:
        raise DomainError(502, "image_output_invalid", "Payload base64 gambar melebihi batas aman.")
    try:
        raw_bytes = base64.b64decode(compact_b64, validate=True)
    except (binascii.Error, ValueError):
        raise DomainError(502, "image_output_invalid", "Encoding base64 gambar tidak valid.") from None

    mime_type, width, height = validate_inline_image_bytes(raw_bytes, expected_mime=expected_mime)
    clean_b64 = base64.b64encode(raw_bytes).decode("ascii")
    return {
        "model": configured_model,
        "provider": "9router",
        "mime_type": mime_type,
        "width": width,
        "height": height,
        "byte_length": len(raw_bytes),
        "sha256": hashlib.sha256(raw_bytes).hexdigest(),
        "data_url": f"data:{mime_type};base64,{clean_b64}",
        "ephemeral": True,
        "persisted": False,
    }


def _read_bounded_response(response: Any, deadline: float) -> bytes:
    result = bytearray()
    while len(result) <= MAX_PROVIDER_RESPONSE_BYTES:
        if time.monotonic() >= deadline:
            raise TimeoutError
        read_fn = getattr(response, "read1", None) or getattr(response, "read", None)
        chunk = read_fn(min(65536, MAX_PROVIDER_RESPONSE_BYTES + 1 - len(result))) if read_fn else b""
        if not chunk:
            return bytes(result)
        result.extend(chunk)
    raise DomainError(502, "image_output_invalid", "Respons penyedia gambar melebihi batas ukuran.")


def generate_9router_image(payload: Any, *, private_access: bool = False) -> dict[str, Any]:
    """Generate a single ephemeral image via configured loopback 9Router /v1/images/generations."""
    configured_model = _resolve_configured_image_model()
    allowed_models = {configured_model} if configured_model else set()
    validated = validate_generation_payload(payload, allowed_models=allowed_models)

    target_url, exact_model, api_key, timeout_seconds = _require_configured_9router(private_access=private_access)

    outbound_body: dict[str, Any] = {
        "model": exact_model,
        "prompt": validated["prompt"],
        "n": 1,
        "response_format": "b64_json",
    }
    if "size" in validated:
        outbound_body["size"] = validated["size"]

    headers = {
        "Content-Type": "application/json",
        "Accept": "application/json",
    }
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"

    config = get_effective_ai_config("generative")
    native = config["source"] == "database" and config["provider"] == "gemini_native"
    if native:
        if not api_key:
            raise DomainError(503, "image_provider_unconfigured", "Kredensial Gemini belum dikonfigurasi.")
        headers.pop("Authorization", None)
        headers["x-goog-api-key"] = api_key
        size = validated.get("size", "")
        aspect = {"1024x1536": "2:3", "1536x1024": "3:2", "1200x800": "3:2"}.get(size, "1:1")
        outbound_body = {
            "contents": [{"parts": [{"text": validated["prompt"]}]}],
            "generationConfig": {"responseModalities": ["IMAGE"], "imageConfig": {"aspectRatio": aspect}},
        }

    request = urllib.request.Request(
        target_url,
        method="POST",
        data=json.dumps(outbound_body).encode("utf-8"),
        headers=headers,
    )

    breaker = breaker_for(target_url)
    if not breaker.allow():
        raise DomainError(
            503,
            "image_provider_unavailable",
            "Provider gambar sedang tidak tersedia. Coba lagi beberapa saat.",
        )

    if not _IMAGE_SLOTS.acquire(blocking=False):
        raise DomainError(
            429,
            "image_provider_rate_limited",
            "Permintaan pembuatan gambar sedang sibuk. Coba lagi sesaat.",
        )

    slot_lease = [False]
    try:
        deadline = time.monotonic() + timeout_seconds
        opener = egress.build_opener(NoRedirect())
        with opener.open(request, timeout=timeout_seconds) as response:
            raw_body = _read_bounded_response(response, deadline)
        if native:
            try:
                parts = json.loads(raw_body)["candidates"][0]["content"]["parts"]
                inline = next(part.get("inlineData") or part["inline_data"] for part in parts
                              if "inlineData" in part or "inline_data" in part)
                raw_body = json.dumps({"data": [{"b64_json": inline["data"]}]}).encode()
            except (TypeError, ValueError, KeyError, IndexError, StopIteration):
                raise DomainError(502, "image_output_invalid", "Gemini tidak mengembalikan gambar inline.") from None
        result = parse_9router_image_response(raw_body, configured_model=exact_model, deadline=deadline, slot_lease=slot_lease)
        breaker.record_success()
    except DomainError:
        raise
    except urllib.error.HTTPError as exc:
        status = exc.code
        exc.close()
        if status >= 500 or status in (408, 504):
            breaker.record_failure()
        if status in (401, 403):
            raise DomainError(
                503,
                "image_provider_unauthorized",
                "Kredensial provider gambar ditolak atau belum valid.",
            ) from None
        if status == 429:
            raise DomainError(
                429,
                "image_provider_rate_limited",
                "Provider gambar mencapai batas permintaan (429). Coba lagi nanti.",
            ) from None
        if status in (408, 504):
            raise DomainError(
                504,
                "image_provider_timeout",
                "Provider gambar melewati batas waktu.",
            ) from None
        raise DomainError(
            503,
            "image_provider_failed",
            "Provider gambar gagal memproses permintaan.",
        ) from None
    except TimeoutError:
        breaker.record_failure()
        raise DomainError(
            504,
            "image_provider_timeout",
            "Provider gambar melewati batas waktu.",
        ) from None
    except urllib.error.URLError as exc:
        breaker.record_failure()
        if isinstance(getattr(exc, "reason", None), TimeoutError):
            raise DomainError(
                504,
                "image_provider_timeout",
                "Provider gambar melewati batas waktu.",
            ) from None
        raise DomainError(
            503,
            "image_provider_failed",
            "Provider gambar tidak dapat dijangkau.",
        ) from None
    except OSError:
        breaker.record_failure()
        raise DomainError(
            503,
            "image_provider_failed",
            "Terjadi kesalahan koneksi ke provider gambar.",
        ) from None
    finally:
        if not slot_lease[0]:
            _IMAGE_SLOTS.release()
    if config.get("source") == "database":
        result["provider"] = config["provider"]
    return result

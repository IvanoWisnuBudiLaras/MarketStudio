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
from typing import Any

from app.ai_review import NoRedirect, get_9router_api_key, is_public_mode, resolve_9router_endpoint_url
from app.domain import DomainError

IMAGE_MODEL_ID = "ag/gemini-3.1-flash-image"
IMAGE_MODEL_OWNER = "ag"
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
    model = _require_configured_9router(private_access=True)[1] if private_access else IMAGE_MODEL_ID
    return {
        "object": "list",
        "data": [
            {
                "id": model,
                "object": "model",
                "owned_by": model.split("/", 1)[0] if private_access else IMAGE_MODEL_OWNER,
            }
        ],
    }


def _resolve_timeout_seconds() -> float:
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
    raw = (os.environ.get("NINE_ROUTER_IMAGE_MODEL") or "").strip()
    if not raw or len(raw) > MAX_MODEL_CHARS or _CTRL_RE.search(raw) or "\n" in raw or "\r" in raw:
        return ""
    return raw


def _require_configured_9router(*, private_access: bool = False) -> tuple[str, str, str, float]:
    if is_public_mode() and not private_access:
        raise DomainError(403, "ai_public_disabled", "Fitur AI dinonaktifkan pada mode publik.")
    model = _resolve_configured_image_model()
    if not model:
        raise DomainError(
            503,
            "image_provider_unconfigured",
            "Model gambar 9Router (NINE_ROUTER_IMAGE_MODEL) belum dikonfigurasi.",
        )
    target_url, is_private = resolve_9router_endpoint_url("/v1/images/generations", default_base=None)
    if not target_url:
        raise DomainError(
            503,
            "image_provider_unconfigured",
            "Endpoint 9Router belum dikonfigurasi.",
        )
    if not is_private:
        raise DomainError(
            503,
            "image_provider_unavailable",
            "Endpoint 9Router harus berupa alamat loopback lokal yang aman.",
        )
    key = get_9router_api_key()
    if private_access and not key:
        raise DomainError(503, "image_provider_unconfigured", "Kredensial 9Router belum dikonfigurasi.")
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

    valid_models = allowed_models if allowed_models is not None else {IMAGE_MODEL_ID}
    raw_model = payload.get("model")
    if raw_model is not None:
        if not isinstance(raw_model, str) or not raw_model.strip():
            errors["model"] = "Model harus berupa teks yang valid."
        elif raw_model.strip() not in valid_models:
            errors["model"] = f"Model tidak didukung. Gunakan {IMAGE_MODEL_ID}."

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


def parse_9router_image_response(raw_body: bytes, *, configured_model: str) -> dict[str, Any]:
    """Parse and strictly validate documented inline image output; reject remote URLs."""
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
            # Never dereference arbitrary/remote provider URLs or send credentials to artifact hosts.
            raise DomainError(
                502,
                "image_output_unsupported",
                "Output berupa URL eksternal atau format non-inline ditolak sampai sampel langsung terverifikasi.",
            )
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
    allowed_models = {IMAGE_MODEL_ID}
    if configured_model:
        allowed_models.add(configured_model)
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

    request = urllib.request.Request(
        target_url,
        method="POST",
        data=json.dumps(outbound_body).encode("utf-8"),
        headers=headers,
    )

    if not _IMAGE_SLOTS.acquire(blocking=False):
        raise DomainError(
            429,
            "image_provider_rate_limited",
            "Permintaan pembuatan gambar sedang sibuk. Coba lagi sesaat.",
        )

    try:
        deadline = time.monotonic() + timeout_seconds
        opener = urllib.request.build_opener(NoRedirect())
        with opener.open(request, timeout=timeout_seconds) as response:
            raw_body = _read_bounded_response(response, deadline)
    except DomainError:
        raise
    except urllib.error.HTTPError as exc:
        status = exc.code
        exc.close()
        if status in (401, 403):
            raise DomainError(
                503,
                "image_provider_unauthorized",
                "Kredensial penyedia gambar 9Router ditolak atau belum valid.",
            ) from None
        if status == 429:
            raise DomainError(
                429,
                "image_provider_rate_limited",
                "Penyedia gambar 9Router mencapai batas permintaan (429). Coba lagi nanti.",
            ) from None
        if status in (408, 504):
            raise DomainError(
                504,
                "image_provider_timeout",
                "Penyedia gambar 9Router melewati batas waktu.",
            ) from None
        raise DomainError(
            503,
            "image_provider_failed",
            "Penyedia gambar 9Router gagal memproses permintaan.",
        ) from None
    except TimeoutError:
        raise DomainError(
            504,
            "image_provider_timeout",
            "Penyedia gambar 9Router melewati batas waktu.",
        ) from None
    except urllib.error.URLError as exc:
        if isinstance(getattr(exc, "reason", None), TimeoutError):
            raise DomainError(
                504,
                "image_provider_timeout",
                "Penyedia gambar 9Router melewati batas waktu.",
            ) from None
        raise DomainError(
            503,
            "image_provider_failed",
            "Penyedia gambar 9Router tidak dapat dijangkau.",
        ) from None
    except OSError:
        raise DomainError(
            503,
            "image_provider_failed",
            "Terjadi kesalahan koneksi ke penyedia gambar 9Router.",
        ) from None
    finally:
        _IMAGE_SLOTS.release()

    return parse_9router_image_response(raw_body, configured_model=exact_model)

"""Creative Studio (#42) domain logic: licensed local assets, poster drafts, and pure-Python SVG/PNG rendering."""

from __future__ import annotations

import base64
import hashlib
import json
import os
import re
import struct
import zlib
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Any
from xml.sax.saxutils import escape as xml_escape

from app.domain import DomainError

SUPPORTED_EXPORT_FORMATS = ("svg", "png")
SIMULATE_FAILURE_MODES = ("missing_file", "corrupt_file", "unlicensed")
VALID_COPY_SOURCES = ("manual", "sample", "ai_copy")

DEFAULT_ASSETS_DIR = Path(__file__).resolve().parent.parent / "assets" / "creative"

LICENSED_LOCAL_ASSETS: tuple[dict[str, Any], ...] = (
    {
        "asset_id": "asset_bakso_bowl_v1",
        "title": "Ilustrasi Mangkuk Bakso Hangat (Sample CC0)",
        "mime_type": "image/png",
        "filename": "bakso-bowl-sample.png",
        "sha256": "e8eb33beb8c66e38d988a47642287335c1ae4bebf347db41e92245eb20edc4d9",
        "asset_source": "marketstudio_local_sample",
        "asset_license": "CC0-1.0",
        "license_status": "verified",
        "attribution_text": "MarketStudio Synthetic Sample Asset — CC0-1.0 Public Domain",
        "asset_provenance": {
            "origin": "in_repo_synthetic_sample",
            "creator": "MarketStudio Creative Studio Baseline",
            "license_url": "https://creativecommons.org/publicdomain/zero/1.0/",
            "is_synthetic_sample": True,
            "verified_by": "marketstudio_registry",
            "compatible_with": ["goods", "hybrid"],
        },
        "is_builtin": True,
    },
    {
        "asset_id": "asset_beras_harvest_v1",
        "title": "Ilustrasi Karung Beras & Padi (Sample CC0)",
        "mime_type": "image/png",
        "filename": "beras-harvest-sample.png",
        "sha256": "a7ed1c182d74254b5caa56d793e4e77ff1e7b9d60fba5e14369c1172bf0c8b49",
        "asset_source": "marketstudio_local_sample",
        "asset_license": "CC0-1.0",
        "license_status": "verified",
        "attribution_text": "MarketStudio Synthetic Sample Asset — CC0-1.0 Public Domain",
        "asset_provenance": {
            "origin": "in_repo_synthetic_sample",
            "creator": "MarketStudio Creative Studio Baseline",
            "license_url": "https://creativecommons.org/publicdomain/zero/1.0/",
            "is_synthetic_sample": True,
            "verified_by": "marketstudio_registry",
            "compatible_with": ["goods", "hybrid"],
        },
        "is_builtin": True,
    },
    {
        "asset_id": "asset_catering_tray_v1",
        "title": "Ilustrasi Sajian Katering Acara (Sample CC0)",
        "mime_type": "image/png",
        "filename": "catering-tray-sample.png",
        "sha256": "5eedddd4bc5a0304885153e4e20f748bc9f417dea1fc38c8d7619ee2fc9c8a07",
        "asset_source": "marketstudio_local_sample",
        "asset_license": "CC0-1.0",
        "license_status": "verified",
        "attribution_text": "MarketStudio Synthetic Sample Asset — CC0-1.0 Public Domain",
        "asset_provenance": {
            "origin": "in_repo_synthetic_sample",
            "creator": "MarketStudio Creative Studio Baseline",
            "license_url": "https://creativecommons.org/publicdomain/zero/1.0/",
            "is_synthetic_sample": True,
            "verified_by": "marketstudio_registry",
            "compatible_with": ["service", "hybrid"],
        },
        "is_builtin": True,
    },
)

BUILTIN_ASSET_MAP: dict[str, dict[str, Any]] = {
    item["asset_id"]: item for item in LICENSED_LOCAL_ASSETS
}

_CTRL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
_MAX_ASSET_BYTES = 8 * 1024 * 1024
_SAFE_FILE_RE = re.compile(r"[^A-Za-z0-9_.-]+")

# Compact 5x7 ASCII bitmap font (32..126) for pure-Python PNG poster rendering.
_FONT_5X7: dict[str, tuple[int, ...]] = {
    " ": (0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00),
    "!": (0x04, 0x04, 0x04, 0x04, 0x04, 0x00, 0x04),
    '"': (0x0A, 0x0A, 0x0A, 0x00, 0x00, 0x00, 0x00),
    "#": (0x0A, 0x0A, 0x1F, 0x0A, 0x1F, 0x0A, 0x0A),
    "$": (0x04, 0x0F, 0x14, 0x0E, 0x05, 0x1E, 0x04),
    "%": (0x18, 0x19, 0x02, 0x04, 0x08, 0x13, 0x03),
    "&": (0x0C, 0x12, 0x14, 0x08, 0x15, 0x12, 0x0D),
    "'": (0x04, 0x04, 0x08, 0x00, 0x00, 0x00, 0x00),
    "(": (0x02, 0x04, 0x08, 0x08, 0x08, 0x04, 0x02),
    ")": (0x08, 0x04, 0x02, 0x02, 0x02, 0x04, 0x08),
    "*": (0x00, 0x04, 0x15, 0x0E, 0x15, 0x04, 0x00),
    "+": (0x00, 0x04, 0x04, 0x1F, 0x04, 0x04, 0x00),
    ",": (0x00, 0x00, 0x00, 0x00, 0x04, 0x04, 0x08),
    "-": (0x00, 0x00, 0x00, 0x1F, 0x00, 0x00, 0x00),
    ".": (0x00, 0x00, 0x00, 0x00, 0x00, 0x0C, 0x0C),
    "/": (0x01, 0x02, 0x02, 0x04, 0x08, 0x08, 0x10),
    "0": (0x0E, 0x11, 0x13, 0x15, 0x19, 0x11, 0x0E),
    "1": (0x04, 0x0C, 0x04, 0x04, 0x04, 0x04, 0x0E),
    "2": (0x0E, 0x11, 0x01, 0x02, 0x04, 0x08, 0x1F),
    "3": (0x1F, 0x02, 0x04, 0x02, 0x01, 0x11, 0x0E),
    "4": (0x02, 0x06, 0x0A, 0x12, 0x1F, 0x02, 0x02),
    "5": (0x1F, 0x10, 0x1E, 0x01, 0x01, 0x11, 0x0E),
    "6": (0x06, 0x08, 0x10, 0x1E, 0x11, 0x11, 0x0E),
    "7": (0x1F, 0x01, 0x02, 0x04, 0x08, 0x08, 0x08),
    "8": (0x0E, 0x11, 0x11, 0x0E, 0x11, 0x11, 0x0E),
    "9": (0x0E, 0x11, 0x11, 0x0F, 0x01, 0x02, 0x0C),
    ":": (0x00, 0x0C, 0x0C, 0x00, 0x0C, 0x0C, 0x00),
    ";": (0x00, 0x0C, 0x0C, 0x00, 0x0C, 0x04, 0x08),
    "<": (0x02, 0x04, 0x08, 0x10, 0x08, 0x04, 0x02),
    "=": (0x00, 0x00, 0x1F, 0x00, 0x1F, 0x00, 0x00),
    ">": (0x08, 0x04, 0x02, 0x01, 0x02, 0x04, 0x08),
    "?": (0x0E, 0x11, 0x01, 0x02, 0x04, 0x00, 0x04),
    "@": (0x0E, 0x11, 0x17, 0x15, 0x17, 0x10, 0x0E),
    "A": (0x0E, 0x11, 0x11, 0x1F, 0x11, 0x11, 0x11),
    "B": (0x1E, 0x11, 0x11, 0x1E, 0x11, 0x11, 0x1E),
    "C": (0x0E, 0x11, 0x10, 0x10, 0x10, 0x11, 0x0E),
    "D": (0x1E, 0x11, 0x11, 0x11, 0x11, 0x11, 0x1E),
    "E": (0x1F, 0x10, 0x10, 0x1E, 0x10, 0x10, 0x1F),
    "F": (0x1F, 0x10, 0x10, 0x1E, 0x10, 0x10, 0x10),
    "G": (0x0E, 0x11, 0x10, 0x17, 0x11, 0x11, 0x0F),
    "H": (0x11, 0x11, 0x11, 0x1F, 0x11, 0x11, 0x11),
    "I": (0x0E, 0x04, 0x04, 0x04, 0x04, 0x04, 0x0E),
    "J": (0x07, 0x02, 0x02, 0x02, 0x02, 0x12, 0x0C),
    "K": (0x11, 0x12, 0x14, 0x18, 0x14, 0x12, 0x11),
    "L": (0x10, 0x10, 0x10, 0x10, 0x10, 0x10, 0x1F),
    "M": (0x11, 0x1B, 0x15, 0x15, 0x11, 0x11, 0x11),
    "N": (0x11, 0x11, 0x19, 0x15, 0x13, 0x11, 0x11),
    "O": (0x0E, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0E),
    "P": (0x1E, 0x11, 0x11, 0x1E, 0x10, 0x10, 0x10),
    "Q": (0x0E, 0x11, 0x11, 0x11, 0x15, 0x12, 0x0D),
    "R": (0x1E, 0x11, 0x11, 0x1E, 0x14, 0x12, 0x11),
    "S": (0x0F, 0x10, 0x10, 0x0E, 0x01, 0x01, 0x1E),
    "T": (0x1F, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04),
    "U": (0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0E),
    "V": (0x11, 0x11, 0x11, 0x11, 0x11, 0x0A, 0x04),
    "W": (0x11, 0x11, 0x11, 0x15, 0x15, 0x1B, 0x11),
    "X": (0x11, 0x11, 0x0A, 0x04, 0x0A, 0x11, 0x11),
    "Y": (0x11, 0x11, 0x0A, 0x04, 0x04, 0x04, 0x04),
    "Z": (0x1F, 0x01, 0x02, 0x04, 0x08, 0x10, 0x1F),
    "[": (0x0E, 0x08, 0x08, 0x08, 0x08, 0x08, 0x0E),
    "\\": (0x10, 0x08, 0x08, 0x04, 0x02, 0x02, 0x01),
    "]": (0x0E, 0x02, 0x02, 0x02, 0x02, 0x02, 0x0E),
    "^": (0x04, 0x0A, 0x11, 0x00, 0x00, 0x00, 0x00),
    "_": (0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x1F),
    "`": (0x08, 0x04, 0x02, 0x00, 0x00, 0x00, 0x00),
    "a": (0x00, 0x00, 0x0E, 0x01, 0x0F, 0x11, 0x0F),
    "b": (0x10, 0x10, 0x16, 0x19, 0x11, 0x11, 0x1E),
    "c": (0x00, 0x00, 0x0E, 0x10, 0x10, 0x11, 0x0E),
    "d": (0x01, 0x01, 0x0D, 0x13, 0x11, 0x11, 0x0F),
    "e": (0x00, 0x00, 0x0E, 0x11, 0x1F, 0x10, 0x0E),
    "f": (0x06, 0x09, 0x08, 0x1C, 0x08, 0x08, 0x08),
    "g": (0x00, 0x0F, 0x11, 0x11, 0x0F, 0x01, 0x0E),
    "h": (0x10, 0x10, 0x16, 0x19, 0x11, 0x11, 0x11),
    "i": (0x04, 0x00, 0x0C, 0x04, 0x04, 0x04, 0x0E),
    "j": (0x02, 0x00, 0x06, 0x02, 0x02, 0x12, 0x0C),
    "k": (0x10, 0x10, 0x12, 0x14, 0x18, 0x14, 0x12),
    "l": (0x0C, 0x04, 0x04, 0x04, 0x04, 0x04, 0x0E),
    "m": (0x00, 0x00, 0x1A, 0x15, 0x15, 0x11, 0x11),
    "n": (0x00, 0x00, 0x16, 0x19, 0x11, 0x11, 0x11),
    "o": (0x00, 0x00, 0x0E, 0x11, 0x11, 0x11, 0x0E),
    "p": (0x00, 0x00, 0x1E, 0x11, 0x1E, 0x10, 0x10),
    "q": (0x00, 0x00, 0x0D, 0x13, 0x0F, 0x01, 0x01),
    "r": (0x00, 0x00, 0x16, 0x19, 0x10, 0x10, 0x10),
    "s": (0x00, 0x00, 0x0E, 0x10, 0x0E, 0x01, 0x1E),
    "t": (0x08, 0x08, 0x1C, 0x08, 0x08, 0x09, 0x06),
    "u": (0x00, 0x00, 0x11, 0x11, 0x11, 0x13, 0x0D),
    "v": (0x00, 0x00, 0x11, 0x11, 0x11, 0x0A, 0x04),
    "w": (0x00, 0x00, 0x11, 0x11, 0x15, 0x15, 0x0A),
    "x": (0x00, 0x00, 0x11, 0x0A, 0x04, 0x0A, 0x11),
    "y": (0x00, 0x00, 0x11, 0x11, 0x0F, 0x01, 0x0E),
    "z": (0x00, 0x00, 0x1F, 0x02, 0x04, 0x08, 0x1F),
    "{": (0x02, 0x04, 0x04, 0x08, 0x04, 0x04, 0x02),
    "|": (0x04, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04),
    "}": (0x08, 0x04, 0x04, 0x02, 0x04, 0x04, 0x08),
    "~": (0x00, 0x08, 0x15, 0x02, 0x00, 0x00, 0x00),
}


@dataclass(frozen=True)
class LoadedAsset:
    asset_id: str
    title: str
    mime_type: str
    asset_source: str
    asset_license: str
    license_status: str
    attribution_text: str
    asset_provenance: dict[str, Any]
    raw_bytes: bytes
    sha256: str
    width: int
    height: int
    rgb_bytes: bytes
    alpha_bytes: bytes | None = None


def _strip_ctrl(text: str) -> str:
    return _CTRL_RE.sub("", text)


def _xml_text(value: Any) -> str:
    return xml_escape(_strip_ctrl(str(value or "")), {'"': "&quot;", "'": "&#39;"})


def _safe_filename(name: str) -> str:
    cleaned = _SAFE_FILE_RE.sub("-", name.strip())
    return cleaned.strip("-.") or "poster"


def compute_draft_revision_hash(draft: dict[str, Any]) -> str:
    """Compute canonical SHA-256 revision hash binding draft content, asset, and version."""
    canonical_payload = {
        "draft_id": draft["draft_id"],
        "workspace_id": draft["workspace_id"],
        "offering_id": draft.get("offering_id"),
        "title": draft["title"],
        "headline": draft["headline"],
        "caption": draft.get("caption", ""),
        "cta_text": draft.get("cta_text", ""),
        "price_label": draft.get("price_label", ""),
        "copy_source": draft.get("copy_source", "manual"),
        "asset_id": draft["asset_id"],
        "asset_source": draft["asset_source"],
        "asset_license": draft["asset_license"],
        "version": int(draft["version"]),
    }
    if draft.get("photo_layout"):
        canonical_payload["photo_layout"] = draft["photo_layout"]
    if draft.get("layer_layout"):
        canonical_payload["layer_layout"] = draft["layer_layout"]
    if draft.get("background_asset_id"):
        canonical_payload["background_asset_id"] = draft["background_asset_id"]
    encoded = json.dumps(canonical_payload, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def _validate_str_field(
    payload: dict[str, Any],
    field: str,
    *,
    required: bool,
    min_len: int = 0,
    max_len: int = 200,
    errors: dict[str, str],
) -> str | None:
    if field not in payload:
        if required:
            errors[field] = f"{field} wajib diisi."
        return None
    raw = payload.get(field)
    if raw is None:
        if required:
            errors[field] = f"{field} wajib diisi."
            return None
        return ""
    if not isinstance(raw, str):
        errors[field] = f"{field} harus berupa string."
        return None
    val = _strip_ctrl(raw).strip()
    if required and not val:
        errors[field] = f"{field} tidak boleh kosong."
        return None
    if val and len(val) < min_len:
        errors[field] = f"{field} minimal {min_len} karakter."
        return None
    if len(val) > max_len:
        errors[field] = f"{field} maksimal {max_len} karakter."
        return None
    return val


def validate_poster_draft_input(payload: dict[str, Any], *, partial: bool = False) -> dict[str, Any]:
    """Validate create or partial update payload for a poster draft (draft-only invariant)."""
    errors: dict[str, str] = {}
    cleaned: dict[str, Any] = {}

    if "status" in payload and payload.get("status") not in (None, "draft"):
        errors["status"] = "Status poster hanya boleh 'draft' (ekspor tidak melakukan publish)."

    title = _validate_str_field(
        payload, "title", required=not partial, min_len=2, max_len=120, errors=errors
    )
    if title is not None and (not partial or "title" in payload):
        if partial and not title:
            errors["title"] = "title tidak boleh kosong."
        else:
            cleaned["title"] = title

    headline = _validate_str_field(
        payload, "headline", required=not partial, min_len=2, max_len=140, errors=errors
    )
    if headline is not None and (not partial or "headline" in payload):
        if partial and not headline:
            errors["headline"] = "headline tidak boleh kosong."
        else:
            cleaned["headline"] = headline

    caption = _validate_str_field(
        payload, "caption", required=False, min_len=0, max_len=600, errors=errors
    )
    if caption is not None and (not partial or "caption" in payload):
        cleaned["caption"] = caption
    elif not partial:
        cleaned["caption"] = ""

    cta_text = _validate_str_field(
        payload, "cta_text", required=False, min_len=0, max_len=80, errors=errors
    )
    if cta_text is not None and (not partial or "cta_text" in payload):
        cleaned["cta_text"] = cta_text
    elif not partial:
        cleaned["cta_text"] = ""

    price_label = _validate_str_field(
        payload, "price_label", required=False, min_len=0, max_len=60, errors=errors
    )
    if price_label is not None and (not partial or "price_label" in payload):
        cleaned["price_label"] = price_label
    elif not partial:
        cleaned["price_label"] = ""

    if "asset_id" in payload or not partial:
        raw_asset = payload.get("asset_id")
        if not isinstance(raw_asset, str) or not raw_asset.strip():
            errors["asset_id"] = "asset_id wajib diisi dengan aset berizin."
        else:
            cleaned["asset_id"] = raw_asset.strip()

    if "offering_id" in payload:
        raw_off = payload.get("offering_id")
        if raw_off is None or (isinstance(raw_off, str) and not raw_off.strip()):
            cleaned["offering_id"] = None
        elif not isinstance(raw_off, str):
            errors["offering_id"] = "offering_id harus berupa string atau null."
        else:
            cleaned["offering_id"] = raw_off.strip()
    elif not partial:
        cleaned["offering_id"] = None

    if "copy_source" in payload:
        raw_cs = payload.get("copy_source")
        if raw_cs not in VALID_COPY_SOURCES:
            errors["copy_source"] = f"copy_source harus salah satu dari: {', '.join(VALID_COPY_SOURCES)}."
        else:
            cleaned["copy_source"] = raw_cs
    elif not partial:
        cleaned["copy_source"] = "manual"

    if "copy_provenance" in payload:
        raw_cp = payload.get("copy_provenance")
        if raw_cp is not None and not isinstance(raw_cp, dict):
            errors["copy_provenance"] = "copy_provenance harus berupa JSON object atau null."
        else:
            cleaned["copy_provenance"] = raw_cp
    elif not partial:
        cleaned["copy_provenance"] = None

    if partial and "expected_version" in payload and payload.get("expected_version") is not None:
        raw_ev = payload.get("expected_version")
        if isinstance(raw_ev, bool) or not isinstance(raw_ev, int) or raw_ev < 1:
            errors["expected_version"] = "expected_version harus bilangan bulat >= 1."
        else:
            cleaned["expected_version"] = raw_ev

    if partial and "background_asset_id" in payload:
        background_id = payload["background_asset_id"]
        if background_id is not None and (not isinstance(background_id, str) or not re.fullmatch(r"img_[a-f0-9]{32}", background_id)):
            errors["background_asset_id"] = "Identitas latar poster tidak valid."
        else:
            cleaned["background_asset_id"] = background_id

    if "photo_layout" in payload:
        layout = payload["photo_layout"]
        valid = isinstance(layout, dict) and type(layout.get("scale")) is int and 50 <= layout["scale"] <= 100
        if valid and layout.get("position") in ("left", "center", "right"):
            valid = set(layout) == {"position", "scale"}
        elif valid and layout.get("position") == "free":
            valid = (set(layout) == {"position", "scale", "x", "y"}
                     and all(type(layout[key]) is int and 0 <= layout[key] <= 100 for key in ("x", "y")))
        else:
            valid = False
        if not valid:
            errors["photo_layout"] = "Posisi dan skala gambar tidak valid."
        else:
            cleaned["photo_layout"] = layout

    if "layer_layout" in payload:
        layers = payload["layer_layout"]
        valid = isinstance(layers, dict) and set(layers) <= {"title", "headline", "caption", "price", "cta", "background", "photo"}
        if valid:
            for layer in layers.values():
                keys = set(layer) if isinstance(layer, dict) else set()
                if (
                    not isinstance(layer, dict)
                    or not {"x", "y", "scale"} <= keys
                    or not keys <= {"x", "y", "scale", "width", "height"}
                    or any(type(layer[key]) is not int for key in keys)
                    or not 0 <= layer["x"] <= 100
                    or not 0 <= layer["y"] <= 100
                    or not 50 <= layer["scale"] <= 150
                    or ("width" in layer and not 20 <= layer["width"] <= 100)
                    or ("height" in layer and not 10 <= layer["height"] <= 100)
                ):
                    valid = False
                    break
        if not valid:
            errors["layer_layout"] = "Posisi dan ukuran layer tidak valid."
        else:
            cleaned["layer_layout"] = layers

    if partial:
        editable_keys = (
            "title",
            "headline",
            "caption",
            "cta_text",
            "price_label",
            "asset_id",
            "offering_id",
            "copy_source",
            "copy_provenance",
            "photo_layout",
            "layer_layout",
            "background_asset_id",
        )
        if not any(k in cleaned for k in editable_keys) and not errors:
            errors["payload"] = "Minimal satu field draft poster wajib diubah."

    if errors:
        raise DomainError(422, "validation_error", "Data draft poster tidak valid.", errors)
    return cleaned


def _validate_simulate_failure(raw: Any) -> str | None:
    if raw is None or raw == "":
        return None
    if os.environ.get("MARKETSTUDIO_ENV") == "production" and os.environ.get("MARKETSTUDIO_ENABLE_TEST_FAULTS") != "1":
        raise DomainError(403, "test_fault_disabled", "Simulasi kegagalan aset dinonaktifkan di production.")
    if not isinstance(raw, str) or raw not in SIMULATE_FAILURE_MODES:
        raise DomainError(
            422,
            "invalid_failure_mode",
            f"simulate_asset_failure tidak dikenal. Pilihan: {', '.join(SIMULATE_FAILURE_MODES)}.",
            {"simulate_asset_failure": "Mode simulasi kegagalan tidak valid."},
        )
    return raw


def validate_preview_request(payload: dict[str, Any] | None) -> tuple[str, str | None]:
    body = payload if isinstance(payload, dict) else {}
    raw_fmt = body.get("format", "svg")
    if not isinstance(raw_fmt, str) or raw_fmt.strip().lower() not in SUPPORTED_EXPORT_FORMATS:
        raise DomainError(
            422,
            "unsupported_export_format",
            f"Format poster tidak didukung. Pilihan: {', '.join(SUPPORTED_EXPORT_FORMATS)}.",
            {"format": "Format harus 'svg' atau 'png'."},
        )
    sim_fail = _validate_simulate_failure(body.get("simulate_asset_failure"))
    return raw_fmt.strip().lower(), sim_fail


def validate_export_request(payload: dict[str, Any]) -> tuple[str, int, str | None, str, str | None]:
    errors: dict[str, str] = {}
    raw_fmt = payload.get("format")
    if not isinstance(raw_fmt, str) or raw_fmt.strip().lower() not in SUPPORTED_EXPORT_FORMATS:
        errors["format"] = f"format wajib salah satu dari: {', '.join(SUPPORTED_EXPORT_FORMATS)}."

    raw_ver = payload.get("expected_version")
    if isinstance(raw_ver, bool) or not isinstance(raw_ver, int) or raw_ver < 1:
        errors["expected_version"] = "expected_version wajib berupa integer >= 1 sesuai versi yang dipratinjau."

    raw_hash = payload.get("expected_revision_hash")
    expected_hash: str | None = None
    if raw_hash is not None:
        if not isinstance(raw_hash, str) or not raw_hash.strip():
            errors["expected_revision_hash"] = "expected_revision_hash harus berupa string non-kosong."
        else:
            expected_hash = raw_hash.strip()

    preview_sha256 = payload.get("preview_sha256")
    if not isinstance(preview_sha256, str) or not re.fullmatch(r"[0-9a-f]{64}", preview_sha256):
        errors["preview_sha256"] = "Gunakan SHA-256 dari hasil pratinjau poster."

    if errors:
        raise DomainError(422, "validation_error", "Permintaan ekspor poster tidak valid.", errors)

    sim_fail = _validate_simulate_failure(payload.get("simulate_asset_failure"))
    return raw_fmt.strip().lower(), int(raw_ver), expected_hash, preview_sha256, sim_fail


def _paeth_predictor(a: int, b: int, c: int) -> int:
    p = a + b - c
    pa = abs(p - a)
    pb = abs(p - b)
    pc = abs(p - c)
    if pa <= pb and pa <= pc:
        return a
    if pb <= pc:
        return b
    return c


def decode_png_rgb(raw_bytes: bytes) -> tuple[int, int, bytes]:
    """Verify PNG signature, chunk CRCs, and decode 8-bit RGB/RGBA non-interlaced PNG to RGB bytes."""
    width, height, rgb, _ = _decode_png(raw_bytes)
    return width, height, rgb


def _decode_png(raw_bytes: bytes, *, preserve_alpha: bool = False) -> tuple[int, int, bytes, bytes | None]:
    if not isinstance(raw_bytes, (bytes, bytearray)) or len(raw_bytes) < 33:
        raise ValueError("Berkas PNG terlalu kecil atau kosong.")
    if raw_bytes[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError("Signature PNG tidak valid.")

    pos = 8
    width = 0
    height = 0
    bit_depth = 0
    color_type = -1
    saw_ihdr = False
    saw_iend = False
    idat_parts: list[bytes] = []

    while pos < len(raw_bytes):
        if pos + 12 > len(raw_bytes):
            raise ValueError("Header chunk PNG terpotong.")
        length = struct.unpack(">I", raw_bytes[pos : pos + 4])[0]
        chunk_type = raw_bytes[pos + 4 : pos + 8]
        data_start = pos + 8
        data_end = data_start + length
        crc_end = data_end + 4
        if crc_end > len(raw_bytes):
            raise ValueError("Data chunk PNG terpotong.")
        chunk_data = raw_bytes[data_start:data_end]
        expected_crc = struct.unpack(">I", raw_bytes[data_end:crc_end])[0]
        actual_crc = zlib.crc32(chunk_type + chunk_data) & 0xFFFFFFFF
        if actual_crc != expected_crc:
            raise ValueError(f"CRC chunk PNG rusak pada {chunk_type!r}.")

        if chunk_type == b"IHDR":
            if saw_ihdr or len(chunk_data) != 13:
                raise ValueError("Chunk IHDR PNG tidak valid.")
            width, height, bit_depth, color_type, comp, flt, interlace = struct.unpack(">IIBBBBB", chunk_data)
            if width <= 0 or height <= 0 or width > 4096 or height > 4096:
                raise ValueError("Dimensi PNG di luar batas aman.")
            if bit_depth != 8 or color_type not in (2, 6):
                raise ValueError("Hanya PNG 8-bit RGB/RGBA yang didukung.")
            if comp != 0 or flt != 0 or interlace != 0:
                raise ValueError("Format kompresi/interlace PNG tidak didukung.")
            saw_ihdr = True
        elif chunk_type == b"IDAT":
            if not saw_ihdr:
                raise ValueError("IDAT muncul sebelum IHDR.")
            idat_parts.append(chunk_data)
        elif chunk_type == b"IEND":
            saw_iend = True
            pos = crc_end
            break

        pos = crc_end

    if not saw_ihdr or not saw_iend or not idat_parts:
        raise ValueError("Struktur PNG tidak lengkap (IHDR/IDAT/IEND).")

    channels = 3 if color_type == 2 else 4
    stride = width * channels
    expected_len = height * (1 + stride)
    decoder = zlib.decompressobj()
    raw_scanlines = decoder.decompress(b"".join(idat_parts), expected_len + 1)
    if len(raw_scanlines) != expected_len or not decoder.eof or decoder.unused_data:
        raise ValueError("Panjang data piksel PNG tidak sesuai dengan dimensi IHDR.")

    unfiltered = bytearray(height * stride)
    prev_row = bytes(stride)
    for y in range(height):
        row_start = y * (1 + stride)
        ftype = raw_scanlines[row_start]
        src = raw_scanlines[row_start + 1 : row_start + 1 + stride]
        dst = bytearray(stride)
        if ftype == 0:
            dst[:] = src
        elif ftype == 1:
            for i in range(stride):
                left = dst[i - channels] if i >= channels else 0
                dst[i] = (src[i] + left) & 0xFF
        elif ftype == 2:
            for i in range(stride):
                dst[i] = (src[i] + prev_row[i]) & 0xFF
        elif ftype == 3:
            for i in range(stride):
                left = dst[i - channels] if i >= channels else 0
                up = prev_row[i]
                dst[i] = (src[i] + ((left + up) >> 1)) & 0xFF
        elif ftype == 4:
            for i in range(stride):
                left = dst[i - channels] if i >= channels else 0
                up = prev_row[i]
                up_left = prev_row[i - channels] if i >= channels else 0
                dst[i] = (src[i] + _paeth_predictor(left, up, up_left)) & 0xFF
        else:
            raise ValueError(f"Filter PNG tidak dikenal: {ftype}")

        unfiltered[y * stride : (y + 1) * stride] = dst
        prev_row = bytes(dst)

    if channels == 3:
        return width, height, bytes(unfiltered), None

    if preserve_alpha:
        from PIL import Image
        rgba = Image.frombytes("RGBA", (width, height), bytes(unfiltered))
        alpha = rgba.getchannel("A")
        if alpha.getextrema() != (255, 255):
            return width, height, rgba.convert("RGB").tobytes(), alpha.tobytes()
        return width, height, rgba.convert("RGB").tobytes(), None

    # Alpha-composite RGBA onto crisp white background
    rgb = bytearray(width * height * 3)
    for idx in range(width * height):
        r, g, b, a = unfiltered[idx * 4 : idx * 4 + 4]
        out_i = idx * 3
        if a == 255:
            rgb[out_i] = r
            rgb[out_i + 1] = g
            rgb[out_i + 2] = b
        elif a == 0:
            rgb[out_i] = 255
            rgb[out_i + 1] = 255
            rgb[out_i + 2] = 255
        else:
            inv = 255 - a
            rgb[out_i] = (r * a + 255 * inv + 127) // 255
            rgb[out_i + 1] = (g * a + 255 * inv + 127) // 255
            rgb[out_i + 2] = (b * a + 255 * inv + 127) // 255
    return width, height, bytes(rgb), None


def _png_chunk(chunk_type: bytes, data: bytes) -> bytes:
    crc = zlib.crc32(chunk_type + data) & 0xFFFFFFFF
    return struct.pack(">I", len(data)) + chunk_type + data + struct.pack(">I", crc)


def _latin1_text_bytes(value: str) -> bytes:
    cleaned = _strip_ctrl(value).replace("\r", " ").replace("\n", " ")
    return cleaned.encode("latin-1", errors="replace")


def encode_png_rgb(
    width: int,
    height: int,
    rgb_bytes: bytes,
    text_chunks: dict[str, str] | None = None,
) -> bytes:
    """Encode 8-bit RGB bytes plus optional tEXt provenance chunks into a valid PNG."""
    stride = width * 3
    if len(rgb_bytes) != height * stride:
        raise ValueError("Ukuran buffer RGB tidak sesuai dengan width*height*3.")

    parts: list[bytes] = [
        b"\x89PNG\r\n\x1a\n",
        _png_chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)),
    ]
    if text_chunks:
        for key, val in text_chunks.items():
            k_bytes = _latin1_text_bytes(key)[:79].strip(b" ")
            v_bytes = _latin1_text_bytes(val)
            if k_bytes:
                parts.append(_png_chunk(b"tEXt", k_bytes + b"\x00" + v_bytes))

    scanlines = bytearray(height * (1 + stride))
    for y in range(height):
        dst_start = y * (1 + stride)
        scanlines[dst_start] = 0
        src_start = y * stride
        scanlines[dst_start + 1 : dst_start + 1 + stride] = rgb_bytes[src_start : src_start + stride]

    compressed = zlib.compress(bytes(scanlines), level=6)
    parts.append(_png_chunk(b"IDAT", compressed))
    parts.append(_png_chunk(b"IEND", b""))
    return b"".join(parts)


def normalize_catalog_photo(data_url: str) -> bytes:
    """Make a bounded, metadata-free PNG while retaining product transparency."""
    from io import BytesIO
    from PIL import Image, ImageOps

    formats = {"data:image/png;base64": "PNG", "data:image/jpeg;base64": "JPEG", "data:image/webp;base64": "WEBP"}
    try:
        mime, encoded = data_url.split(",", 1)
        raw = base64.b64decode(encoded, validate=True)
        with Image.open(BytesIO(raw), formats=list(formats.values())) as source:
            if source.format != formats.get(mime) or source.width * source.height > 16_000_000 or getattr(source, "n_frames", 1) != 1:
                raise ValueError
            image = ImageOps.exif_transpose(source)
            image.thumbnail((1024, 1024), Image.Resampling.LANCZOS)
            rgba = image.convert("RGBA")
            if rgba.getchannel("A").getextrema() != (255, 255):
                result = BytesIO()
                Image.frombytes("RGBA", rgba.size, rgba.tobytes()).save(result, format="PNG")
                return result.getvalue()
            rgb = Image.new("RGB", rgba.size, "white")
            rgb.paste(rgba, mask=rgba.getchannel("A"))
            return encode_png_rgb(rgb.width, rgb.height, rgb.tobytes())
    except (OSError, ValueError, Image.DecompressionBombError):
        raise DomainError(422, "invalid_catalog_photo", "Foto katalog harus berupa gambar PNG, JPEG, atau WebP statis hingga 16 megapiksel.") from None


def load_and_verify_asset(
    asset_record: dict[str, Any],
    assets_root: Path | str,
    simulate_failure: str | None = None,
) -> LoadedAsset:
    """Verify asset licensing metadata and decode image bytes safely without leaking broken output."""
    if simulate_failure == "unlicensed":
        raise DomainError(
            422,
            "unlicensed_asset",
            "Simulasi kegagalan lisensi: aset tidak memiliki status lisensi terverifikasi.",
        )
    if simulate_failure == "missing_file":
        raise DomainError(
            503,
            "asset_load_failed",
            "Gagal memuat aset poster: berkas aset tidak ditemukan (simulasi missing_file).",
        )
    if simulate_failure == "corrupt_file":
        raise DomainError(
            503,
            "asset_load_failed",
            "Gagal memuat aset poster: berkas gambar rusak atau tidak valid (simulasi corrupt_file).",
        )

    license_status = str(asset_record.get("license_status") or "").strip().lower()
    asset_license = str(asset_record.get("asset_license") or "").strip()
    asset_source = str(asset_record.get("asset_source") or "").strip()
    attribution_text = str(asset_record.get("attribution_text") or "").strip()

    if license_status != "verified" or not asset_license or not asset_source or not attribution_text:
        raise DomainError(
            422,
            "unlicensed_asset",
            "Aset poster belum memiliki lisensi terverifikasi atau metadata sumber tidak lengkap.",
            {"asset_id": "Aset harus memiliki lisensi terverifikasi sebelum pratinjau/ekspor."},
        )

    try:
        raw_bytes = asset_record.get("png")
        if raw_bytes is None:
            rel_path = str(asset_record.get("file_path") or asset_record.get("filename") or "").strip()
            if not rel_path or Path(rel_path).is_absolute():
                raise DomainError(
                    503,
                    "asset_load_failed",
                    "Gagal memuat aset poster: path berkas aset tidak valid.",
                )

            root_resolved = Path(assets_root).resolve()
            candidate = (root_resolved / rel_path).resolve()
            if not candidate.is_relative_to(root_resolved) or not candidate.is_file():
                raise DomainError(
                    503,
                    "asset_load_failed",
                    f"Gagal memuat aset poster: berkas '{rel_path}' tidak ditemukan atau tidak dapat diakses.",
                )
            with candidate.open("rb") as file:
                raw_bytes = file.read(_MAX_ASSET_BYTES + 1)
        if len(raw_bytes) > _MAX_ASSET_BYTES:
            raise ValueError("Ukuran PNG melebihi 8 MiB.")
        digest = hashlib.sha256(raw_bytes).hexdigest()
        if asset_record.get("sha256") and digest != asset_record["sha256"]:
            raise ValueError("Berkas berbeda dari aset contoh yang terverifikasi.")
        width, height, rgb_bytes, alpha_bytes = _decode_png(raw_bytes, preserve_alpha=True)
    except (OSError, ValueError, struct.error, zlib.error) as exc:
        raise DomainError(
            503,
            "asset_load_failed",
            f"Gagal memuat aset poster '{asset_record.get('asset_id', '')}': berkas gambar rusak ({exc}).",
        ) from exc

    return LoadedAsset(
        asset_id=str(asset_record["asset_id"]),
        title=str(asset_record.get("title") or asset_record["asset_id"]),
        mime_type="image/png",
        asset_source=asset_source,
        asset_license=asset_license,
        license_status=license_status,
        attribution_text=attribution_text,
        asset_provenance=dict(asset_record.get("asset_provenance") or {}),
        raw_bytes=raw_bytes,
        sha256=digest,
        width=width,
        height=height,
        rgb_bytes=rgb_bytes,
        alpha_bytes=alpha_bytes,
    )


_FONT_CANDIDATES_REGULAR = (
    "/usr/share/fonts/noto/NotoSans-Regular.ttf",
    "/usr/share/fonts/liberation/LiberationSans-Regular.ttf",
    "/usr/share/fonts/TTF/DejaVuSans.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
)
_FONT_CANDIDATES_BOLD = (
    "/usr/share/fonts/noto/NotoSans-Bold.ttf",
    "/usr/share/fonts/liberation/LiberationSans-Bold.ttf",
    "/usr/share/fonts/TTF/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
)


@lru_cache(maxsize=64)
def _load_poster_font(size: int, bold: bool = False) -> Any:
    from PIL import ImageFont

    candidates = _FONT_CANDIDATES_BOLD if bold else _FONT_CANDIDATES_REGULAR
    for path in candidates:
        if os.path.isfile(path):
            try:
                return ImageFont.truetype(path, size=size)
            except OSError:
                continue
    try:
        return ImageFont.load_default(size=size)
    except TypeError:
        return ImageFont.load_default()


def _text_width_px(text: str, font: Any) -> float:
    if hasattr(font, "getlength"):
        return float(font.getlength(text)) * 1.06
    bbox = font.getbbox(text)
    return float(bbox[2] - bbox[0]) * 1.06


def _wrap_text_px(text: str, *, max_width_px: int, font: Any) -> list[str]:
    clean = " ".join(_strip_ctrl(text).split())
    if not clean:
        return []
    lines: list[str] = []
    cur = ""
    for word in clean.split(" "):
        if not cur:
            candidate = word
        else:
            candidate = f"{cur} {word}"
        if _text_width_px(candidate, font) <= max_width_px:
            cur = candidate
            continue
        if cur:
            lines.append(cur)
            cur = ""
        # Break oversized single word only when it exceeds max_width_px alone
        while _text_width_px(word, font) > max_width_px and len(word) > 1:
            cut = max(1, len(word) - 1)
            while cut > 1 and _text_width_px(word[:cut] + "-", font) > max_width_px:
                cut -= 1
            lines.append(word[:cut] + "-")
            word = word[cut:]
        cur = word
    if cur:
        lines.append(cur)
    return lines


def _fit_text_block(
    text: str,
    *,
    max_width_px: int,
    base_font_size: int,
    min_font_size: int,
    max_lines: int,
    bold: bool = False,
) -> tuple[list[str], int]:
    """Wrap text into <= max_lines, stepping font size down before truncating."""
    clean = " ".join(_strip_ctrl(text).split())
    if not clean:
        return [], base_font_size
    for size in range(base_font_size, min_font_size - 1, -1):
        font = _load_poster_font(size, bold=bold)
        lines = _wrap_text_px(clean, max_width_px=max_width_px, font=font)
        if len(lines) <= max_lines:
            return lines, size
    font = _load_poster_font(min_font_size, bold=bold)
    lines = _wrap_text_px(clean, max_width_px=max_width_px, font=font)
    return lines[:max_lines], min_font_size


def _wrap_text(text: str, max_chars: int, max_lines: int) -> list[str]:
    clean = " ".join(_strip_ctrl(text).split())
    if not clean:
        return []
    words = clean.split(" ")
    lines: list[str] = []
    cur = ""
    for word in words:
        while len(word) > max_chars:
            if cur:
                lines.append(cur)
                cur = ""
                if len(lines) >= max_lines:
                    return lines[:max_lines]
            lines.append(word[: max_chars - 1] + "-")
            word = word[max_chars - 1 :]
            if len(lines) >= max_lines:
                return lines[:max_lines]
        if not cur:
            cur = word
        elif len(cur) + 1 + len(word) <= max_chars:
            cur = f"{cur} {word}"
        else:
            lines.append(cur)
            cur = word
            if len(lines) >= max_lines:
                break
    if cur and len(lines) < max_lines:
        lines.append(cur)
    if len(lines) > max_lines:
        lines = lines[:max_lines]
    return lines


def _ascii_norm(text: str) -> str:
    return (
        text.replace("—", "-")
        .replace("–", "-")
        .replace("•", "-")
        .replace("“", '"')
        .replace("”", '"')
        .replace("’", "'")
        .replace("‘", "'")
    )


def _fill_rect(buf: bytearray, w: int, h: int, x0: int, y0: int, rw: int, rh: int, rgb: tuple[int, int, int]) -> None:
    x_start = max(0, x0)
    y_start = max(0, y0)
    x_end = min(w, x0 + rw)
    y_end = min(h, y0 + rh)
    if x_end <= x_start or y_end <= y_start:
        return
    span = x_end - x_start
    row_bytes = bytes(rgb) * span
    stride = w * 3
    for y in range(y_start, y_end):
        off = y * stride + x_start * 3
        buf[off : off + span * 3] = row_bytes


def _stroke_rect(
    buf: bytearray, w: int, h: int, x0: int, y0: int, rw: int, rh: int, thickness: int, rgb: tuple[int, int, int]
) -> None:
    _fill_rect(buf, w, h, x0, y0, rw, thickness, rgb)
    _fill_rect(buf, w, h, x0, y0 + rh - thickness, rw, thickness, rgb)
    _fill_rect(buf, w, h, x0, y0, thickness, rh, rgb)
    _fill_rect(buf, w, h, x0 + rw - thickness, y0, thickness, rh, rgb)


def _draw_text_pil(
    buf: bytearray,
    w: int,
    h: int,
    x: int,
    y: int,
    text: str,
    font_size: int,
    rgb: tuple[int, int, int],
    *,
    bold: bool = False,
) -> None:
    """Render crisp Unicode text directly into an RGB byte buffer via Pillow FreeType."""
    clean = _strip_ctrl(text)
    if not clean:
        return
    from PIL import Image, ImageDraw

    img = Image.frombytes("RGB", (w, h), bytes(buf))
    draw = ImageDraw.Draw(img)
    draw.text((x, y), clean, fill=rgb, font=_load_poster_font(font_size, bold=bold))
    buf[:] = img.tobytes()


def _layer_text_bitmap(
    buf: bytearray,
    draft: dict[str, Any],
    name: str,
    x: int,
    y: int,
    lines: list[str],
    font_size: int,
    line_height: int,
    rgb: tuple[int, int, int],
    *,
    bold: bool = False,
) -> None:
    """Render crisp Unicode text layer supporting independent position & scale without edge halos."""
    if not lines:
        return
    layout = (draft.get("layer_layout") or {}).get(name)
    if not layout:
        for idx, line in enumerate(lines):
            _draw_text_pil(buf, 640, 800, x, y + idx * line_height, line, font_size, rgb, bold=bold)
        return
    from PIL import Image, ImageDraw

    alpha = Image.new("L", (640, 800), 0)
    draw = ImageDraw.Draw(alpha)
    font = _load_poster_font(font_size, bold=bold)
    for idx, line in enumerate(lines):
        draw.text((x, y + idx * line_height), _strip_ctrl(line), fill=255, font=font)
    bounds = alpha.getbbox()
    if not bounds:
        return
    alpha = alpha.crop(bounds)
    scale = layout["scale"] / 100
    size = (max(1, round(alpha.width * scale)), max(1, round(alpha.height * scale)))
    alpha = alpha.resize(size, Image.Resampling.BILINEAR)
    target = (
        round(layout["x"] * 6.4 + (bounds[0] - x) * scale),
        round(layout["y"] * 8 + (bounds[1] - y) * scale),
    )
    canvas = Image.frombytes("RGB", (640, 800), bytes(buf))
    solid = Image.new("RGB", size, rgb)
    canvas.paste(solid, target, alpha)
    buf[:] = canvas.tobytes()


def _draw_text_rgb(
    buf: bytearray,
    w: int,
    h: int,
    x: int,
    y: int,
    text: str,
    scale: int,
    rgb: tuple[int, int, int],
) -> None:
    clean = _ascii_norm(_strip_ctrl(text))
    cursor_x = x
    advance = 6 * scale
    col = bytes(rgb)
    stride = w * 3
    for ch in clean:
        glyph = _FONT_5X7.get(ch) or _FONT_5X7["?"]
        for row_idx, bits in enumerate(glyph):
            py_base = y + row_idx * scale
            if py_base + scale <= 0 or py_base >= h:
                continue
            for col_idx in range(5):
                if bits & (1 << (4 - col_idx)):
                    px_base = cursor_x + col_idx * scale
                    if px_base + scale <= 0 or px_base >= w:
                        continue
                    for sy in range(scale):
                        py = py_base + sy
                        if 0 <= py < h:
                            for sx in range(scale):
                                px = px_base + sx
                                if 0 <= px < w:
                                    off = py * stride + px * 3
                                    buf[off : off + 3] = col
        cursor_x += advance


def _blit_scaled_rgb(
    dst: bytearray,
    dst_w: int,
    dst_h: int,
    dst_x: int,
    dst_y: int,
    target_w: int,
    target_h: int,
    src_rgb: bytes,
    src_w: int,
    src_h: int,
) -> None:
    dst_stride = dst_w * 3
    src_stride = src_w * 3
    for ty in range(target_h):
        py = dst_y + ty
        if not (0 <= py < dst_h):
            continue
        sy = (ty * src_h) // target_h
        src_row = sy * src_stride
        dst_row = py * dst_stride
        for tx in range(target_w):
            px = dst_x + tx
            if not (0 <= px < dst_w):
                continue
            sx = (tx * src_w) // target_w
            s_off = src_row + sx * 3
            d_off = dst_row + px * 3
            dst[d_off : d_off + 3] = src_rgb[s_off : s_off + 3]


def automatic_poster_direction(asset: LoadedAsset, *, has_price: bool, has_cta: bool) -> str:
    """Derive a muted backdrop palette from the snapshot without transmitting it."""
    import colorsys
    from collections import Counter
    from PIL import Image

    image = Image.frombytes("RGB", (asset.width, asset.height), asset.rgb_bytes)
    if asset.alpha_bytes is not None:
        image.putalpha(Image.frombytes("L", (asset.width, asset.height), asset.alpha_bytes))
        surface = Image.new("RGB", image.size, "white")
        surface.paste(image, mask=image.getchannel("A"))
        image = surface
    sample = image.resize((24, 24), Image.Resampling.BOX)
    hues: Counter[int] = Counter()
    for red, green, blue in sample.get_flattened_data():
        hue, saturation, brightness = colorsys.rgb_to_hsv(red / 255, green / 255, blue / 255)
        if saturation >= 0.28 and 0.18 <= brightness <= 0.95:
            hues[int(hue * 12) % 12] += 1
    dominant, count = max(hues.items(), key=lambda item: (item[1], -item[0]), default=(0, 0))
    if count >= 24:
        opposite = ((dominant + 0.5) / 12 + 0.5) % 1
        red, green, blue = (round(value * 255) for value in colorsys.hsv_to_rgb(opposite, 0.20, 0.86))
        palette = f"Use a muted complementary palette around #{red:02X}{green:02X}{blue:02X}"
    else:
        palette = "Use a neutral ivory and soft stone palette"
    composition = "Keep the lower edge calm for a separate offer and call-to-action" if has_price or has_cta else "Use soft falloff and a subtle surface for a product showcase"
    return f"{palette}. {composition}. Keep the center clear for the original product photo."


def _poster_photo_box(draft: dict[str, Any], asset: LoadedAsset, x: int, y: int, w: int, h: int) -> tuple[int, int, int, int]:
    layout = draft.get("photo_layout") or {"position": "center", "scale": 100}
    scale = min(w / asset.width, h / asset.height) * layout["scale"] / 100
    width = max(1, round(asset.width * scale))
    height = max(1, round(asset.height * scale))
    if layout["position"] == "free":
        offset_x = round((w - width) * layout["x"] / 100)
        offset_y = round((h - height) * layout["y"] / 100)
    else:
        offset_x = {"left": 0, "center": (w - width) // 2, "right": w - width}[layout["position"]]
        offset_y = (h - height) // 2
    return x + offset_x, y + offset_y, width, height


def _layer_box_px(
    draft: dict[str, Any],
    name: str,
    default_w: int,
    default_h: int,
    *,
    min_w: int = 120,
    max_w: int = 560,
    min_h: int = 36,
    max_h: int = 520,
) -> tuple[int, int]:
    layout = (draft.get("layer_layout") or {}).get(name) or {}
    w = max(min_w, min(max_w, round(640 * layout["width"] / 100))) if "width" in layout else default_w
    h = max(min_h, min(max_h, round(800 * layout["height"] / 100))) if "height" in layout else default_h
    return w, h


def _layer_svg(draft: dict[str, Any], name: str, x: int, y: int, markup: str) -> str:
    layout = (draft.get("layer_layout") or {}).get(name)
    if not layout:
        return markup
    target_x, target_y = layout["x"] * 6.4, layout["y"] * 8
    scale = layout["scale"] / 100
    return f'<g transform="translate({target_x:g} {target_y:g}) scale({scale:g}) translate({-x} {-y})">{markup}</g>'


def _layer_bitmap(buf: bytearray, draft: dict[str, Any], name: str, x: int, y: int, painter: Any,
                  opaque_bounds: tuple[int, int, int, int] | None = None) -> None:
    """Render a movable opaque layer on a mask, retaining exact default output."""
    layout = (draft.get("layer_layout") or {}).get(name)
    if not layout:
        painter(buf)
        return
    from PIL import Image, ImageChops

    source = bytearray(640 * 800 * 3)
    painter(source)
    layer = Image.frombytes("RGB", (640, 800), bytes(source))
    red, green, blue = layer.split()
    mask = ImageChops.lighter(ImageChops.lighter(red, green), blue).point(lambda value: 255 if value else 0)
    if opaque_bounds:
        from PIL import ImageDraw
        ImageDraw.Draw(mask).rectangle(opaque_bounds, fill=255)
    bounds = mask.getbbox()
    if not bounds:
        return
    layer, mask = layer.crop(bounds), mask.crop(bounds)
    scale = layout["scale"] / 100
    size = (max(1, round(layer.width * scale)), max(1, round(layer.height * scale)))
    layer = layer.resize(size, Image.Resampling.NEAREST)
    mask = mask.resize(size, Image.Resampling.NEAREST)
    target = (round(layout["x"] * 6.4 + (bounds[0] - x) * scale),
              round(layout["y"] * 8 + (bounds[1] - y) * scale))
    image = Image.frombytes("RGB", (640, 800), bytes(buf))
    image.paste(layer, target, mask)
    buf[:] = image.tobytes()


def render_poster_svg(draft: dict[str, Any], loaded_asset: LoadedAsset, workspace_name: str, *, background: LoadedAsset | None = None) -> bytes:
    """Render deterministic SVG poster embedding the verified asset and draft revision metadata."""
    version = int(draft["version"])
    rev_hash = str(draft["revision_hash"])
    short_hash = rev_hash[:12]
    b64_png = base64.b64encode(loaded_asset.raw_bytes).decode("ascii")
    photo_x, photo_y, photo_w, photo_h = (
        _poster_photo_box(draft, loaded_asset, 56, 278, 528, 236)
        if draft.get("photo_layout") or (draft.get("layer_layout") or {}).get("photo") else (56, 278, 528, 236)
    )
    if (draft.get("layer_layout") or {}).get("photo") and any(
        k in (draft["layer_layout"]["photo"] or {}) for k in ("width", "height")
    ):
        photo_w, photo_h = _layer_box_px(draft, "photo", photo_w, photo_h, min_w=120, max_w=580, min_h=80, max_h=480)

    backdrop = ""
    if background:
        bg_w, bg_h = _layer_box_px(draft, "background", 556, 256, min_w=128, max_w=600, min_h=80, max_h=520)
        encoded = base64.b64encode(background.raw_bytes).decode("ascii")
        backdrop = f'<image x="42" y="268" width="{bg_w}" height="{bg_h}" preserveAspectRatio="xMidYMid slice" href="data:image/png;base64,{encoded}"/>'
        backdrop = _layer_svg(draft, "background", 42, 268, backdrop)

    ws_lines, ws_size = _fit_text_block(workspace_name, max_width_px=422, base_font_size=18, min_font_size=12, max_lines=1, bold=True)
    ws_text = ws_lines[0] if ws_lines else ""
    title_max_w, _ = _layer_box_px(draft, "title", 560, 66, min_w=140, max_w=560)
    title_lines, title_size = _fit_text_block(draft["title"], max_width_px=title_max_w, base_font_size=28, min_font_size=16, max_lines=2, bold=True)
    title_step = round(title_size * 1.24)
    headline_max_w, _ = _layer_box_px(draft, "headline", 560, 52, min_w=140, max_w=560)
    headline_lines, headline_size = _fit_text_block(draft["headline"], max_width_px=headline_max_w, base_font_size=18, min_font_size=12, max_lines=2, bold=True)
    headline_step = round(headline_size * 1.3)
    caption_max_w, _ = _layer_box_px(draft, "caption", 560, 96, min_w=140, max_w=560)
    caption_lines, caption_size = _fit_text_block(
        draft.get("caption") or "Draft promo siap ditinjau sebelum publikasi manual.",
        max_width_px=caption_max_w,
        base_font_size=15,
        min_font_size=11,
        max_lines=4,
        bold=False,
    )
    caption_step = round(caption_size * 1.38)
    price_label = (draft.get("price_label") or "").strip()
    cta_text = (draft.get("cta_text") or "").strip()

    title_tspans = "".join(
        f'<tspan x="40" dy="{"0" if idx == 0 else title_step}">{_xml_text(line)}</tspan>'
        for idx, line in enumerate(title_lines)
    )
    headline_tspans = "".join(
        f'<tspan x="40" dy="{"0" if idx == 0 else headline_step}">{_xml_text(line)}</tspan>'
        for idx, line in enumerate(headline_lines)
    )
    caption_tspans = "".join(
        f'<tspan x="40" dy="{"0" if idx == 0 else caption_step}">{_xml_text(line)}</tspan>'
        for idx, line in enumerate(caption_lines)
    )

    price_block = ""
    if price_label:
        price_w, price_h = _layer_box_px(draft, "price", 248, 44, min_w=120, max_w=560, min_h=36, max_h=140)
        price_lines, price_size = _fit_text_block(price_label, max_width_px=max(80, price_w - 28), base_font_size=20, min_font_size=11, max_lines=2, bold=True)
        if len(price_lines) > 1 and price_size > 14:
            price_size = 14
        price_step = round(price_size * 1.15)
        price_y = 562 if len(price_lines) == 1 else 553
        price_tspans = "".join(
            f'<tspan x="56" dy="{"0" if idx == 0 else price_step}">{_xml_text(line)}</tspan>'
            for idx, line in enumerate(price_lines)
        )
        price_block = (
            f'<rect x="40" y="536" width="{price_w}" height="{price_h}" rx="10" fill="#EFF6FF" stroke="#BFDBFE"/>'
            f'<text x="56" y="{price_y}" font-family="system-ui, sans-serif" font-size="{price_size}" font-weight="700" fill="#142B52">{price_tspans}</text>'
        )
    cta_block = ""
    if cta_text:
        cta_x = 304 if price_label else 40
        default_cta_w = 296 if price_label else 560
        cta_w, cta_h = _layer_box_px(draft, "cta", default_cta_w, 44, min_w=120, max_w=560, min_h=36, max_h=140)
        cta_lines, cta_size = _fit_text_block(cta_text, max_width_px=max(80, cta_w - 32), base_font_size=16, min_font_size=11, max_lines=2, bold=True)
        if len(cta_lines) > 1 and cta_size > 14:
            cta_size = 14
        cta_step = round(cta_size * 1.15)
        cta_y = 562 if len(cta_lines) == 1 else 553
        cta_tspans = "".join(
            f'<tspan x="{cta_x + 16}" dy="{"0" if idx == 0 else cta_step}">{_xml_text(line)}</tspan>'
            for idx, line in enumerate(cta_lines)
        )
        cta_block = (
            f'<rect x="{cta_x}" y="536" width="{cta_w}" height="{cta_h}" rx="10" fill="#2563EB"/>'
            f'<text x="{cta_x + 16}" y="{cta_y}" font-family="system-ui, sans-serif" font-size="{cta_size}" font-weight="700" fill="#FFFFFF">{cta_tspans}</text>'
        )
    attr_lines, attr_size = _fit_text_block(
        f"Atribusi: {loaded_asset.attribution_text}",
        max_width_px=560,
        base_font_size=11,
        min_font_size=9,
        max_lines=1,
        bold=False,
    )
    attr_text = attr_lines[0] if attr_lines else ""

    svg = f"""<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="640" height="800" viewBox="0 0 640 800" role="img" aria-label="{_xml_text(draft['title'])}">
  <metadata>
    <marketstudio:poster xmlns:marketstudio="https://marketstudio.local/ns/poster"
      draft_id="{_xml_text(draft['draft_id'])}"
      workspace_id="{_xml_text(draft['workspace_id'])}"
      version="{version}"
      revision_hash="{_xml_text(rev_hash)}"
      status="draft"
      asset_id="{_xml_text(loaded_asset.asset_id)}"
      asset_source="{_xml_text(loaded_asset.asset_source)}"
      asset_license="{_xml_text(loaded_asset.asset_license)}"
      asset_sha256="{_xml_text(loaded_asset.sha256)}" />
  </metadata>
  <rect width="640" height="800" fill="#F7F8FA"/>
  <rect x="20" y="20" width="600" height="760" rx="16" fill="#FFFFFF" stroke="#E2E6EC" stroke-width="2"/>
  <rect x="20" y="20" width="600" height="76" rx="16" fill="#142B52"/>
  <rect x="20" y="72" width="600" height="24" fill="#142B52"/>
  <text x="40" y="54" font-family="system-ui, sans-serif" font-size="{ws_size}" font-weight="700" fill="#FFFFFF">{_xml_text(ws_text)}</text>
  <text x="40" y="78" font-family="system-ui, sans-serif" font-size="11.5" fill="#BFDBFE">MarketStudio Creative Studio · DRAFT (Tidak Publish)</text>
  <rect x="478" y="38" width="122" height="32" rx="16" fill="#2563EB"/>
  <text x="539" y="59" text-anchor="middle" font-family="system-ui, sans-serif" font-size="13" font-weight="700" fill="#FFFFFF">DRAFT v{version}</text>
  <rect x="40" y="266" width="560" height="260" rx="12" fill="#F8FAFC" stroke="#CBD5E1" stroke-width="1.5"/>
  {backdrop + chr(10) + "  " if backdrop else ""}{_layer_svg(draft, 'photo', photo_x, photo_y, f'<image x="{photo_x}" y="{photo_y}" width="{photo_w}" height="{photo_h}" preserveAspectRatio="xMidYMid meet" href="data:image/png;base64,{b64_png}"/>')}
  {_layer_svg(draft, 'title', 40, 118, f'<text x="40" y="138" font-family="system-ui, sans-serif" font-size="{title_size}" font-weight="800" fill="#142B52">{title_tspans}</text>')}
  {_layer_svg(draft, 'headline', 40, 192, f'<text x="40" y="212" font-family="system-ui, sans-serif" font-size="{headline_size}" font-weight="600" fill="#2563EB">{headline_tspans}</text>')}
  {_layer_svg(draft, 'price', 40, 536, price_block)}
  {_layer_svg(draft, 'cta', 304 if price_label else 40, 536, cta_block)}
  {_layer_svg(draft, 'caption', 40, 602, f'<text x="40" y="622" font-family="system-ui, sans-serif" font-size="{caption_size}" fill="#172033">{caption_tspans}</text>')}
  <rect x="20" y="704" width="600" height="76" rx="16" fill="#F1F5F9"/>
  <rect x="20" y="704" width="600" height="20" fill="#F1F5F9"/>
  <line x1="20" y1="704" x2="620" y2="704" stroke="#E2E6EC" stroke-width="1.5"/>
  <text x="40" y="730" font-family="system-ui, sans-serif" font-size="12" font-weight="700" fill="#142B52">Sumber Aset: {_xml_text(loaded_asset.asset_source)} · Lisensi: {_xml_text(loaded_asset.asset_license)} ({_xml_text(loaded_asset.license_status)})</text>
  <text x="40" y="750" font-family="system-ui, sans-serif" font-size="{attr_size}" fill="#475569">{_xml_text(attr_text)}</text>
  <text x="40" y="768" font-family="ui-monospace, monospace" font-size="11" fill="#526077">Draft {_xml_text(draft['draft_id'])} · v{version} · rev {short_hash} · status=draft (no publish)</text>

</svg>"""
    return svg.encode("utf-8")


def render_poster_png(draft: dict[str, Any], loaded_asset: LoadedAsset, workspace_name: str, *, background: LoadedAsset | None = None) -> bytes:
    """Render deterministic 640x800 PNG poster with verified asset image and tEXt provenance."""
    w, h = 640, 800
    buf = bytearray(bytes((247, 248, 250)) * (w * h))

    # Card & header/footer chrome
    _fill_rect(buf, w, h, 20, 20, 600, 760, (255, 255, 255))
    _stroke_rect(buf, w, h, 20, 20, 600, 760, 2, (226, 230, 236))
    _fill_rect(buf, w, h, 20, 20, 600, 76, (20, 43, 82))

    # Version badge in header
    version = int(draft["version"])
    rev_hash = str(draft["revision_hash"])
    _fill_rect(buf, w, h, 478, 38, 122, 32, (37, 99, 235))
    _draw_text_pil(buf, w, h, 509, 46, f"DRAFT v{version}", 13, (255, 255, 255), bold=True)

    # Header workspace title & draft-only subtitle (aligned wrap parity with SVG)
    ws_lines, ws_size = _fit_text_block(workspace_name, max_width_px=422, base_font_size=18, min_font_size=12, max_lines=1, bold=True)
    if ws_lines:
        _draw_text_pil(buf, w, h, 40, 34, ws_lines[0], ws_size, (255, 255, 255), bold=True)
    _draw_text_pil(buf, w, h, 40, 62, "MarketStudio Creative Studio · DRAFT (Tidak Publish)", 11, (191, 219, 254))

    # Title & headline (same _fit_text_block wrapping & width as SVG)
    title_max_w, _ = _layer_box_px(draft, "title", 560, 66, min_w=140, max_w=560)
    title_lines, title_size = _fit_text_block(draft["title"], max_width_px=title_max_w, base_font_size=28, min_font_size=16, max_lines=2, bold=True)
    title_step = round(title_size * 1.24)
    headline_max_w, _ = _layer_box_px(draft, "headline", 560, 52, min_w=140, max_w=560)
    headline_lines, headline_size = _fit_text_block(draft["headline"], max_width_px=headline_max_w, base_font_size=18, min_font_size=12, max_lines=2, bold=True)
    headline_step = round(headline_size * 1.3)

    # Image frame & composited verified RGB asset
    _fill_rect(buf, w, h, 40, 258, 560, 260, (248, 250, 252))
    _stroke_rect(buf, w, h, 40, 258, 560, 260, 2, (203, 213, 225))
    if background:
        from PIL import Image, ImageOps

        bg_w, bg_h = _layer_box_px(draft, "background", 556, 256, min_w=128, max_w=600, min_h=80, max_h=520)
        backdrop = Image.frombytes("RGB", (background.width, background.height), background.rgb_bytes)
        cropped = ImageOps.fit(backdrop, (bg_w, bg_h), Image.Resampling.LANCZOS)
        _layer_bitmap(buf, draft, "background", 42, 260,
                      lambda target: _blit_scaled_rgb(target, w, h, 42, 260, bg_w, bg_h, cropped.tobytes(), bg_w, bg_h),
                      (42, 260, min(639, 42 + bg_w - 1), min(799, 260 + bg_h - 1)))
    photo_frame = (56, 278, 528, 236) if (draft.get("layer_layout") or {}).get("photo") else (52, 270, 536, 236)
    draw_x, draw_y, draw_w, draw_h = _poster_photo_box(draft, loaded_asset, *photo_frame)
    if (draft.get("layer_layout") or {}).get("photo") and any(
        k in (draft["layer_layout"]["photo"] or {}) for k in ("width", "height")
    ):
        draw_w, draw_h = _layer_box_px(draft, "photo", draw_w, draw_h, min_w=120, max_w=580, min_h=80, max_h=480)
    if loaded_asset.alpha_bytes is not None:
        from PIL import Image
        layout = (draft.get("layer_layout") or {}).get("photo")
        if layout:
            scale = layout["scale"] / 100
            draw_x, draw_y = round(layout["x"] * 6.4), round(layout["y"] * 8)
            draw_w, draw_h = max(1, round(draw_w * scale)), max(1, round(draw_h * scale))
        product = Image.frombytes("RGB", (loaded_asset.width, loaded_asset.height), loaded_asset.rgb_bytes)
        alpha = Image.frombytes("L", (loaded_asset.width, loaded_asset.height), loaded_asset.alpha_bytes)
        product = product.resize((draw_w, draw_h), Image.Resampling.NEAREST)
        alpha = alpha.resize((draw_w, draw_h), Image.Resampling.NEAREST)
        canvas = Image.frombytes("RGB", (w, h), bytes(buf))
        canvas.paste(product, (draw_x, draw_y), alpha)
        buf[:] = canvas.tobytes()
    else:
        _layer_bitmap(buf, draft, "photo", draw_x, draw_y,
                      lambda target: _blit_scaled_rgb(target, w, h, draw_x, draw_y, draw_w, draw_h,
                                                      loaded_asset.rgb_bytes, loaded_asset.width, loaded_asset.height),
                      (draw_x, draw_y, draw_x + draw_w - 1, draw_y + draw_h - 1))

    # Price badge and CTA pill (same _fit_text_block wrapping & Unicode rendering as SVG)
    price_label = (draft.get("price_label") or "").strip()
    cta_text = (draft.get("cta_text") or "").strip()
    if price_label:
        price_w, price_h = _layer_box_px(draft, "price", 248, 44, min_w=120, max_w=560, min_h=36, max_h=140)
        price_lines, price_size = _fit_text_block(price_label, max_width_px=max(80, price_w - 28), base_font_size=20, min_font_size=11, max_lines=2, bold=True)
        if len(price_lines) > 1 and price_size > 14:
            price_size = 14
        price_step = round(price_size * 1.15)
        price_top = 546 if len(price_lines) == 1 else 540
        def draw_price(target: bytearray) -> None:
            _fill_rect(target, w, h, 40, 536, price_w, price_h, (239, 246, 255))
            _stroke_rect(target, w, h, 40, 536, price_w, price_h, 1, (191, 219, 254))
            for idx, line in enumerate(price_lines):
                _draw_text_pil(target, w, h, 56, price_top + idx * price_step, line, price_size, (20, 43, 82), bold=True)
    if cta_text:
        cta_x = 304 if price_label else 40
        default_cta_w = 296 if price_label else 560
        cta_w, cta_h = _layer_box_px(draft, "cta", default_cta_w, 44, min_w=120, max_w=560, min_h=36, max_h=140)
        cta_lines, cta_size = _fit_text_block(cta_text, max_width_px=max(80, cta_w - 32), base_font_size=16, min_font_size=11, max_lines=2, bold=True)
        if len(cta_lines) > 1 and cta_size > 14:
            cta_size = 14
        cta_step = round(cta_size * 1.15)
        cta_top = 548 if len(cta_lines) == 1 else 540
        def draw_cta(target: bytearray) -> None:
            _fill_rect(target, w, h, cta_x, 536, cta_w, cta_h, (37, 99, 235))
            for idx, line in enumerate(cta_lines):
                _draw_text_pil(target, w, h, cta_x + 16, cta_top + idx * cta_step, line, cta_size, (255, 255, 255), bold=True)

    # Caption lines (same _fit_text_block wrapping & width as SVG)
    caption_max_w, _ = _layer_box_px(draft, "caption", 560, 96, min_w=140, max_w=560)
    caption_lines, caption_size = _fit_text_block(
        draft.get("caption") or "Draft promo siap ditinjau sebelum publikasi manual.",
        max_width_px=caption_max_w,
        base_font_size=15,
        min_font_size=11,
        max_lines=4,
        bold=False,
    )
    caption_step = round(caption_size * 1.38)

    # Editable text remains above the image and background at any position.
    _layer_text_bitmap(buf, draft, "title", 40, 114, title_lines, title_size, title_step, (20, 43, 82), bold=True)
    _layer_text_bitmap(buf, draft, "headline", 40, 190, headline_lines, headline_size, headline_step, (37, 99, 235), bold=True)
    if price_label:
        _layer_bitmap(buf, draft, "price", 40, 536, draw_price, (40, 536, min(639, 40 + price_w - 1), min(799, 536 + price_h - 1)))
    if cta_text:
        _layer_bitmap(buf, draft, "cta", cta_x, 536, draw_cta, (cta_x, 536, min(639, cta_x + cta_w - 1), min(799, 536 + cta_h - 1)))
    _layer_text_bitmap(buf, draft, "caption", 40, 600, caption_lines, caption_size, caption_step, (23, 32, 51), bold=False)

    # Footer with asset attribution & draft version lock info
    attr_lines, attr_size = _fit_text_block(
        f"Atribusi: {loaded_asset.attribution_text}",
        max_width_px=560,
        base_font_size=11,
        min_font_size=9,
        max_lines=1,
        bold=False,
    )
    _fill_rect(buf, w, h, 20, 704, 600, 76, (241, 245, 249))
    _fill_rect(buf, w, h, 20, 704, 600, 2, (226, 230, 236))
    _draw_text_pil(
        buf,
        w,
        h,
        40,
        716,
        f"Sumber Aset: {loaded_asset.asset_source} · Lisensi: {loaded_asset.asset_license} ({loaded_asset.license_status})",
        11,
        (20, 43, 82),
        bold=True,
    )
    if attr_lines:
        _draw_text_pil(buf, w, h, 40, 736, attr_lines[0], attr_size, (71, 85, 105))
    _draw_text_pil(
        buf,
        w,
        h,
        40,
        754,
        f"Draft {draft['draft_id']} · v{version} · rev {rev_hash[:12]} · status=draft (no publish)",
        10,
        (82, 96, 119),
    )


    text_chunks = {
        "Title": str(draft["title"]),
        "Software": "MarketStudio Creative Studio Baseline",
        "DraftId": str(draft["draft_id"]),
        "DraftVersion": str(version),
        "DraftRevisionHash": rev_hash,
        "DraftStatus": "draft",
        "AssetId": loaded_asset.asset_id,
        "AssetSource": loaded_asset.asset_source,
        "AssetLicense": loaded_asset.asset_license,
        "AssetAttribution": loaded_asset.attribution_text,
        "AssetSha256": loaded_asset.sha256,
    }
    return encode_png_rgb(w, h, bytes(buf), text_chunks=text_chunks)


def render_poster_artifact(
    draft: dict[str, Any],
    loaded_asset: LoadedAsset,
    workspace_name: str,
    fmt: str,
    *,
    background: LoadedAsset | None = None,
) -> tuple[bytes, str, str, str]:
    """Render poster bytes in requested format ('svg' or 'png') and compute SHA-256."""
    norm_fmt = fmt.lower().strip()
    if norm_fmt == "svg":
        content = render_poster_svg(draft, loaded_asset, workspace_name, background=background)
        content_type = "image/svg+xml; charset=utf-8"
        ext = "svg"
    elif norm_fmt == "png":
        content = render_poster_png(draft, loaded_asset, workspace_name, background=background)
        content_type = "image/png"
        ext = "png"
    else:
        raise DomainError(422, "unsupported_export_format", f"Format '{fmt}' tidak didukung.")

    filename = _safe_filename(f"marketstudio-poster-{draft['draft_id']}-v{int(draft['version'])}.{ext}")
    sha256_hex = hashlib.sha256(content).hexdigest()
    return content, content_type, filename, sha256_hex

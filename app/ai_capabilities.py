"""Registry kemampuan AI: capability -> layanan, modalitas, dan rantai fallback terbatas."""

from __future__ import annotations

import os
from dataclasses import dataclass

MAX_MODEL_CHARS = 128
MAX_FALLBACK_MODELS = 2


@dataclass(frozen=True)
class Capability:
    name: str
    service: str          # baris ai_provider_configs: 'message' atau 'generative'
    modality: str         # 'text', 'image', 'vision'
    fallback_env: str | None = None
    supported: bool = True


CAPABILITIES: dict[str, Capability] = {
    "chat": Capability("chat", "message", "text", "NINE_ROUTER_CHAT_FALLBACK_MODELS"),
    "caption": Capability("caption", "message", "text"),
    "review": Capability("review", "message", "text"),
    "poster": Capability("poster", "generative", "image"),
    "vision": Capability("vision", "message", "vision"),
}


def valid_model_id(raw: object) -> str:
    """Trim and reject empty, overlong, or control-character model IDs."""
    model = str(raw or "").strip()
    if not model or len(model) > MAX_MODEL_CHARS or any(ord(ch) < 32 for ch in model):
        return ""
    return model


def fallback_models(capability: str, primary: str) -> tuple[str, ...]:
    """Return the bounded fallback chain for a capability, excluding the primary model."""
    spec = CAPABILITIES.get(capability)
    if spec is None or not spec.supported or not spec.fallback_env:
        return ()
    chain: list[str] = []
    for part in (os.environ.get(spec.fallback_env) or "").split(","):
        model = valid_model_id(part)
        if not model or model == primary or model in chain:
            continue
        chain.append(model)
        if len(chain) >= MAX_FALLBACK_MODELS:
            break
    return tuple(chain)


def capability_view() -> list[dict[str, object]]:
    """No-secret capability summary for admin/model endpoints."""
    return [
        {"capability": spec.name, "service": spec.service, "modality": spec.modality, "supported": spec.supported}
        for spec in CAPABILITIES.values()
    ]

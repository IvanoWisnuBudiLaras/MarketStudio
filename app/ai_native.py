"""Translate native provider wire formats at the existing chat transport boundary."""

import json
from uuid import uuid4
from urllib.parse import quote, urlsplit

from app.domain import DomainError


def chat_endpoint(base: str, provider: str) -> str:
    if provider == "anthropic":
        return base if base.endswith("/v1/messages") else base + ("/messages" if base.endswith("/v1") else "/v1/messages")
    if provider == "gemini_native":
        return (base if base.endswith("/v1beta") else base + "/v1beta") + "/models"
    for suffix in ("/v1/chat/completions", "/v1/images/generations", "/v1"):
        if base.endswith(suffix):
            base = base[:-len(suffix)]
            break
    return base + "/v1/chat/completions"


def chat_protocol(url: str) -> str:
    path = urlsplit(url).path
    if path.endswith("/v1/messages"):
        return "anthropic"
    if path.endswith("/v1beta/models"):
        return "gemini_native"
    return "openai_compatible"


def native_chat_request(url, key, body, headers):
    protocol = chat_protocol(url)
    if protocol == "openai_compatible":
        return url, body, headers
    if not key:
        raise DomainError(503, "chat_provider_unconfigured", "Kredensial provider chat belum dikonfigurasi.")
    headers = {k: v for k, v in headers.items() if k != "Authorization"}
    system = "\n".join(message["content"] for message in body["messages"] if message["role"] == "system")
    functions = [tool["function"] for tool in body.get("tools", [])]
    messages = []
    tool_names = {}
    for message in body["messages"]:
        role, content = message["role"], message.get("content") or ""
        if role == "system":
            continue
        if role == "tool":
            ref = message["tool_call_id"]
            if protocol == "anthropic":
                parts = [{"type": "tool_result", "tool_use_id": ref, "content": content}]
            else:
                parts = [{"functionResponse": {"name": tool_names[ref], "response": {"result": content}}}]
            role = "user"
        else:
            parts = []
            content_blocks = content if isinstance(content, list) else [{"type": "text", "text": content}]
            for block in content_blocks:
                if block["type"] == "text":
                    if block["text"]:
                        parts.append(block if protocol == "anthropic" else {"text": block["text"]})
                elif block["type"] == "image_url":
                    prefix, encoded = block["image_url"]["url"].split(",", 1)
                    mime = prefix.removeprefix("data:").removesuffix(";base64")
                    if protocol == "anthropic":
                        parts.append({"type": "image", "source": {"type": "base64", "media_type": mime, "data": encoded}})
                    else:
                        parts.append({"inlineData": {"mimeType": mime, "data": encoded}})
            for call in message.get("tool_calls", []):
                call_id, function = call["id"], call["function"]
                tool_names[call_id] = function["name"]
                try:
                    arguments = json.loads(function["arguments"])
                except ValueError:
                    arguments = {}
                if not isinstance(arguments, dict):
                    arguments = {}
                if protocol == "anthropic":
                    parts.append({"type": "tool_use", "id": call_id, "name": function["name"], "input": arguments})
                else:
                    parts.append({
                        "functionCall": {"name": function["name"], "args": arguments},
                        **({"thoughtSignature": call["thoughtSignature"]} if "thoughtSignature" in call else {}),
                    })
        role = "model" if role == "assistant" and protocol == "gemini_native" else role
        field = "content" if protocol == "anthropic" else "parts"
        if messages and messages[-1]["role"] == role:
            messages[-1][field].extend(parts)
        else:
            messages.append({"role": role, field: parts})
    if protocol == "anthropic":
        return url, {
            "model": body["model"], "system": system, "messages": messages,
            "temperature": body["temperature"], "max_tokens": body["max_tokens"], "stream": body["stream"],
            **({"tools": [{"name": f["name"], "description": f["description"], "input_schema": f["parameters"]}
                          for f in functions]} if functions else {}),
        }, {**headers, "x-api-key": key, "anthropic-version": "2023-06-01"}
    model = str(body["model"]).removeprefix("models/")
    if not model or "/" in model:
        raise DomainError(503, "chat_provider_unconfigured", "Model Gemini native tidak valid.")
    method = "streamGenerateContent?alt=sse" if body["stream"] else "generateContent"
    return f"{url}/{quote(model, safe='')}:{method}", {
        "systemInstruction": {"parts": [{"text": system}]}, "contents": messages,
        "generationConfig": {"temperature": body["temperature"], "maxOutputTokens": body["max_tokens"]},
        **({"tools": [{"functionDeclarations": functions}]} if functions else {}),
    }, {**headers, "x-goog-api-key": key}


def native_response(payload, protocol, *, stream=False, state=None):
    try:
        if not isinstance(payload, dict):
            raise ValueError
        return _translate_response(payload, protocol, stream=stream, state=state)
    except (AttributeError, KeyError, TypeError, ValueError):
        raise DomainError(502, "chat_output_invalid", "Format respons provider chat tidak valid.") from None


def _translate_response(payload, protocol, *, stream=False, state=None):
    if protocol == "openai_compatible" or payload.get("error"):
        return payload
    state = {} if state is None else state
    text = ""
    tools = []
    reason = None
    usage = {}
    if protocol == "anthropic":
        if stream:
            event = payload.get("type")
            delta = payload.get("delta", {})
            block = payload.get("content_block", {})
            index = payload.get("index", 0)
            if event == "content_block_start" and block.get("type") == "tool_use":
                tools.append({"index": index, "id": block["id"], "function": {"name": block["name"], "arguments": ""}})
            if event == "content_block_delta":
                text = delta.get("text", "")
                if delta.get("type") == "input_json_delta":
                    tools.append({"index": index, "function": {"arguments": delta.get("partial_json", "")}})
            reason = delta.get("stop_reason")
            usage = payload.get("usage") or payload.get("message", {}).get("usage") or {}
        else:
            for block in payload.get("content", []):
                if block.get("type") == "text":
                    text += block.get("text", "")
                elif block.get("type") == "tool_use":
                    tools.append({"id": block["id"], "function": {"name": block["name"], "arguments": json.dumps(block["input"])}})
            reason = payload.get("stop_reason")
            usage = payload.get("usage", {})
        for key in ("input_tokens", "output_tokens"):
            if type(usage.get(key)) is int:
                state[key] = usage[key]
        tokens = sum(state.values()) if state else None
    else:
        candidates = payload.get("candidates") or []
        candidate = candidates[0] if candidates else {}
        reason = candidate.get("finishReason")
        for part in candidate.get("content", {}).get("parts", []):
            if not part.get("thought"):
                text += part.get("text", "")
            if "functionCall" in part:
                call = part["functionCall"]
                index = state.get("tool_index", 0)
                state["tool_index"] = index + 1
                tools.append({
                    "index": index,
                    "id": "gemini_" + uuid4().hex,
                    "function": {"name": call["name"], "arguments": json.dumps(call.get("args", {}))},
                    **({"thoughtSignature": part["thoughtSignature"]} if isinstance(part.get("thoughtSignature"), str) else {}),
                })
        tokens = payload.get("usageMetadata", {}).get("totalTokenCount")
    if not stream and not (text or tools or reason):
        raise DomainError(502, "chat_output_invalid", "Provider tidak mengembalikan konten chat.")
    return {"choices": [{("delta" if stream else "message"): {"content": text, "tool_calls": tools},
                         "finish_reason": reason}],
            **({"usage": {"total_tokens": tokens}} if tokens is not None else {})}

import os
import json
import tempfile
import threading
import unittest
import socket
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch

from cryptography.fernet import Fernet

from app.db import init_db
from app.domain import DomainError
from app.service import BaselineService
from app import ai_config


class AIConfigTest(unittest.TestCase):
    def setUp(self) -> None:
        self.credential_key = Fernet.generate_key().decode()
        self.enterContext(patch.dict(os.environ, MARKETSTUDIO_AI_CONFIG_KEYS=self.credential_key))
        self._tmp = tempfile.TemporaryDirectory()
        path = str(Path(self._tmp.name) / "ai.sqlite")
        init_db(db_path=path)
        self.service = BaselineService(path)
        ai_config._CACHE.clear()
        ai_config._CAPABILITY_CACHE.clear()
        self.addCleanup(self._tmp.cleanup)
        self.addCleanup(ai_config._CACHE.clear)
        self.addCleanup(ai_config._CAPABILITY_CACHE.clear)

    def _save(self, **overrides):
        data = {
            "service": "message",
            "provider": "openai_compatible",
            "base_url": "https://ai.example.test",
            "model": "test/chat-model",
            "api_key": "sk-test-1234567890",
            "timeout_seconds": 30,
            "enabled": True,
            "reason": "Uji konfigurasi",
            "confirmed": True,
        }
        data.update(overrides)
        return ai_config.save_admin_ai_config(self.service, "sys_admin", data, "req-1", mfa_verified=True)

    def test_save_requires_confirmation_and_reason(self) -> None:
        for bad in ({"confirmed": False}, {"reason": ""}, {"reason": "x" * 301}):
            with self.subTest(bad=bad), self.assertRaises(DomainError) as ctx:
                self._save(**bad)
            self.assertEqual(ctx.exception.status_code, 422)

    def test_save_requires_mfa(self) -> None:
        with self.assertRaises(DomainError):
            ai_config.save_admin_ai_config(self.service, "sys_admin", {
                "service": "message", "base_url": "https://ai.example.test", "model": "m",
                "reason": "Uji", "confirmed": True,
            }, "req-1", mfa_verified=False)

    def test_api_key_is_masked_and_never_returned(self) -> None:
        view = self._save()
        self.assertNotIn("api_key", view)
        self.assertTrue(view["has_api_key"])
        self.assertEqual(view["api_key_masked"], "sk-t••••7890")

    def test_credentials_are_encrypted_and_can_be_rotated(self) -> None:
        new_key = Fernet.generate_key().decode()
        self._save()
        with self.service._tx() as conn:
            stored = conn.execute("SELECT api_key FROM ai_provider_configs").fetchone()["api_key"]
        self.assertTrue(stored.startswith("fernet:v1:"))
        self.assertNotIn("sk-test-1234567890", stored)
        with patch.dict(os.environ, MARKETSTUDIO_AI_CONFIG_KEYS=new_key):
            view = ai_config.get_admin_ai_configs(self.service)["message"]
            self.assertFalse(view["configured"])
            self.assertTrue(view["has_api_key"])
            self.assertTrue(view["credential_error"])
            self.assertFalse(ai_config.get_effective_ai_config("message")["enabled"])
        with patch.dict(os.environ, MARKETSTUDIO_AI_CONFIG_KEYS=f"{new_key},{self.credential_key}"):
            self._save(api_key="")
        with patch.dict(os.environ, MARKETSTUDIO_AI_CONFIG_KEYS=new_key):
            view = ai_config.get_admin_ai_configs(self.service)["message"]
            self.assertIsNone(view["credential_error"])
            self.assertEqual(view["api_key_masked"], "sk-t••••7890")

    def test_legacy_plaintext_is_unavailable_until_resaved(self) -> None:
        self._save()
        with self.service._tx(immediate=True) as conn:
            conn.execute("UPDATE ai_provider_configs SET api_key = ?", ("legacy-test-secret",))
        before = ai_config.get_admin_ai_configs(self.service)["message"]
        self.assertFalse(before["configured"])
        self.assertIsNone(before["api_key_masked"] or None)
        after = self._save(api_key="")
        self.assertTrue(after["configured"])
        with self.service._tx() as conn:
            stored = conn.execute("SELECT api_key FROM ai_provider_configs").fetchone()["api_key"]
        self.assertNotIn("legacy-test-secret", stored)

    def test_encrypted_secret_is_bound_to_saved_endpoint(self) -> None:
        self._save()
        self._save_capability("chat", "test/chat-override")
        with self.service._tx(immediate=True) as conn:
            conn.execute("UPDATE ai_provider_configs SET base_url = ?", ("https://elsewhere.example.test/v1",))
        with patch("app.ai_config.egress.urllib.request.build_opener") as opener:
            result = ai_config.test_ai_config_connection(self.service, "message")
        opener.assert_not_called()
        self.assertFalse(result["reachable"])
        from app.chat_9router import list_chat_models
        self.assertFalse(list_chat_models()["configured"])

    def test_missing_key_prevents_writing_plaintext(self) -> None:
        with patch.dict(os.environ, MARKETSTUDIO_AI_CONFIG_KEYS=""), self.assertRaises(DomainError) as caught:
            self._save()
        self.assertEqual(caught.exception.code, "ai_config_key_unavailable")
        with self.service._tx() as conn:
            self.assertEqual(conn.execute("SELECT COUNT(*) AS n FROM ai_provider_configs").fetchone()["n"], 0)

    def test_persisted_config_survives_cache_reset(self) -> None:
        self._save()
        ai_config._CACHE.clear()
        configs = ai_config.get_admin_ai_configs(self.service)
        self.assertEqual(configs["message"]["model"], "test/chat-model")
        self.assertEqual(configs["message"]["source"], "database")

    def test_cache_refreshes_after_ttl_when_another_process_saved(self) -> None:
        self._save(model="test/old-model")
        # Simulate another process writing the DB without touching this process memory.
        with self.service._tx() as conn:
            conn.execute("UPDATE ai_provider_configs SET model = ? WHERE service = 'message'", ("test/new-model",))
        self.assertEqual(ai_config.get_effective_ai_config("message")["model"], "test/old-model")
        ai_config._LOADED_AT -= ai_config._CACHE_TTL_SECONDS + 1
        ai_config.maybe_refresh_ai_config_cache(self.service)
        self.assertEqual(ai_config.get_effective_ai_config("message")["model"], "test/new-model")

    def test_cache_refreshes_across_real_processes_after_ttl(self) -> None:
        import subprocess
        import sys
        import time

        self._save(model="test/original")
        code = """
import sys
from app.ai_config import save_admin_ai_config
from app.service import BaselineService
service = BaselineService(sys.argv[1])
try:
    save_admin_ai_config(service, "sys_admin", {
        "service": "message", "provider": "openai_compatible",
        "base_url": "https://ai.example.test", "model": "test/updated",
        "api_key": "", "timeout_seconds": 30, "enabled": True,
        "reason": "Cross-process fixture", "confirmed": True,
    }, "req-process", mfa_verified=True)
finally:
    service.close()
"""
        result = subprocess.run([sys.executable, "-c", code, self.service.db_config.target],
                                capture_output=True, text=True, timeout=15)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(ai_config.get_effective_ai_config("message")["model"], "test/original")
        deadline = time.monotonic() + 7
        while time.monotonic() < deadline:
            ai_config.maybe_refresh_ai_config_cache(self.service)
            if ai_config.get_effective_ai_config("message")["model"] == "test/updated":
                break
            time.sleep(.1)
        self.assertEqual(ai_config.get_effective_ai_config("message")["model"], "test/updated")

    def test_cache_not_reloaded_before_ttl(self) -> None:
        self._save()
        with patch.object(ai_config, "load_ai_configs_from_service") as reload:
            ai_config.maybe_refresh_ai_config_cache(self.service)
        reload.assert_not_called()

    def test_cache_is_keyed_by_service_never_tenant(self) -> None:
        self._save()
        ai_config.load_ai_configs_from_service(self.service)
        self.assertTrue(set(ai_config._CACHE).issubset({"message", "generative"}))

    def _save_capability(self, capability="chat", model="test/capability-model", **overrides):
        data = {"capability": capability, "model": model, "reason": "Uji registry kemampuan", "confirmed": True}
        data.update(overrides)
        return ai_config.save_capability_model(self.service, "sys_admin", data, "req-cap")

    def test_capability_override_replaces_service_model_without_code_change(self) -> None:
        from app.chat_9router import resolve_configured_chat_model

        self._save(model="test/service-model")
        self._save_capability("chat", "test/chat-override")
        self.assertEqual(resolve_configured_chat_model("chat"), "test/chat-override")
        self.assertEqual(resolve_configured_chat_model("review"), "test/service-model")
        self.assertEqual(ai_config.get_admin_capability_models()[0]["capability"], "chat")

    def test_poster_capability_override_is_used_by_image_resolution(self) -> None:
        from app.image_9router import _resolve_configured_image_model

        self._save_capability("poster", "test/poster-override")
        self.assertEqual(_resolve_configured_image_model(), "test/poster-override")

    def test_capability_override_requires_known_capability_valid_model_and_reason(self) -> None:
        for bad in (
            {"capability": "unknown"},
            {"model": "x\nmodel"},
            {"model": "m" * 129},
            {"confirmed": False},
            {"reason": ""},
        ):
            with self.subTest(bad=bad), self.assertRaises(DomainError) as ctx:
                self._save_capability(**bad)
            self.assertEqual(ctx.exception.status_code, 422)

    def test_capability_override_clear_restores_service_default(self) -> None:
        self._save(model="test/service-model")
        self._save_capability("chat", "test/chat-override")
        self._save_capability("chat", "")
        self.assertEqual(ai_config.get_capability_model("chat"), "")
        from app.chat_9router import resolve_configured_chat_model
        self.assertEqual(resolve_configured_chat_model("chat"), "test/service-model")

    def test_capability_override_refreshes_after_ttl_from_other_process(self) -> None:
        self._save()
        with self.service._tx() as conn:
            conn.execute(
                "INSERT INTO ai_capability_models (capability, model, updated_by, updated_at) VALUES ('chat', 'test/other-process', 'sys_admin', '2026-01-01T00:00:00+00:00')"
            )
        self.assertEqual(ai_config.get_capability_model("chat"), "")
        ai_config._LOADED_AT -= ai_config._CACHE_TTL_SECONDS + 1
        ai_config.maybe_refresh_ai_config_cache(self.service)
        self.assertEqual(ai_config.get_capability_model("chat"), "test/other-process")

    def test_capability_audit_contains_reason(self) -> None:
        self._save_capability()
        with self.service._tx() as conn:
            row = conn.execute(
                "SELECT payload_json FROM audit_events WHERE action = ? ORDER BY rowid DESC LIMIT 1",
                ("ai.capability_model_updated",),
            ).fetchone()
        self.assertIn("Uji registry kemampuan", row["payload_json"])

    def test_unsafe_endpoint_rejected(self) -> None:
        for url in ("http://10.0.0.5", "https://user:pass@ai.example.test", "ftp://ai.example.test", "http://ai.example.test"):
            with self.subTest(url=url), self.assertRaises(DomainError):
                self._save(base_url=url)

    def test_failed_save_keeps_last_valid_configuration(self) -> None:
        self._save()
        with self.assertRaises(DomainError):
            self._save(base_url="http://10.0.0.5")
        ai_config._CACHE.clear()
        configs = ai_config.get_admin_ai_configs(self.service)
        self.assertEqual(configs["message"]["base_url"], "https://ai.example.test")
        self.assertEqual(configs["message"]["model"], "test/chat-model")

    def test_env_managed_config_rejected(self) -> None:
        with self.assertRaises(DomainError) as ctx:
            ai_config.save_admin_ai_config(self.service, "sys_admin", {
                "service": "message", "base_url": "https://ai.example.test", "model": "m",
                "reason": "Uji", "confirmed": True,
            }, "req-1", mfa_verified=True, env_managed=True)
        self.assertEqual(ctx.exception.status_code, 409)

    def test_audit_contains_reason_but_not_secret(self) -> None:
        self._save()
        with self.service._tx() as conn:
            rows = conn.execute(
                "SELECT payload_json FROM audit_events WHERE action = ? ORDER BY rowid DESC LIMIT 1",
                ("admin.ai_config.updated",),
            ).fetchall()
        payload = rows[0]["payload_json"]
        self.assertIn("Uji konfigurasi", payload)
        self.assertNotIn("sk-test-1234567890", payload)


    def test_connection_probe_is_not_green_on_rejected_credentials(self) -> None:
        class Handler(BaseHTTPRequestHandler):
            status = 401
            body = b"{}"
            requests = []

            def log_message(self, format: str, *args) -> None:  # noqa: A002
                pass

            def do_GET(self) -> None:  # noqa: N802
                self.requests.append(self.path)
                self.send_response(self.status)
                if self.status == 302:
                    self.send_header("Location", "/redirected")
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(self.body)

        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        env = {
            "NINE_ROUTER_BASE_URL": f"http://127.0.0.1:{server.server_port}",
            "NINE_ROUTER_CHAT_MODEL": "test/chat-model",
            "NINE_ROUTER_API_KEY": "sk-test",
        }
        with patch.dict(os.environ, env):
            ai_config._CACHE.clear()
            rejected = ai_config.test_ai_config_connection(self.service, "message")
            Handler.status = 302
            redirect = ai_config.test_ai_config_connection(self.service, "message")
            Handler.status = 200
            unknown = ai_config.test_ai_config_connection(self.service, "message")
            Handler.body = b'{"data": [{"id": "other/model"}]}'
            missing = ai_config.test_ai_config_connection(self.service, "message")
            self._save_capability("vision", "test/vision-model")
            Handler.body = b'{"data": [{"id": "test/chat-model"}]}'
            listed = ai_config.test_ai_config_connection(self.service, "message")
        self.assertFalse(rejected["reachable"])
        self.assertEqual(rejected["status_code"], 401)
        self.assertFalse(redirect["reachable"])
        self.assertEqual(redirect["status_code"], 302)
        self.assertEqual(Handler.requests, ["/v1/models"] * 5)
        self.assertTrue(unknown["reachable"])
        self.assertIsNone(unknown["model_available"])
        self.assertIs(missing["model_available"], False)
        self.assertIs(listed["model_available"], True)
        self.assertIs(listed["inference_verified"], False)
        self.assertEqual(listed["capability_status"]["chat"], {"configured": True, "enabled": True, "model_available": True})
        self.assertEqual(listed["capability_status"]["vision"], {"configured": True, "enabled": True, "model_available": False})
        self.assertNotIn("poster", listed["capability_status"])
    def test_native_requests_use_configured_protocol_and_credentials(self):
        import base64
        from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
        from threading import Thread

        from app.ai_image import configured_provider, normalize_image
        from app.chat_9router import chat_9router_completion, describe_catalog_photo, open_9router_chat_stream
        from app.creative import encode_png_rgb

        requests = []
        photo = base64.b64encode(encode_png_rgb(10, 10, bytes((20, 40, 60)) * 100)).decode()
        image = base64.b64encode(encode_png_rgb(600, 400, bytes((20, 40, 60)) * 240000)).decode()

        class Provider(BaseHTTPRequestHandler):
            def log_message(self, *_):
                pass

            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                requests.append((self.path, dict(self.headers), body))
                if self.headers.get("x-api-key") == "fixture-retry":
                    return self.send_error(503)
                if self.path.endswith("/messages"):
                    tool_result = any(
                        block.get("type") == "tool_result"
                        for message in body["messages"] for block in message["content"]
                    )
                    if body["stream"]:
                        events = [
                            {"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": "Anthropic stream"}},
                            {"type": "message_delta", "delta": {"stop_reason": "end_turn"}, "usage": {"output_tokens": 4}},
                        ]
                        return self.send_payload("".join("data: " + json.dumps(event) + "\n\n" for event in events), "text/event-stream")
                    payload = {"content": [{"type": "text", "text": "Anthropic tool result"}], "stop_reason": "end_turn"} if tool_result else {
                        "content": [{"type": "tool_use", "id": "tool_fixture", "name": "get_daily_business_snapshot", "input": {}}],
                        "stop_reason": "tool_use",
                    }
                else:
                    is_image = body.get("generationConfig", {}).get("responseModalities") == ["IMAGE"]
                    input_parts = [part for item in body.get("contents", []) for part in item["parts"]]
                    if any("functionResponse" in part for part in input_parts):
                        tool_calls = [part for part in input_parts if "functionCall" in part]
                        if len(tool_calls) != 1 or tool_calls[0].get("thoughtSignature") != "fixture-signature":
                            return self.send_error(400)
                        parts = [{"text": "Gemini tool result"}]
                    elif any(part.get("text") == "Pakai alat uji." for part in input_parts):
                        parts = [{
                            "functionCall": {"name": "get_daily_business_snapshot", "args": {}},
                            "thoughtSignature": "fixture-signature",
                        }]
                    elif is_image:
                        parts = [{"inlineData": {"mimeType": "image/png", "data": image}}]
                    else:
                        parts = [{"text": "Gemini description"}]
                    payload = {"candidates": [{"content": {"parts": parts}, "finishReason": "STOP"}]}
                    if "streamGenerateContent" in self.path:
                        return self.send_payload("data: " + json.dumps(payload) + "\n\n", "text/event-stream")
                return self.send_payload(json.dumps(payload), "application/json")

            def send_payload(self, body, mime):
                self.send_response(200)
                self.send_header("Content-Type", mime)
                self.end_headers()
                self.wfile.write(body.encode())

        server = ThreadingHTTPServer(("127.0.0.1", 0), Provider)
        runner = Thread(target=server.serve_forever, daemon=True)
        runner.start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        base = f"http://127.0.0.1:{server.server_port}"
        _, workspace = self.service.create_workspace({"name": "Provider Fixture"}, actor="owner")
        ws = workspace["workspace_id"]
        prompt = {"messages": [{"role": "user", "content": "Ringkas data."}]}
        with patch.dict(os.environ, {"MARKETSTUDIO_ENV": "test", "MARKETSTUDIO_PUBLIC_MODE": "0"}):
            self._save(base_url=base, provider="anthropic", model="anthropic-fixture", api_key="fixture-anthropic")
            complete = chat_9router_completion(self.service, ws, "owner", prompt)
            self.assertEqual(complete["provider"], "anthropic")
            self.assertEqual(len(complete["tool_calls_executed"]), 1)
            stream = open_9router_chat_stream(self.service, ws, "owner", prompt)
            self.assertIn(("delta", {"content": "Anthropic stream"}), list(stream.iter_events()))
            self.assertEqual(requests[0][1]["X-Api-Key"], "fixture-anthropic")
            self.assertNotIn("Authorization", requests[0][1])

            self._save(base_url=base, provider="gemini_native", model="google-fixture", api_key="fixture-google")
            self._save_capability(capability="chat", model="chat-fixture")
            self._save_capability(capability="vision", model="visual-fixture")
            stream = open_9router_chat_stream(self.service, ws, "owner", prompt)
            self.assertIn(("delta", {"content": "Gemini description"}), list(stream.iter_events()))
            self.assertTrue(requests[-1][0].endswith("/chat-fixture:streamGenerateContent?alt=sse"))
            tool_prompt = {"messages": [{"role": "user", "content": "Pakai alat uji."}]}
            complete = chat_9router_completion(self.service, ws, "owner", tool_prompt)
            self.assertEqual(len(complete["tool_calls_executed"]), 1)
            stream = open_9router_chat_stream(self.service, ws, "owner", tool_prompt)
            self.assertIn(("delta", {"content": "Gemini tool result"}), list(stream.iter_events()))
            _, product = self.service.create_offering(ws, "owner", {
                "name": "Foto uji", "offering_type": "goods", "unit": "pcs", "unit_price_idr": 1000,
            })
            pid = product["offering_id"]
            photo_url = "data:image/png;base64," + photo
            self.service.set_offering_photo(ws, pid, "owner", {"original_data_url": photo_url, "preview_data_url": photo_url})
            description = describe_catalog_photo(self.service, ws, "owner", pid, "Apa warna benda?")
            self.assertEqual(description["model"], "visual-fixture")
            self.assertEqual(description["description"], "Gemini description")
            self.assertTrue(requests[-1][0].endswith("/visual-fixture:generateContent"))
            self.assertEqual(requests[-1][1]["X-Goog-Api-Key"], "fixture-google")
            self.assertIn("inlineData", requests[-1][2]["contents"][-1]["parts"][-1])

            self._save(service="generative", base_url=base, provider="gemini_native", model="image-fixture", api_key="fixture-image")
            self._save_capability(capability="poster", model="poster-fixture")
            self.assertEqual(normalize_image(configured_provider().generate("Latar sintetis"))[1:], (1200, 800))
            self.assertTrue(requests[-1][0].endswith("/poster-fixture:generateContent"))
            self.assertEqual(requests[-1][1]["X-Goog-Api-Key"], "fixture-image")
            secondary = ThreadingHTTPServer(("127.0.0.1", 0), Provider)
            Thread(target=secondary.serve_forever, daemon=True).start()
            self.addCleanup(secondary.server_close)
            self.addCleanup(secondary.shutdown)
            self._save(base_url=base, provider="anthropic", model="primary-fixture", api_key="fixture-retry")
            self._save(service="chat_fallback", base_url=f"http://127.0.0.1:{secondary.server_port}",
                       provider="gemini_native", model="backup-fixture", api_key="fixture-backup")
            retry = chat_9router_completion(self.service, ws, "owner", prompt)
            self.assertEqual((retry["provider"], retry["model"]), ("secondary", "backup-fixture"))
            self.assertEqual(requests[-1][1]["X-Goog-Api-Key"], "fixture-backup")


    def test_configured_chat_never_sends_environment_credentials(self):
        from app.chat_9router import require_configured_9router_chat
        self._save(api_key="", base_url="https://example.test")
        with patch.dict(os.environ, {"NINE_ROUTER_API_KEY": "legacy-secret"}):
            self.assertEqual(require_configured_9router_chat()[2], "")

    def test_admin_configured_native_secondary_after_refused_primary(self):
        from app.chat_9router import chat_9router_completion

        requests = []

        class Gemini(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_POST(self):
                requests.append((self.path, self.headers.get("x-goog-api-key"), self.headers.get("Authorization")))
                self.rfile.read(int(self.headers["Content-Length"]))
                body = json.dumps({"candidates": [{"content": {"parts": [{"text": "Cadangan"}]}, "finishReason": "STOP"}]}).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

        secondary = ThreadingHTTPServer(("127.0.0.1", 0), Gemini)
        threading.Thread(target=secondary.serve_forever, daemon=True).start()
        self.addCleanup(secondary.server_close)
        self.addCleanup(secondary.shutdown)
        refused = socket.socket()
        refused.bind(("127.0.0.1", 0))
        self.addCleanup(refused.close)
        _, workspace = self.service.create_workspace({"name": "Provider independen"}, actor="owner")
        with patch.dict(os.environ, {"MARKETSTUDIO_ENV": "test", "MARKETSTUDIO_PUBLIC_MODE": "0"}):
            self._save(base_url=f"http://127.0.0.1:{refused.getsockname()[1]}", model="primary", api_key="primary-fixture")
            self._save(service="chat_fallback", provider="gemini_native", base_url=f"http://127.0.0.1:{secondary.server_port}",
                       model="backup", api_key="secondary-fixture")
            result = chat_9router_completion(self.service, workspace["workspace_id"], "owner", {
                "messages": [{"role": "user", "content": "Halo"}],
            })
        self.assertEqual((result["provider"], result["model"]), ("secondary", "backup"))
        self.assertEqual(requests, [("/v1beta/models/backup:generateContent", "secondary-fixture", None)])


if __name__ == "__main__":
    unittest.main()

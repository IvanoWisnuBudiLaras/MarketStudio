"""Contract tests for capability routing and the bounded chat fallback chain."""

from __future__ import annotations

import json
import os
import socket
import tempfile
import threading
import unittest
import urllib.error
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest import mock

from app.ai_capabilities import CAPABILITIES, capability_view, fallback_models
from app.chat_9router import chat_9router_completion, open_9router_chat_stream
from app.db import init_db
from app.domain import DomainError
from app.resilience import breaker_for
from app.service import BaselineService

PRIMARY_MODEL = "ag/primary-model"
FALLBACK_MODEL = "ag/fallback-model"


class _MockChatHandler(BaseHTTPRequestHandler):
    mode = "text"
    received: list[dict] = []

    def log_message(self, format: str, *args) -> None:  # noqa: A002
        pass

    def do_POST(self) -> None:  # noqa: N802
        length = int(self.headers.get("Content-Length", "0"))
        parsed = json.loads(self.rfile.read(length).decode("utf-8")) if length else {}
        call_index = len(_MockChatHandler.received)
        _MockChatHandler.received.append(parsed)
        mode = _MockChatHandler.mode
        if mode == "always_500":
            self._json(500, {"error": {"message": "Gateway error"}})
        elif mode == "http_401":
            self._json(401, {"error": {"message": "Unauthorized"}})
        elif mode == "http_429":
            self._json(429, {"error": {"message": "Rate limited"}})
        elif mode == "fail_then_text":
            if call_index == 0:
                self._json(500, {"error": {"message": "Gateway error"}})
            else:
                self._text(f"Model {parsed.get('model')} menjawab.")
        elif mode == "fail_then_sse":
            if call_index == 0:
                self._json(500, {"error": {"message": "Gateway error"}})
            else:
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream")
                self.end_headers()
                for chunk in (
                    {"choices": [{"index": 0, "delta": {"content": "Halo "}, "finish_reason": None}]},
                    {"choices": [{"index": 0, "delta": {"content": "fallback!"}, "finish_reason": "stop"}]},
                ):
                    self.wfile.write(b"data: " + json.dumps(chunk).encode("utf-8") + b"\n\n")
                self.wfile.write(b"data: [DONE]\n\n")
                self.wfile.flush()
        elif mode == "stream_text":
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.end_headers()
            self.wfile.write(b'data: {"choices":[{"delta":{"content":"Cadangan"},"finish_reason":"stop"}]}\n\n'
                             b'data: [DONE]\n\n')
            self.wfile.flush()
        elif mode == "tool_then_500_then_text":
            if call_index == 0:
                self._json(200, {
                    "choices": [{
                        "index": 0,
                        "message": {
                            "role": "assistant",
                            "content": None,
                            "tool_calls": [{
                                "id": "call_1",
                                "type": "function",
                                "function": {"name": "get_daily_business_snapshot", "arguments": "{}"},
                            }],
                        },
                        "finish_reason": "tool_calls",
                    }]
                })
            elif call_index == 1:
                self._json(500, {"error": {"message": "Gateway error"}})
            else:
                self._text("Selesai.")
        else:
            self._text("Halo.")

    def _text(self, content: str) -> None:
        self._json(200, {
            "choices": [{"index": 0, "message": {"role": "assistant", "content": content}, "finish_reason": "stop"}],
            "usage": {"total_tokens": 7},
        })

    def _json(self, status: int, payload: dict) -> None:
        encoded = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(encoded)))
        self.end_headers()
        self.wfile.write(encoded)


class CapabilityRegistryTest(unittest.TestCase):
    def test_capabilities_route_to_their_provider_service(self) -> None:
        self.assertEqual(CAPABILITIES["chat"].service, "message")
        self.assertEqual(CAPABILITIES["poster"].service, "generative")
        self.assertTrue(CAPABILITIES["vision"].supported)
        view = capability_view()
        self.assertTrue(all("api_key" not in row for row in view))
        self.assertIn({"capability": "poster", "service": "generative", "modality": "image", "supported": True}, view)

    def test_fallback_chain_is_bounded_deduplicated_and_excludes_primary(self) -> None:
        env = {"NINE_ROUTER_CHAT_FALLBACK_MODELS": f"{PRIMARY_MODEL}, m_b, m_b, bad\nmodel, m_c, m_d"}
        with mock.patch.dict(os.environ, env):
            self.assertEqual(fallback_models("chat", PRIMARY_MODEL), ("m_b", "m_c"))
            self.assertEqual(fallback_models("poster", PRIMARY_MODEL), ())
        with mock.patch.dict(os.environ, {"NINE_ROUTER_CHAT_FALLBACK_MODELS": ""}):
            self.assertEqual(fallback_models("chat", PRIMARY_MODEL), ())


class ChatFallbackTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), _MockChatHandler)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.base_url = f"http://127.0.0.1:{cls.server.server_port}"

    @classmethod
    def tearDownClass(cls) -> None:
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join(timeout=2)

    def setUp(self) -> None:
        _MockChatHandler.mode = "text"
        _MockChatHandler.received.clear()
        breaker_for(f"{self.base_url}/v1/chat/completions").record_success()
        self.tmpdir = tempfile.TemporaryDirectory()
        self.service = BaselineService(str(Path(self.tmpdir.name) / "fallback.db"))
        init_db(self.service.db_config)
        _, ws = self.service.create_workspace(
            {"name": "Warung Fallback", "business_type": "umkm_goods", "timezone": "Asia/Jakarta"},
            actor="owner_1",
        )
        self.ws_id = ws["workspace_id"]

    def tearDown(self) -> None:
        self.service.close()
        self.tmpdir.cleanup()

    def _env(self, **overrides: str) -> dict[str, str]:
        env = {
            "NINE_ROUTER_BASE_URL": self.base_url,
            "NINE_ROUTER_API_KEY": "test-key",
            "NINE_ROUTER_CHAT_MODEL": PRIMARY_MODEL,
            "NINE_ROUTER_CHAT_FALLBACK_MODELS": FALLBACK_MODEL,
        }
        env.update(overrides)
        return env

    def _complete(self) -> dict:
        return chat_9router_completion(
            self.service, self.ws_id, "owner_1", {"messages": [{"role": "user", "content": "Halo"}]},
        )

    def test_independent_provider_receives_its_own_credentials_and_serves_initial_turn(self) -> None:
        requests = []

        class SecondaryHandler(_MockChatHandler):
            def do_POST(self):
                payload = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                requests.append((self.headers.get("Authorization"), payload["model"]))
                if payload["stream"]:
                    self.send_response(200)
                    self.send_header("Content-Type", "text/event-stream")
                    self.end_headers()
                    self.wfile.write(b'data: {"choices":[{"delta":{"content":"Cadangan"},"finish_reason":"stop"}]}\n\n'
                                     b'data: [DONE]\n\n')
                else:
                    self._text("Dijawab provider cadangan.")

        secondary = ThreadingHTTPServer(("127.0.0.1", 0), SecondaryHandler)
        worker = threading.Thread(target=secondary.serve_forever, daemon=True)
        worker.start()
        self.addCleanup(secondary.server_close)
        self.addCleanup(secondary.shutdown)
        env = self._env(
            MARKETSTUDIO_ENV="test", MARKETSTUDIO_CHAT_SECONDARY_APPROVED="1",
            MARKETSTUDIO_CHAT_SECONDARY_URL=f"http://127.0.0.1:{secondary.server_port}/v1/chat/completions",
            MARKETSTUDIO_CHAT_SECONDARY_MODEL="model-cadangan", MARKETSTUDIO_CHAT_SECONDARY_KEY="fixture-secondary",
        )
        _MockChatHandler.mode = "always_500"
        with mock.patch.dict(os.environ, env):
            response = self._complete()
            session = open_9router_chat_stream(
                self.service, self.ws_id, "owner_1", {"messages": [{"role": "user", "content": "Halo"}]},
            )
            events = list(session.iter_events())
            _MockChatHandler.mode = "http_401"
            with self.assertRaises(DomainError) as rejected:
                self._complete()
        self.assertEqual(rejected.exception.code, "chat_provider_unauthorized")
        self.assertEqual(response["provider"], "secondary")
        self.assertEqual(response["model"], "model-cadangan")
        self.assertEqual(next(data for name, data in events if name == "meta")["provider"], "secondary")
        self.assertEqual(requests, [("Bearer fixture-secondary", "model-cadangan")] * 2)
        self.assertEqual([item["model"] for item in _MockChatHandler.received], [PRIMARY_MODEL] * 3)

    def test_invalid_secondary_config_does_not_disable_healthy_primary(self) -> None:
        with mock.patch.dict(os.environ, self._env(
            MARKETSTUDIO_CHAT_SECONDARY_APPROVED="1", MARKETSTUDIO_CHAT_SECONDARY_URL="",
        )):
            result = self._complete()
        self.assertEqual(result["provider"], "9router")
        self.assertEqual([item["model"] for item in _MockChatHandler.received], [PRIMARY_MODEL])

    def test_refused_primary_uses_approved_secondary_for_chat_and_stream(self) -> None:
        refused = socket.socket()
        refused.bind(("127.0.0.1", 0))
        self.addCleanup(refused.close)
        primary = f"http://127.0.0.1:{refused.getsockname()[1]}"
        env = self._env(NINE_ROUTER_BASE_URL=primary, MARKETSTUDIO_ENV="test",
                        MARKETSTUDIO_CHAT_SECONDARY_APPROVED="1",
                        MARKETSTUDIO_CHAT_SECONDARY_URL=f"{self.base_url}/v1/chat/completions",
                        MARKETSTUDIO_CHAT_SECONDARY_MODEL="model-secondary", MARKETSTUDIO_CHAT_SECONDARY_KEY="test-secondary")
        with mock.patch.dict(os.environ, env):
            result = self._complete()
            _MockChatHandler.mode = "stream_text"
            stream = open_9router_chat_stream(self.service, self.ws_id, "owner_1", {
                "messages": [{"role": "user", "content": "Halo"}],
            })
            events = list(stream.iter_events())
        self.assertEqual(result["provider"], "secondary")
        self.assertEqual(next(data for name, data in events if name == "meta")["provider"], "secondary")
        self.assertEqual([item["model"] for item in _MockChatHandler.received], ["model-secondary"] * 2)

    def test_ambiguous_connection_failure_and_egress_denial_do_not_fallback(self) -> None:
        from app.egress import EgressBlocked

        env = self._env(MARKETSTUDIO_ENV="test", MARKETSTUDIO_CHAT_SECONDARY_APPROVED="1",
                        MARKETSTUDIO_CHAT_SECONDARY_URL="http://localhost:12345/v1/chat/completions",
                        MARKETSTUDIO_CHAT_SECONDARY_MODEL="secondary", MARKETSTUDIO_CHAT_SECONDARY_KEY="test-secondary")
        for failure in (urllib.error.URLError(ConnectionResetError()), EgressBlocked("blocked")):
            opener = mock.Mock()
            opener.open.side_effect = failure
            with mock.patch.dict(os.environ, env), mock.patch("app.chat_9router.egress.build_opener", return_value=opener):
                with self.assertRaises(DomainError) as caught:
                    self._complete()
            self.assertEqual(caught.exception.code, "chat_provider_failed")
            self.assertEqual(opener.open.call_count, 1)

    def test_dns_failure_routes_to_approved_secondary(self) -> None:
        real_resolve = socket.getaddrinfo

        def resolve(host, *args, **kwargs):
            if host == "localhost":
                raise socket.gaierror(socket.EAI_NONAME, "fixture DNS failure")
            return real_resolve(host, *args, **kwargs)

        env = self._env(NINE_ROUTER_BASE_URL="http://localhost:12345", MARKETSTUDIO_ENV="test",
                        MARKETSTUDIO_CHAT_SECONDARY_APPROVED="1",
                        MARKETSTUDIO_CHAT_SECONDARY_URL=f"{self.base_url}/v1/chat/completions",
                        MARKETSTUDIO_CHAT_SECONDARY_MODEL="model-secondary", MARKETSTUDIO_CHAT_SECONDARY_KEY="test-secondary")
        with mock.patch.dict(os.environ, env), mock.patch("app.egress.socket.getaddrinfo", side_effect=resolve):
            result = self._complete()
        self.assertEqual(result["provider"], "secondary")
        self.assertEqual([item["model"] for item in _MockChatHandler.received], ["model-secondary"])

    def test_5xx_falls_back_and_reports_the_serving_model(self) -> None:
        _MockChatHandler.mode = "fail_then_text"
        with mock.patch.dict(os.environ, self._env()):
            result = self._complete()
        self.assertEqual([r["model"] for r in _MockChatHandler.received], [PRIMARY_MODEL, FALLBACK_MODEL])
        self.assertEqual(result["model"], FALLBACK_MODEL)

    def test_auth_and_rate_limit_fail_without_fallback(self) -> None:
        for mode, code in (("http_401", "chat_provider_unauthorized"), ("http_429", "chat_provider_rate_limited")):
            _MockChatHandler.mode = mode
            _MockChatHandler.received.clear()
            with mock.patch.dict(os.environ, self._env()):
                with self.assertRaises(DomainError) as caught:
                    self._complete()
            self.assertEqual(caught.exception.code, code)
            self.assertEqual(len(_MockChatHandler.received), 1)

    def test_fallback_attempts_are_bounded_by_the_chain(self) -> None:
        _MockChatHandler.mode = "always_500"
        with mock.patch.dict(os.environ, self._env(NINE_ROUTER_CHAT_FALLBACK_MODELS="m_b, m_c, m_d")):
            with self.assertRaises(DomainError) as caught:
                self._complete()
        self.assertEqual(caught.exception.code, "chat_provider_failed")
        self.assertEqual(len(_MockChatHandler.received), 3)  # primary + dua fallback

    def test_open_breaker_blocks_without_extra_requests(self) -> None:
        breaker = breaker_for(f"{self.base_url}/v1/chat/completions")
        for _ in range(5):
            breaker.record_failure()
        with mock.patch.dict(os.environ, self._env()):
            with self.assertRaises(DomainError) as caught:
                self._complete()
        self.assertEqual(caught.exception.code, "chat_provider_unavailable")
        self.assertEqual(_MockChatHandler.received, [])

    def test_streaming_falls_back_and_reports_the_served_model(self) -> None:
        _MockChatHandler.mode = "fail_then_sse"
        with mock.patch.dict(os.environ, self._env()):
            session = open_9router_chat_stream(
                self.service, self.ws_id, "owner_1",
                {"messages": [{"role": "user", "content": "Halo"}]},
            )
            events = list(session.iter_events())
            session.close()
        meta = next(data for name, data in events if name == "meta")
        text = "".join(data["content"] for name, data in events if name == "delta")
        self.assertEqual(meta["model"], FALLBACK_MODEL)
        self.assertEqual(text, "Halo fallback!")
        self.assertEqual([r["model"] for r in _MockChatHandler.received], [PRIMARY_MODEL, FALLBACK_MODEL])

    def test_retry_does_not_repeat_executed_tool_calls(self) -> None:
        _MockChatHandler.mode = "tool_then_500_then_text"
        with mock.patch.dict(os.environ, self._env()):
            result = self._complete()
        self.assertEqual([r["model"] for r in _MockChatHandler.received], [PRIMARY_MODEL, PRIMARY_MODEL, FALLBACK_MODEL])
        self.assertEqual(len(result["tool_calls_executed"]), 1)
        self.assertEqual(result["model"], FALLBACK_MODEL)


if __name__ == "__main__":
    unittest.main()

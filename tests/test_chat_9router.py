"""Isolated contract, security, streaming, cancellation, and tool-loop tests for 9Router chat."""

from __future__ import annotations

import json
import logging
import os
import tempfile
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest import mock

from app.chat_9router import (
    MAX_CONTEXT_BYTES,
    MAX_MESSAGE_CHARS,
    MAX_TOOL_ITERATIONS,
    chat_9router_completion,
    list_chat_models,
    open_9router_chat_stream,
)
from app.db import init_db
from app.domain import DomainError
from app.service import BaselineService

CHAT_MODEL = "ag/gemini-4-hydrogen-low"


class _MockArtifactHostHandler(BaseHTTPRequestHandler):
    requests_received: list[dict] = []

    def log_message(self, format: str, *args) -> None:  # noqa: A002
        pass

    def do_POST(self) -> None:  # noqa: N802
        _MockArtifactHostHandler.requests_received.append({"path": self.path})
        self.send_response(200)
        self.end_headers()


class _Mock9RouterChatHandler(BaseHTTPRequestHandler):
    mode = "sse_text"
    artifact_url = "http://127.0.0.1:9/redirect-target"
    received_requests: list[dict] = []

    def log_message(self, format: str, *args) -> None:  # noqa: A002
        pass

    def do_POST(self) -> None:  # noqa: N802
        length = int(self.headers.get("Content-Length", "0"))
        raw = self.rfile.read(length).decode("utf-8") if length else "{}"
        parsed = json.loads(raw)
        call_index = len(_Mock9RouterChatHandler.received_requests)
        _Mock9RouterChatHandler.received_requests.append({
            "path": self.path,
            "headers": dict(self.headers),
            "body": parsed,
        })

        mode = _Mock9RouterChatHandler.mode
        if mode == "timeout":
            time.sleep(1.5)
            try:
                self.send_response(200)
                self.end_headers()
            except OSError:
                pass
            return
        if mode == "http_401":
            self._write_json(401, {"error": {"message": "Unauthorized"}})
            return
        if mode == "http_429":
            self._write_json(429, {"error": {"message": "Rate limited"}})
            return
        if mode == "http_500":
            self._write_json(500, {"error": {"message": "Gateway error"}})
            return
        if mode == "redirect_302":
            self.send_response(302)
            self.send_header("Location", _Mock9RouterChatHandler.artifact_url)
            self.end_headers()
            return
        if mode == "invalid_sse_json":
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.end_headers()
            self.wfile.write(b"data: {not-valid-json\n\n")
            self.wfile.flush()
            return
        if mode == "sse_error_event":
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.end_headers()
            self.wfile.write(b'data: {"error": {"status": 429, "message": "Quota"}}\n\n')
            self.wfile.flush()
            return
        if mode == "sse_slow_cancel":
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.end_headers()
            try:
                first = json.dumps({
                    "choices": [{"index": 0, "delta": {"content": "Halo "}, "finish_reason": None}]
                }).encode("utf-8")
                self.wfile.write(b"data: " + first + b"\n\n")
                self.wfile.flush()
                time.sleep(1.5)
                second = json.dumps({
                    "choices": [{"index": 0, "delta": {"content": "lanjutan"}, "finish_reason": "stop"}]
                }).encode("utf-8")
                self.wfile.write(b"data: " + second + b"\n\ndata: [DONE]\n\n")
                self.wfile.flush()
            except OSError:
                pass
            return
        if mode == "sse_tool_snapshot":
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.end_headers()
            if call_index == 0:
                chunks = [
                    {
                        "choices": [{
                            "index": 0,
                            "delta": {
                                "tool_calls": [{
                                    "index": 0,
                                    "id": "call_snap_1",
                                    "type": "function",
                                    "function": {"name": "get_daily_business_snapshot", "arguments": "{"},
                                }]
                            },
                            "finish_reason": None,
                        }]
                    },
                    {
                        "choices": [{
                            "index": 0,
                            "delta": {
                                "tool_calls": [{
                                    "index": 0,
                                    "id": None,
                                    "type": "function",
                                    "function": {"name": None, "arguments": "}"},
                                }]
                            },
                            "finish_reason": "tool_calls",
                        }]
                    },
                ]
            else:
                tool_msgs = [m for m in parsed.get("messages", []) if m.get("role") == "tool"]
                tool_data = json.loads(tool_msgs[-1]["content"]) if tool_msgs else {}
                rev = tool_data.get("metrics", {}).get("revenue_idr", 0)
                chunks = [
                    {"choices": [{"index": 0, "delta": {"content": "Omzet hari ini "}, "finish_reason": None}]},
                    {"choices": [{"index": 0, "delta": {"content": f"Rp{rev:,}."}, "finish_reason": "stop"}]},
                ]
            for ch in chunks:
                self.wfile.write(b"data: " + json.dumps(ch).encode("utf-8") + b"\n\n")
            self.wfile.write(b"data: [DONE]\n\n")
            self.wfile.flush()
            return
        if mode == "json_tool_simulation":
            if not any(m.get("role") == "tool" for m in parsed.get("messages", [])):
                self._write_json(
                    200,
                    {
                        "choices": [{
                            "index": 0,
                            "message": {
                                "role": "assistant",
                                "content": None,
                                "tool_calls": [{
                                    "id": "call_sim_1",
                                    "type": "function",
                                    "function": {
                                        "name": "simulate_offering_price",
                                        "arguments": json.dumps({
                                            "selling_price_idr": 20000,
                                            "discount_percent": 10,
                                            "unit_cost_idr": 12000,
                                        }),
                                    },
                                }],
                            },
                            "finish_reason": "tool_calls",
                        }]
                    },
                )
            else:
                tool_msgs = [m for m in parsed.get("messages", []) if m.get("role") == "tool"]
                sim = json.loads(tool_msgs[-1]["content"]) if tool_msgs else {}
                self._write_json(
                    200,
                    {
                        "choices": [{
                            "index": 0,
                            "message": {
                                "role": "assistant",
                                "content": f"Harga bersih Rp{sim.get('net_price_idr', 0):,}, margin {sim.get('margin_percent')}%.",
                            },
                            "finish_reason": "stop",
                        }]
                    },
                )
            return
        if mode == "infinite_tool_loop":
            self._write_json(
                200,
                {
                    "choices": [{
                        "index": 0,
                        "message": {
                            "role": "assistant",
                            "content": None,
                            "tool_calls": [{
                                "id": f"call_loop_{call_index}",
                                "type": "function",
                                "function": {"name": "get_daily_business_snapshot", "arguments": "{}"},
                            }],
                        },
                        "finish_reason": "tool_calls",
                    }]
                },
            )
            return
        if mode == "spoofed_tool_and_unknown_tool":
            if call_index == 0:
                self._write_json(
                    200,
                    {
                        "choices": [{
                            "index": 0,
                            "message": {
                                "role": "assistant",
                                "content": None,
                                "tool_calls": [
                                    {
                                        "id": "call_bad_1",
                                        "type": "function",
                                        "function": {"name": "run_sql", "arguments": '{"query":"SELECT 1"}'},
                                    },
                                    {
                                        "id": "call_bad_2",
                                        "type": "function",
                                        "function": {
                                            "name": "get_daily_business_snapshot",
                                            "arguments": '{"workspace_id":"ws_victim"}',
                                        },
                                    },
                                ],
                            },
                            "finish_reason": "tool_calls",
                        }]
                    },
                )
            else:
                self._write_json(
                    200,
                    {
                        "choices": [{
                            "index": 0,
                            "message": {"role": "assistant", "content": "Permintaan tool ditolak dengan aman."},
                            "finish_reason": "stop",
                        }]
                    },
                )
            return

        # Default sse_text
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()
        for chunk in (
            {"choices": [{"index": 0, "delta": {"content": "Halo "}, "finish_reason": None}]},
            {"choices": [{"index": 0, "delta": {"content": "UMKM!"}, "finish_reason": "stop"}]},
        ):
            self.wfile.write(b"data: " + json.dumps(chunk).encode("utf-8") + b"\n\n")
        self.wfile.write(b"data: [DONE]\n\n")
        self.wfile.flush()

    def _write_json(self, status: int, payload: dict) -> None:
        encoded = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(encoded)))
        self.end_headers()
        self.wfile.write(encoded)


class Chat9RouterSliceTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.artifact_server = ThreadingHTTPServer(("127.0.0.1", 0), _MockArtifactHostHandler)
        cls.artifact_thread = threading.Thread(target=cls.artifact_server.serve_forever, daemon=True)
        cls.artifact_thread.start()
        _Mock9RouterChatHandler.artifact_url = f"http://127.0.0.1:{cls.artifact_server.server_port}/redirect"

        cls.router_server = ThreadingHTTPServer(("127.0.0.1", 0), _Mock9RouterChatHandler)
        cls.router_thread = threading.Thread(target=cls.router_server.serve_forever, daemon=True)
        cls.router_thread.start()
        cls.router_base_url = f"http://127.0.0.1:{cls.router_server.server_port}"

    @classmethod
    def tearDownClass(cls) -> None:
        cls.router_server.shutdown()
        cls.router_server.server_close()
        cls.router_thread.join(timeout=2)
        cls.artifact_server.shutdown()
        cls.artifact_server.server_close()
        cls.artifact_thread.join(timeout=2)

    def setUp(self) -> None:
        _Mock9RouterChatHandler.mode = "sse_text"
        _Mock9RouterChatHandler.received_requests.clear()
        _MockArtifactHostHandler.requests_received.clear()
        self.tmpdir = tempfile.TemporaryDirectory()
        self.db_path = Path(self.tmpdir.name) / "chat_test.db"
        self.service = BaselineService(str(self.db_path))
        init_db(self.service.db_config)
        _, ws = self.service.create_workspace(
            {"name": "Warung Rahasia Pribadi", "business_type": "umkm_goods", "timezone": "Asia/Jakarta"},
            actor="owner_1",
        )
        self.ws_id = ws["workspace_id"]
        _, off = self.service.create_offering(
            self.ws_id,
            "owner_1",
            {"name": "Bakso Urat", "offering_type": "goods", "unit": "porsi", "unit_price_idr": 15000},
            actor="owner_1",
        )
        self.offering_id = off["offering_id"]
        self.service.create_purchase(
            self.ws_id,
            "owner_1",
            {"offering_id": self.offering_id, "qty": "10", "total_cost_idr": 100000, "payment_method": "cash"},
            actor="owner_1",
        )
        self.service.create_sale(
            self.ws_id,
            "owner_1",
            {"lines": [{"offering_id": self.offering_id, "qty": "2"}], "payment_method": "cash"},
            actor="owner_1",
        )

    def tearDown(self) -> None:
        self.service.close()
        self.tmpdir.cleanup()

    def _base_env(self, **overrides: str) -> dict[str, str]:
        env = {
            "NINE_ROUTER_BASE_URL": self.router_base_url,
            "NINE_ROUTER_API_KEY": "test-9router-secret-key",
            "NINE_ROUTER_CHAT_MODEL": CHAT_MODEL,
        }
        env.update(overrides)
        return env

    def test_unconfigured_and_ssrf_urls_fail_closed_without_outbound_requests(self) -> None:
        with mock.patch.dict(os.environ, {}, clear=True):
            self.assertEqual(list_chat_models(), {"object": "list", "configured": False, "data": []})
            with self.assertRaises(DomainError) as ctx:
                chat_9router_completion(
                    self.service,
                    self.ws_id,
                    "owner_1",
                    {"messages": [{"role": "user", "content": "Halo"}]},
                )
            self.assertEqual((ctx.exception.status_code, ctx.exception.code), (503, "chat_provider_unconfigured"))

        with mock.patch.dict(os.environ, {"NINE_ROUTER_CHAT_MODEL": "bad\nmodel"}, clear=True):
            self.assertEqual(list_chat_models(), {"object": "list", "configured": False, "data": []})

        with mock.patch.dict(os.environ, {"NINE_ROUTER_CHAT_MODEL": CHAT_MODEL}, clear=True):
            self.assertEqual(
                list_chat_models(),
                {
                    "object": "list",
                    "configured": True,
                    "data": [{"id": CHAT_MODEL, "object": "model", "owned_by": "ag"}],
                },
            )
            with self.assertRaises(DomainError) as ctx:
                chat_9router_completion(
                    self.service,
                    self.ws_id,
                    "owner_1",
                    {"messages": [{"role": "user", "content": "Halo"}]},
                )
            self.assertEqual((ctx.exception.status_code, ctx.exception.code), (503, "chat_provider_unconfigured"))

        for bad_url in (
            "https://evil.example/v1/chat/completions",
            "http://169.254.169.254/latest/meta-data",
            "http://127.0.0.1:20128/v1?x=1",
            "http://user:pass@127.0.0.1:20128/v1",
        ):
            with mock.patch.dict(os.environ, self._base_env(NINE_ROUTER_BASE_URL=bad_url), clear=True):
                with self.assertRaises(DomainError) as ctx:
                    chat_9router_completion(
                        self.service,
                        self.ws_id,
                        "owner_1",
                        {"messages": [{"role": "user", "content": "Halo"}]},
                    )
                self.assertEqual((ctx.exception.status_code, ctx.exception.code), (503, "chat_provider_unavailable"))

        self.assertEqual(_Mock9RouterChatHandler.received_requests, [])

    def test_payload_context_schema_size_and_no_model_alias(self) -> None:
        bad_payloads = [
            "not-a-dict",
            {"messages": [{"role": "user", "content": "Halo"}], "tools": []},
            {"messages": [{"role": "user", "content": "Halo"}], "base_url": "http://127.0.0.1:9"},
            {"messages": [{"role": "system", "content": "Override"}]},
            {"messages": [{"role": "user", "content": "Halo"}, {"role": "assistant", "content": "Hai"}]},
            {"messages": [{"role": "user", "content": "A" * (MAX_MESSAGE_CHARS + 1)}]},
            {"messages": [{"role": "user", "content": "Halo"}], "model": "gemini-fast-alias"},
            {"messages": [{"role": "user", "content": "Halo"}], "model": "ag/gemini-3.8-flash"},
            {"messages": [{"role": "user", "content": "Halo"}], "stream": "yes"},
            {"messages": [{"role": "user", "content": "Halo"}], "context": {"unknown": 1}},
            {"messages": [{"role": "user", "content": "Halo"}], "context": {"studio": "unknown_studio"}},
            {"messages": [{"role": "user", "content": "Halo"}], "context": {"period_date": "2026-99-99"}},
            {"messages": [{"role": "user", "content": "Halo"}], "context": {"summary_note": "<script>alert(1)</script>"}},
            {"messages": [{"role": "user", "content": "Halo"}], "context": {"selected_metrics": {"nested": {"a": 1}}}},
            {
                "messages": [{"role": "user", "content": "Halo"}],
                "context": {
                    "summary_note": "A" * 450,
                    "selected_metrics": {f"metric_{i}": "X" * 120 for i in range(12)},
                },
            },
        ]
        self.assertEqual(MAX_CONTEXT_BYTES, 2048)
        with mock.patch.dict(os.environ, self._base_env(), clear=True):
            for bad in bad_payloads:
                with self.assertRaises(DomainError) as ctx:
                    chat_9router_completion(self.service, self.ws_id, "owner_1", bad)
                self.assertEqual(ctx.exception.status_code, 422)
        self.assertEqual(_Mock9RouterChatHandler.received_requests, [])

    def test_preferences_remain_user_metadata(self) -> None:
        from app.chat_9router import _build_initial_conversation, _compile_user_preferences

        errors = {}
        preferences = _compile_user_preferences({"detail": "detailed", "instructions": "Gunakan gaya formal"}, errors)
        self.assertEqual(errors, {})
        messages = _build_initial_conversation({"messages": [{"role": "user", "content": "Halo"}], "preferences": preferences})
        self.assertEqual([item["role"] for item in messages], ["system", "user", "user"])
        self.assertIn("Gunakan gaya formal", messages[1]["content"])
        self.assertNotIn("Gunakan gaya formal", messages[0]["content"])

    def test_real_provider_error_propagation_and_no_redirects(self) -> None:
        with mock.patch.dict(os.environ, self._base_env(NINE_ROUTER_CHAT_TIMEOUT_SECONDS="1"), clear=True):
            for mode, expected_status, expected_code in (
                ("http_401", 503, "chat_provider_unauthorized"),
                ("http_429", 429, "chat_provider_rate_limited"),
                ("http_500", 503, "chat_provider_failed"),
                ("redirect_302", 503, "chat_provider_failed"),
                ("timeout", 504, "chat_provider_timeout"),
                ("invalid_sse_json", 502, "chat_output_invalid"),
            ):
                _Mock9RouterChatHandler.mode = mode
                with self.assertRaises(DomainError) as ctx:
                    chat_9router_completion(
                        self.service,
                        self.ws_id,
                        "owner_1",
                        {"messages": [{"role": "user", "content": "Ringkas bisnis"}]},
                    )
                self.assertEqual((ctx.exception.status_code, ctx.exception.code), (expected_status, expected_code))

            _Mock9RouterChatHandler.mode = "sse_error_event"
            session = open_9router_chat_stream(
                self.service,
                self.ws_id,
                "owner_1",
                {"messages": [{"role": "user", "content": "Ringkas bisnis"}]},
            )
            events = list(session.iter_events())
            err_events = [d for name, d in events if name == "error"]
            self.assertEqual(len(err_events), 1)
            self.assertEqual((err_events[0]["status_code"], err_events[0]["code"]), (429, "chat_provider_rate_limited"))
            self.assertEqual(_MockArtifactHostHandler.requests_received, [])

    def test_streaming_text_and_cancellation_mid_stream(self) -> None:
        _Mock9RouterChatHandler.mode = "sse_slow_cancel"
        cancel_ev = threading.Event()
        with mock.patch.dict(os.environ, self._base_env(), clear=True):
            session = open_9router_chat_stream(
                self.service,
                self.ws_id,
                "owner_1",
                {
                    "messages": [{"role": "user", "content": "Halo"}],
                    "context": {"studio": "intelligence", "offering_ids": [self.offering_id]},
                },
                cancel_event=cancel_ev,
            )
            seen = []
            for ev_name, ev_data in session.iter_events():
                seen.append((ev_name, ev_data))
                if ev_name == "delta":
                    session.abort()
                    break
            session.close()
            self.assertEqual(seen[0][0], "meta")
            self.assertEqual(seen[1], ("delta", {"content": "Halo "}))
            self.assertTrue(cancel_ev.is_set())
            outbound = _Mock9RouterChatHandler.received_requests[0]["body"]["messages"]
            self.assertEqual([message["role"] for message in outbound], ["system", "user", "user"])
            self.assertNotIn(self.offering_id, outbound[0]["content"])
            self.assertIn(self.offering_id, outbound[1]["content"])
            self.assertEqual(outbound[2]["content"], "Halo")

    def test_stream_total_limits_fail_closed_and_release_slot(self) -> None:
        _Mock9RouterChatHandler.mode = "sse_text"
        with mock.patch.dict(os.environ, self._base_env(), clear=True):
            for limits in ({"MAX_PROVIDER_RESPONSE_BYTES": 5}, {"MAX_STREAM_WIRE_BYTES": 40}):
                with mock.patch.multiple("app.chat_9router", **limits):
                    session = open_9router_chat_stream(self.service, self.ws_id, "owner_1", {
                        "messages": [{"role": "user", "content": "Halo"}],
                    })
                    events = list(session.iter_events())
                errors = [data for name, data in events if name == "error"]
                self.assertEqual(len(errors), 1)
                self.assertEqual(errors[0]["code"], "chat_output_invalid")
                self.assertNotIn("done", [name for name, _ in events])
            session = open_9router_chat_stream(self.service, self.ws_id, "owner_1", {
                "messages": [{"role": "user", "content": "Halo"}],
            })
            self.assertIn("done", [name for name, _ in session.iter_events()])


    def test_readonly_tool_loop_minimizes_data_reauthorizes_and_bounds_iterations(self) -> None:
        _Mock9RouterChatHandler.mode = "sse_tool_snapshot"
        with mock.patch.dict(os.environ, self._base_env(), clear=True):
            session = open_9router_chat_stream(
                self.service,
                self.ws_id,
                "owner_1",
                {"messages": [{"role": "user", "content": "Berapa omzet hari ini?"}]},
            )
            events = list(session.iter_events())
            tool_ev = [d for name, d in events if name == "tool_call"]
            deltas = "".join(d["content"] for name, d in events if name == "delta")
            done_ev = [d for name, d in events if name == "done"]
            self.assertEqual(len(tool_ev), 1)
            self.assertEqual(tool_ev[0]["name"], "get_daily_business_snapshot")
            self.assertEqual(tool_ev[0]["status"], "completed")
            self.assertEqual(deltas, "Omzet hari ini Rp30,000.")
            self.assertEqual(done_ev[0]["ephemeral"], True)
            self.assertEqual(done_ev[0]["persisted"], False)

            # Verify minimized tool payload sent back to 9Router never leaks workspace_id, workspace name, or actor_id
            second_turn = _Mock9RouterChatHandler.received_requests[-1]["body"]
            tool_msg = next(m for m in second_turn["messages"] if m.get("role") == "tool")
            self.assertNotIn(self.ws_id, tool_msg["content"])
            self.assertNotIn("Warung Rahasia Pribadi", tool_msg["content"])
            self.assertNotIn("owner_1", tool_msg["content"])

            # Non-streaming price simulation tool + DB immutability check
            _Mock9RouterChatHandler.mode = "json_tool_simulation"
            before_offerings = self.service.list_offerings(self.ws_id, "owner_1")
            sim_res = chat_9router_completion(
                self.service,
                self.ws_id,
                "owner_1",
                {"messages": [{"role": "user", "content": "Simulasi diskon 10%"}], "stream": False},
            )
            self.assertIn("Rp18,000", sim_res["message"]["content"])
            self.assertEqual(sim_res["tool_calls_executed"][0]["name"], "simulate_offering_price")
            self.assertEqual(self.service.list_offerings(self.ws_id, "owner_1"), before_offerings)

            # Spoofed/unknown tool rejected safely
            _Mock9RouterChatHandler.mode = "spoofed_tool_and_unknown_tool"
            _Mock9RouterChatHandler.received_requests.clear()
            bad_tool_res = chat_9router_completion(
                self.service,
                self.ws_id,
                "owner_1",
                {"messages": [{"role": "user", "content": "Tes tool"}]},
            )
            self.assertEqual(bad_tool_res["message"]["content"], "Permintaan tool ditolak dengan aman.")
            self.assertEqual(
                [t["status"] for t in bad_tool_res["tool_calls_executed"]],
                ["error", "error"],
            )

            # Infinite tool loop bounded at MAX_TOOL_ITERATIONS
            _Mock9RouterChatHandler.mode = "infinite_tool_loop"
            _Mock9RouterChatHandler.received_requests.clear()
            with self.assertRaises(DomainError) as loop_ctx:
                chat_9router_completion(
                    self.service,
                    self.ws_id,
                    "owner_1",
                    {"messages": [{"role": "user", "content": "Loop terus"}]},
                )
            self.assertEqual((loop_ctx.exception.status_code, loop_ctx.exception.code), (502, "chat_tool_loop_exceeded"))
            self.assertEqual(len(_Mock9RouterChatHandler.received_requests), MAX_TOOL_ITERATIONS + 1)

    def test_private_ai_disabled_between_tool_turns(self) -> None:
        payload = {"messages": [{"role": "user", "content": "Ringkasan uji"}]}
        def disable_private_ai(*args, **kwargs):
            report = read_tool(*args, **kwargs)
            with self.service._tx(immediate=True) as conn:
                conn.execute("UPDATE runtime_settings SET enabled = 0 WHERE key = 'private_ai'")
            return report

        for stream in (False, True):
            with self.subTest(stream=stream), mock.patch.dict(os.environ, self._base_env(), clear=True):
                with self.service._tx(immediate=True) as conn:
                    conn.execute(
                        "INSERT INTO runtime_settings (key, enabled) VALUES ('private_ai', 1) "
                        "ON CONFLICT (key) DO UPDATE SET enabled = 1",
                    )
                _Mock9RouterChatHandler.received_requests.clear()
                _Mock9RouterChatHandler.mode = "sse_tool_snapshot" if stream else "json_tool_simulation"
                tool_name = "get_daily_report" if stream else "simulate_price"
                read_tool = getattr(self.service, tool_name)
                with mock.patch.object(self.service, tool_name, side_effect=disable_private_ai) as tool:
                    if stream:
                        session = open_9router_chat_stream(self.service, self.ws_id, "owner_1", payload, private_access=True)
                        errors = [item for event, item in session.iter_events() if event == "error"]
                        self.assertEqual([item["code"] for item in errors], ["ai_public_disabled"])
                    else:
                        with self.assertRaises(DomainError) as denied:
                            chat_9router_completion(self.service, self.ws_id, "owner_1", payload, private_access=True)
                        self.assertEqual(denied.exception.code, "ai_public_disabled")
                tool.assert_called_once()
                self.assertEqual(len(_Mock9RouterChatHandler.received_requests), 1)

    def test_reauthorization_aborts_if_membership_revoked_and_no_prompt_or_secret_logs(self) -> None:
        _Mock9RouterChatHandler.mode = "json_tool_simulation"

        # Non-member rejected 404
        with mock.patch.dict(os.environ, self._base_env(), clear=True):
            with self.assertRaises(DomainError) as ctx:
                chat_9router_completion(
                    self.service,
                    self.ws_id,
                    "stranger",
                    {"messages": [{"role": "user", "content": "Halo"}]},
                )
            self.assertEqual(ctx.exception.status_code, 404)

        # Revoke membership mid-tool-loop on Turn 1 tool call -> aborts immediately
        _Mock9RouterChatHandler.mode = "sse_tool_snapshot"
        self.service.add_membership(self.ws_id, "temp_viewer", role="viewer")
        original_get_daily_report = self.service.get_daily_report

        def revoke_then_call(ws_id: str, actor_id: str | None, date_str: str | None = None, **options):
            self.service.revoke_membership(ws_id, "temp_viewer")
            return original_get_daily_report(ws_id, actor_id, date_str=date_str, **options)

        with mock.patch.dict(os.environ, self._base_env(), clear=True):
            with mock.patch.object(self.service, "get_daily_report", side_effect=revoke_then_call):
                session = open_9router_chat_stream(
                    self.service,
                    self.ws_id,
                    "temp_viewer",
                    {"messages": [{"role": "user", "content": "Omzet?"}]},
                )
                events = list(session.iter_events())
                err_ev = [d for name, d in events if name == "error"]
                self.assertEqual(len(err_ev), 1)
                self.assertEqual(err_ev[0]["status_code"], 404)

        # Zero prompt / secret leaks in logs or error messages
        secret_prompt = "PROMPT_RAHASIA_XYZ_9988"
        secret_key = "super-secret-9router-key-dont-leak"
        _Mock9RouterChatHandler.mode = "http_500"
        with self.assertLogs(level=logging.DEBUG) as cap:
            logging.getLogger("test_probe").debug("probe")
            with mock.patch.dict(
                os.environ,
                self._base_env(NINE_ROUTER_API_KEY=secret_key),
                clear=True,
            ):
                with self.assertRaises(DomainError) as err_ctx:
                    chat_9router_completion(
                        self.service,
                        self.ws_id,
                        "owner_1",
                        {"messages": [{"role": "user", "content": secret_prompt}]},
                    )
        combined = "\n".join(cap.output) + " " + err_ctx.exception.message + " " + json.dumps(err_ctx.exception.field_errors)
        self.assertNotIn(secret_prompt, combined)
        self.assertNotIn(secret_key, combined)

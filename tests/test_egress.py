import os
import socket
import threading
import unittest
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from unittest.mock import patch

from app import egress


def _addrinfo(ip: str, port: int):
    if ":" in ip:
        return [(socket.AF_INET6, socket.SOCK_STREAM, 6, "", (ip, port, 0, 0))]
    return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (ip, port))]


class _Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        self.server.seen_host = self.headers.get("Host")
        body = b"ok"
        self.send_response(200)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


class EgressPolicyTest(unittest.TestCase):
    def test_expired_deadline_does_not_connect_after_resolution(self):
        with patch.object(egress.socket, "getaddrinfo", return_value=_addrinfo("8.8.8.8", 443)), \
             patch.object(egress.time, "monotonic", return_value=10), \
             patch.object(egress.socket, "create_connection") as connect:
            with self.assertRaises(TimeoutError):
                egress.build_opener(public_only=True, deadline=9).open("https://cdn.example.test/image", timeout=1)
            connect.assert_not_called()

    def test_public_only_artifacts_ignore_private_provider_allowlist(self):
        with patch.dict(os.environ, {"MARKETSTUDIO_ENV": "development", "MARKETSTUDIO_AI_EGRESS_ALLOW": "cdn.example.test"}), \
             patch.object(egress.socket, "getaddrinfo", return_value=_addrinfo("127.0.0.1", 443)):
            self.assertEqual(egress.resolve_connect_ip("cdn.example.test", 443), "127.0.0.1")
            with self.assertRaises(egress.EgressBlocked):
                egress.resolve_connect_ip("cdn.example.test", 443, public_only=True)
    def _resolve(self, host, answers, port=443, env=None):
        with patch.object(egress.socket, "getaddrinfo", return_value=[info for ip in answers for info in _addrinfo(ip, port)]):
            with patch.dict(os.environ, env or {}, clear=False):
                return egress.resolve_connect_ip(host, port)

    def test_public_address_allowed(self):
        self.assertEqual(self._resolve("api.example.test", ["93.184.216.34"]), "93.184.216.34")

    def test_private_loopback_linklocal_metadata_blocked(self):
        for ip in ("10.1.2.3", "100.64.1.1", "127.0.0.1", "169.254.169.254", "192.168.1.5", "0.0.0.0", "::1"):
            with self.subTest(ip=ip), self.assertRaises(egress.EgressBlocked):
                self._resolve("evil.example.test", [ip])

    def test_mixed_public_and_private_answers_blocked(self):
        with self.assertRaises(egress.EgressBlocked):
            self._resolve("rebind.example.test", ["93.184.216.34", "10.0.0.7"])

    def test_loopback_host_allowed_only_for_loopback(self):
        self.assertEqual(self._resolve("localhost", ["127.0.0.1"], port=80), "127.0.0.1")
        with self.assertRaises(egress.EgressBlocked):
            self._resolve("localhost", ["93.184.216.34"], port=80)

    def test_allowlisted_internal_host_may_use_private(self):
        ip = self._resolve("internal.example.test", ["10.20.30.40"], env={"MARKETSTUDIO_AI_EGRESS_ALLOW": "internal.example.test"})
        self.assertEqual(ip, "10.20.30.40")

    def test_production_loopback_requires_explicit_allowlist(self):
        from app.ai_config import validate_ai_endpoint_url

        with patch.dict(os.environ, {"MARKETSTUDIO_ENV": "production", "MARKETSTUDIO_AI_EGRESS_ALLOW": ""}):
            self.assertFalse(validate_ai_endpoint_url("http://127.0.0.1:8080/v1")[1])
            with self.assertRaises(egress.EgressBlocked):
                self._resolve("127.0.0.1", ["127.0.0.1"], port=8080)
        with patch.dict(os.environ, {"MARKETSTUDIO_ENV": "production", "MARKETSTUDIO_AI_EGRESS_ALLOW": "127.0.0.1"}):
            self.assertTrue(validate_ai_endpoint_url("http://127.0.0.1:8080/v1")[1])
            self.assertEqual(self._resolve("127.0.0.1", ["127.0.0.1"], port=8080), "127.0.0.1")

    def test_unresolvable_host_blocked(self):
        with patch.object(egress.socket, "getaddrinfo", side_effect=socket.gaierror("nope")):
            with self.assertRaises(egress.EgressBlocked):
                egress.resolve_connect_ip("missing.example.test", 443)

    def test_opener_pins_resolved_ip_and_preserves_host_header(self):
        server = ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        port = server.server_address[1]
        real_getaddrinfo = socket.getaddrinfo

        def fake(host, query_port, *args, **kwargs):
            if host == "pinned.example.test":
                return _addrinfo("127.0.0.1", query_port)
            return real_getaddrinfo(host, query_port, *args, **kwargs)

        with patch.object(egress.socket, "getaddrinfo", side_effect=fake), \
             patch.dict(os.environ, {"MARKETSTUDIO_AI_EGRESS_ALLOW": "pinned.example.test"}):
            with egress.build_opener().open(f"http://pinned.example.test:{port}/health", timeout=5) as resp:
                self.assertEqual(resp.read(), b"ok")
        self.assertEqual(server.seen_host, f"pinned.example.test:{port}")

    def test_rebinding_answer_is_rejected_at_connect(self):
        with patch.object(egress.socket, "getaddrinfo", return_value=_addrinfo("169.254.169.254", 80)):
            with self.assertRaises(egress.EgressBlocked):
                egress.build_opener().open("http://metadata.example.test/", timeout=2)


if __name__ == "__main__":
    unittest.main()

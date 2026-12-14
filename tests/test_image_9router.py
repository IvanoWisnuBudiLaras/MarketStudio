"""Isolated contract and security tests for P0 9Router image backend slice."""

from __future__ import annotations

import base64
import hashlib
import io
import json
import logging
import os
import struct
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
import zlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest import mock

from app.creative import encode_png_rgb
from app.db import db_transaction, init_db
from app.image_9router import MAX_PROMPT_CHARS, generate_9router_image, list_image_models
from app.server import create_server
from app.service import SYNTHETIC_PRINCIPALS

IMAGE_MODEL_ID = "fixture/image"


def _make_valid_png(width: int = 8, height: int = 6) -> bytes:
    row = bytes((37, 99, 235)) * width
    return encode_png_rgb(width, height, row * height)


class RemoteImageOutputTest(unittest.TestCase):
    def test_download_uses_existing_provider_slot(self):
        from app.image_9router import parse_9router_image_response

        slot = threading.BoundedSemaphore(1)
        self.assertTrue(slot.acquire(blocking=False))
        opener = mock.Mock()
        opener.open.return_value = io.BytesIO(_make_valid_png())
        lease = [False]
        with mock.patch("app.image_9router.egress.build_opener", return_value=opener), mock.patch("app.image_9router._IMAGE_SLOTS", slot):
            item = parse_9router_image_response(b'{"data":[{"url":"https://example.test/image"}]}', configured_model="fixture", deadline=time.monotonic() + 5, slot_lease=lease)
            self.assertEqual(item["mime_type"], "image/png")
            self.assertTrue(lease[0])
            self.assertTrue(slot.acquire(timeout=1))
            slot.release()

    def test_stalled_resolution_does_not_hold_caller_past_deadline(self):
        from app.domain import DomainError
        from app.image_9router import _fetch_provider_image

        release = threading.Event()
        stopped = threading.Event()
        opener = mock.Mock()

        def stalled_open(*args, **kwargs):
            try:
                release.wait(2)
                raise TimeoutError
            finally:
                stopped.set()

        opener.open.side_effect = stalled_open
        slot = threading.BoundedSemaphore(1)
        start = time.monotonic()
        try:
            with mock.patch("app.image_9router.egress.build_opener", return_value=opener), mock.patch("app.image_9router._IMAGE_SLOTS", slot):
                with self.assertRaises(DomainError) as raised:
                    _fetch_provider_image("https://example.test/image", start + 0.05)
                self.assertEqual(raised.exception.code, "image_provider_timeout")
                self.assertLess(time.monotonic() - start, 0.5)
                with self.assertRaises(DomainError) as busy:
                    _fetch_provider_image("https://example.test/other", time.monotonic() + 1)
                self.assertEqual(busy.exception.code, "image_provider_rate_limited")
                release.set()
                self.assertTrue(stopped.wait(1))
                self.assertTrue(slot.acquire(timeout=1))
                slot.release()
        finally:
            release.set()
            self.assertTrue(stopped.wait(1))

    def test_slow_chunks_stop_at_deadline(self):
        from app.domain import DomainError
        from app.image_9router import _fetch_provider_image

        class SlowResponse(io.BytesIO):
            def read1(self, size=-1):
                time.sleep(0.03)
                return b"x"

        opener = mock.Mock()
        opener.open.return_value = SlowResponse()
        with mock.patch("app.image_9router.egress.build_opener", return_value=opener):
            with self.assertRaises(DomainError) as raised:
                _fetch_provider_image("https://example.test/image", time.monotonic() + 0.05)
        self.assertEqual(raised.exception.code, "image_provider_timeout")

    def test_https_image_uses_public_only_egress_without_authentication(self):
        from app.image_9router import parse_9router_image_response

        opener = mock.Mock()
        opener.open.return_value = io.BytesIO(_make_valid_png())
        body = json.dumps({"data": [{"url": "https://cdn.example.test/output.png?signature=fixture"}]}).encode()
        with mock.patch("app.image_9router.egress.build_opener", return_value=opener) as build:
            item = parse_9router_image_response(body, configured_model="muse-web/muse-image", deadline=time.monotonic() + 5)
        self.assertEqual(item["mime_type"], "image/png")
        self.assertTrue(build.call_args.kwargs["public_only"])
        request = opener.open.call_args.args[0]
        self.assertIsNone(request.get_header("Authorization"))
        self.assertEqual(request.get_method(), "GET")

    def test_remote_output_rejects_non_https_and_oversized_data(self):
        from app.domain import DomainError
        from app.image_9router import parse_9router_image_response

        for url in ("http://127.0.0.1/x", "https://user:pass@example.test/x", "https://example.test/x#fragment"):
            with self.subTest(url=url), self.assertRaises(DomainError):
                parse_9router_image_response(json.dumps({"data": [{"url": url}]}).encode(), configured_model="fixture", deadline=time.monotonic() + 5)
        opener = mock.Mock()
        opener.open.return_value = io.BytesIO(b"x" * 9)
        with mock.patch("app.image_9router.MAX_IMAGE_BYTES", 8), mock.patch("app.image_9router.egress.build_opener", return_value=opener):
            with self.assertRaises(DomainError):
                parse_9router_image_response(b'{"data":[{"url":"https://example.test/x"}]}', configured_model="fixture", deadline=time.monotonic() + 5)


def _make_valid_jpeg(width: int = 16, height: int = 12) -> bytes:
    sof0 = b"\xff\xc0" + struct.pack(">HBHHB", 11, 8, height, width, 1) + b"\x01\x11\x00"
    sos = b"\xff\xda" + struct.pack(">HB", 8, 1) + b"\x01\x00\x00\x3f\x00"
    return b"\xff\xd8" + sof0 + sos + b"\x00\xff\xd9"


def _make_valid_webp_vp8l(width: int = 32, height: int = 24) -> bytes:
    bits = ((width - 1) & 0x3FFF) | (((height - 1) & 0x3FFF) << 14)
    vp8l_payload = b"\x2f" + struct.pack("<I", bits) + b"\x00\x00\x00\x00"
    chunk = b"VP8L" + struct.pack("<I", len(vp8l_payload)) + vp8l_payload
    riff_size = 4 + len(chunk)
    return b"RIFF" + struct.pack("<I", riff_size) + b"WEBP" + chunk


class _MockArtifactHostHandler(BaseHTTPRequestHandler):
    requests_received: list[dict] = []

    def log_message(self, format: str, *args) -> None:  # noqa: A002
        pass

    def do_GET(self) -> None:  # noqa: N802
        _MockArtifactHostHandler.requests_received.append({
            "method": "GET",
            "path": self.path,
            "headers": dict(self.headers),
        })
        self.send_response(200)
        self.end_headers()
        self.wfile.write(_make_valid_png())

    def do_POST(self) -> None:  # noqa: N802
        _MockArtifactHostHandler.requests_received.append({
            "method": "POST",
            "path": self.path,
            "headers": dict(self.headers),
        })
        self.send_response(200)
        self.end_headers()


class _Mock9RouterImageHandler(BaseHTTPRequestHandler):
    mode = "png_b64"
    artifact_url = "http://127.0.0.1:9/artifact.png"
    received_requests: list[dict] = []

    def log_message(self, format: str, *args) -> None:  # noqa: A002
        pass

    def do_POST(self) -> None:  # noqa: N802
        length = int(self.headers.get("Content-Length", "0"))
        raw = self.rfile.read(length).decode("utf-8") if length else "{}"
        parsed = json.loads(raw)
        _Mock9RouterImageHandler.received_requests.append({
            "path": self.path,
            "headers": dict(self.headers),
            "body": parsed,
        })

        mode = _Mock9RouterImageHandler.mode
        if mode == "timeout":
            time.sleep(1.5)
            try:
                self.send_response(200)
                self.end_headers()
            except OSError:
                pass
            return

        if mode == "http_401":
            self._write_json(401, {"error": {"message": "Invalid 9Router key"}})
            return
        if mode == "http_429":
            self._write_json(429, {"error": {"message": "Rate limited"}})
            return
        if mode == "http_500":
            self._write_json(500, {"error": {"message": "Gateway error"}})
            return
        if mode == "redirect_302":
            self.send_response(302)
            self.send_header("Location", _Mock9RouterImageHandler.artifact_url)
            self.end_headers()
            return
        if mode == "invalid_json":
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(b"{not-json")
            return
        if mode == "remote_url":
            self._write_json(200, {"created": 1764374400, "data": [{"url": _Mock9RouterImageHandler.artifact_url}]})
            return
        if mode == "svg_data_url":
            svg_b64 = base64.b64encode(b"<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>").decode("ascii")
            self._write_json(200, {"created": 1764374400, "data": [{"url": f"data:image/svg+xml;base64,{svg_b64}"}]})
            return
        if mode == "svg_b64":
            svg_b64 = base64.b64encode(b"<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>").decode("ascii")
            self._write_json(200, {"created": 1764374400, "data": [{"b64_json": svg_b64}]})
            return
        if mode == "corrupt_png":
            bad_png = bytearray(_make_valid_png())
            bad_png[-1] ^= 0xFF
            self._write_json(200, {"created": 1764374400, "data": [{"b64_json": base64.b64encode(bytes(bad_png)).decode("ascii")}]})
            return
        if mode == "oversized_png_dims":
            ihdr = struct.pack(">IIBBBBB", 5000, 5000, 8, 2, 0, 0, 0)
            ihdr_chunk = struct.pack(">I", 13) + b"IHDR" + ihdr + struct.pack(">I", zlib.crc32(b"IHDR" + ihdr) & 0xFFFFFFFF)
            iend_chunk = struct.pack(">I", 0) + b"IEND" + struct.pack(">I", zlib.crc32(b"IEND") & 0xFFFFFFFF)
            raw_png = b"\x89PNG\r\n\x1a\n" + ihdr_chunk + iend_chunk
            self._write_json(200, {"created": 1764374400, "data": [{"b64_json": base64.b64encode(raw_png).decode("ascii")}]})
            return
        if mode == "mime_mismatch_data_url":
            jpg_b64 = base64.b64encode(_make_valid_jpeg()).decode("ascii")
            self._write_json(200, {"created": 1764374400, "data": [{"url": f"data:image/png;base64,{jpg_b64}"}]})
            return
        if mode == "multiple_images":
            png_b64 = base64.b64encode(_make_valid_png()).decode("ascii")
            self._write_json(200, {"created": 1764374400, "data": [{"b64_json": png_b64}, {"b64_json": png_b64}]})
            return
        if mode == "png_data_url":
            png_b64 = base64.b64encode(_make_valid_png()).decode("ascii")
            self._write_json(200, {"created": 1764374400, "data": [{"url": f"data:image/png;base64,{png_b64}"}]})
            return
        if mode == "jpeg_b64":
            jpg_b64 = base64.b64encode(_make_valid_jpeg()).decode("ascii")
            self._write_json(200, {"created": 1764374400, "data": [{"b64_json": jpg_b64}]})
            return
        if mode == "webp_b64":
            webp_b64 = base64.b64encode(_make_valid_webp_vp8l()).decode("ascii")
            self._write_json(200, {"created": 1764374400, "data": [{"b64_json": webp_b64}]})
            return

        png_b64 = base64.b64encode(_make_valid_png()).decode("ascii")
        self._write_json(200, {"created": 1764374400, "data": [{"b64_json": png_b64}]})

    def _write_json(self, status: int, payload: dict) -> None:
        encoded = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(encoded)))
        self.end_headers()
        self.wfile.write(encoded)


class Image9RouterSliceTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.artifact_server = ThreadingHTTPServer(("127.0.0.1", 0), _MockArtifactHostHandler)
        cls.artifact_thread = threading.Thread(target=cls.artifact_server.serve_forever, daemon=True)
        cls.artifact_thread.start()
        _Mock9RouterImageHandler.artifact_url = f"http://127.0.0.1:{cls.artifact_server.server_port}/artifact.png"

        cls.router_server = ThreadingHTTPServer(("127.0.0.1", 0), _Mock9RouterImageHandler)
        cls.router_thread = threading.Thread(target=cls.router_server.serve_forever, daemon=True)
        cls.router_thread.start()
        cls.router_base_url = f"http://127.0.0.1:{cls.router_server.server_port}"

    @classmethod
    def tearDownClass(cls) -> None:
        cls.router_server.shutdown()
        cls.router_server.server_close()
        cls.artifact_server.shutdown()
        cls.artifact_server.server_close()

    def setUp(self) -> None:
        _Mock9RouterImageHandler.mode = "png_b64"
        _Mock9RouterImageHandler.received_requests.clear()
        _MockArtifactHostHandler.requests_received.clear()

        # Kuota AI diuji terpisah di tests/test_ai_quota.py; beri ruang agar beberapa
        # generasi dalam satu hari uji tidak saling memblokir.
        limits = mock.patch.dict("app.quota.DEFAULT_DAILY_LIMITS", {"chat": 1000, "image": 1000})
        limits.start()
        self.addCleanup(limits.stop)

        self.tmpdir = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmpdir.cleanup)
        self.db_path = str(Path(self.tmpdir.name) / "image_9router.sqlite3")
        self.server = create_server(port=0, db_path=self.db_path, quiet_logs=True)
        self.worker = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.worker.start()
        self.addCleanup(self.worker.join)
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        self.base_url = f"http://127.0.0.1:{self.server.server_port}"

        owner_id, owner_secret = next(iter(SYNTHETIC_PRINCIPALS.items()))
        self.owner_id = owner_id
        _, session = self._http("POST", "/v1/sessions", {"actor_id": owner_id, "passcode": owner_secret})
        self.owner_headers = {"Authorization": f"Bearer {session['item']['token']}"}

        _, ws = self._http("POST", "/v1/workspaces", {"name": "Toko Gambar"}, headers=self.owner_headers)
        self.ws_id = ws["item"]["workspace_id"]

        actors = list(SYNTHETIC_PRINCIPALS.items())
        outsider_id, outsider_secret = actors[1]
        self.outsider_id = outsider_id
        _, out_sess = self._http("POST", "/v1/sessions", {"actor_id": outsider_id, "passcode": outsider_secret})
        self.outsider_headers = {"Authorization": f"Bearer {out_sess['item']['token']}"}

    def _http(self, method: str, path: str, body: dict | None = None, headers: dict[str, str] | None = None):
        req_headers = {"Content-Type": "application/json"}
        if headers:
            req_headers.update(headers)
        data = json.dumps(body).encode("utf-8") if body is not None else None
        req = urllib.request.Request(f"{self.base_url}{path}", method=method, data=data, headers=req_headers)
        try:
            with urllib.request.urlopen(req, timeout=5) as resp:
                return resp.status, json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            payload = json.loads(exc.read().decode("utf-8"))
            exc.close()
            return exc.code, payload

    def _table_counts(self) -> dict[str, int]:
        # Tabel kuota AI mencatat pemakaian, bukan artefak gambar; dikecualikan dari
        # pemeriksaan "tidak ada penyimpanan".
        quota_tables = {"ai_daily_usage", "ai_quota_reservations"}
        with db_transaction(self.db_path) as conn:
            tables = [
                r["name"]
                for r in conn.execute(
                    "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
                ).fetchall()
            ]
            return {t: conn.execute(f"SELECT COUNT(*) AS c FROM {t}").fetchone()["c"] for t in tables if t not in quota_tables}

    def test_models_image_endpoint_auth_and_single_model_contract(self) -> None:
        status, err = self._http("GET", "/v1/models/image")
        self.assertEqual(status, 401)
        self.assertEqual(err["code"], "unauthenticated")

        with mock.patch.dict(os.environ, {"NINE_ROUTER_IMAGE_MODEL": "ag/some-other-internal-model"}, clear=False):
            status, payload = self._http("GET", "/v1/models/image", headers=self.owner_headers)
        self.assertEqual(status, 200)
        self.assertEqual(payload["object"], "list")
        self.assertFalse(payload["configured"])
        self.assertEqual(payload["data"], [])
        self.assertEqual(list_image_models()["data"], payload["data"])

    def test_workspace_auth_isolation_and_role_guards(self) -> None:
        path = f"/v1/workspaces/{self.ws_id}/images/generations"

        status, _ = self._http("POST", path, {"prompt": "poster kopi hangat"})
        self.assertEqual(status, 401)

        status, _ = self._http("POST", path, {"prompt": "poster kopi hangat"}, headers=self.outsider_headers)
        self.assertEqual(status, 404)

        status, _ = self._http(
            "POST",
            "/v1/workspaces/ws_doesnotexist/images/generations",
            {"prompt": "poster kopi hangat"},
            headers=self.owner_headers,
        )
        self.assertEqual(status, 404)

        self.server.service.add_membership(self.ws_id, self.outsider_id, role="viewer")
        status, err = self._http("POST", path, {"prompt": "poster kopi hangat"}, headers=self.outsider_headers)
        self.assertEqual(status, 403)
        self.assertEqual(err["code"], "forbidden")

    def test_unconfigured_and_ssrf_urls_fail_closed_without_outbound_requests(self) -> None:
        path = f"/v1/workspaces/{self.ws_id}/images/generations"

        with mock.patch.dict(os.environ, {}, clear=True):
            status, err = self._http("POST", path, {"prompt": "kopi tubruk"}, headers=self.owner_headers)
            self.assertEqual(status, 503)
            self.assertEqual(err["code"], "image_provider_unconfigured")

        with mock.patch.dict(
            os.environ,
            {"NINE_ROUTER_IMAGE_MODEL": IMAGE_MODEL_ID},
            clear=True,
        ):
            status, err = self._http("POST", path, {"prompt": "kopi tubruk"}, headers=self.owner_headers)
            self.assertEqual(status, 503)
            self.assertEqual(err["code"], "image_provider_unconfigured")

        for bad_url in (
            "http://192.168.1.100/v1/images/generations",
            "https://api.example.com/v1/images/generations",
            "http://169.254.169.254/latest/meta-data",
            f"http://user:pass@127.0.0.1:{self.router_server.server_port}/v1",
            f"http://127.0.0.1:{self.router_server.server_port}/v1?foo=bar",
            f"http://127.0.0.1:{self.router_server.server_port}/v1#frag",
        ):
            with self.subTest(bad_url=bad_url), mock.patch.dict(
                os.environ,
                {
                    "NINE_ROUTER_IMAGE_MODEL": IMAGE_MODEL_ID,
                    "MARKETSTUDIO_9ROUTER_URL": bad_url,
                },
                clear=True,
            ):
                status, err = self._http("POST", path, {"prompt": "kopi tubruk"}, headers=self.owner_headers)
                self.assertEqual(status, 503)
                self.assertEqual(err["code"], "image_provider_unavailable")
        self.assertEqual(_Mock9RouterImageHandler.received_requests, [])

    def test_prompt_and_payload_bounds_and_no_raw_prompt_in_errors_or_logs(self) -> None:
        path = f"/v1/workspaces/{self.ws_id}/images/generations"
        sentinel_long = "RAW_PROMPT_SENTINEL_" + ("x" * MAX_PROMPT_CHARS)
        bad_payloads = [
            {},
            {"prompt": ""},
            {"prompt": "   \n  "},
            {"prompt": 12345},
            {"prompt": "RAW_PROMPT_SENTINEL_\x00bad"},
            {"prompt": sentinel_long},
            {"prompt": "kopi", "extra": "not_allowed"},
            {"prompt": "kopi", "n": 2},
            {"prompt": "kopi", "n": True},
            {"prompt": "kopi", "model": "dall-e-3"},
            {"prompt": "kopi", "size": "4096x4096"},
        ]

        log_stream = io.StringIO()
        handler = logging.StreamHandler(log_stream)
        root_logger = logging.getLogger()
        root_logger.addHandler(handler)
        self.addCleanup(root_logger.removeHandler, handler)

        with mock.patch.dict(
            os.environ,
            {
                "NINE_ROUTER_IMAGE_MODEL": IMAGE_MODEL_ID,
                "MARKETSTUDIO_9ROUTER_URL": self.router_base_url,
            },
            clear=True,
        ):
            for bad in bad_payloads:
                with self.subTest(bad=bad):
                    status, err = self._http("POST", path, bad, headers=self.owner_headers)
                    self.assertEqual(status, 422)
                    self.assertEqual(err["code"], "validation_error")
                    self.assertNotIn("RAW_PROMPT_SENTINEL_", json.dumps(err))

        self.assertNotIn("RAW_PROMPT_SENTINEL_", log_stream.getvalue())
        self.assertEqual(_Mock9RouterImageHandler.received_requests, [])

    def test_valid_inline_formats_shared_config_exact_model_and_ephemeral_no_storage(self) -> None:
        path = f"/v1/workspaces/{self.ws_id}/images/generations"
        before_tables = self._table_counts()
        before_files = set(Path(self.tmpdir.name).rglob("*"))
        raw_prompt = "SECRET_PROMPT_DO_NOT_LOG poster warung kopi minimal"

        log_stream = io.StringIO()
        handler = logging.StreamHandler(log_stream)
        root_logger = logging.getLogger()
        root_logger.addHandler(handler)
        self.addCleanup(root_logger.removeHandler, handler)

        for shared_url in (
            self.router_base_url,
            f"{self.router_base_url}/v1",
            f"{self.router_base_url}/v1/chat/completions",
        ):
            with self.subTest(shared_url=shared_url), mock.patch.dict(
                os.environ,
                {
                    "NINE_ROUTER_IMAGE_MODEL": IMAGE_MODEL_ID,
                    "MARKETSTUDIO_9ROUTER_URL": shared_url,
                    "MARKETSTUDIO_9ROUTER_API_KEY": "secret-9router-key-xyz",
                },
                clear=True,
            ):
                status, res = self._http(
                    "POST",
                    path,
                    {"prompt": raw_prompt, "model": IMAGE_MODEL_ID, "size": "1024x1024", "n": 1},
                    headers=self.owner_headers,
                )
                self.assertEqual(status, 200, res)

        for mode, expected_mime, expected_bytes in (
            ("png_b64", "image/png", _make_valid_png()),
            ("png_data_url", "image/png", _make_valid_png()),
            ("jpeg_b64", "image/jpeg", _make_valid_jpeg()),
            ("webp_b64", "image/webp", _make_valid_webp_vp8l()),
        ):
            _Mock9RouterImageHandler.mode = mode
            with self.subTest(mode=mode), mock.patch.dict(
                os.environ,
                {
                    "NINE_ROUTER_IMAGE_MODEL": "ag/exact-configured-model",
                    "MARKETSTUDIO_9ROUTER_URL": f"{self.router_base_url}/v1/chat/completions",
                    "MARKETSTUDIO_9ROUTER_API_KEY": "secret-9router-key-xyz",
                },
                clear=True,
            ):
                status, res = self._http("POST", path, {"prompt": raw_prompt}, headers=self.owner_headers)
                self.assertEqual(status, 200, res)
                item = res["item"]
                self.assertEqual(item["model"], "ag/exact-configured-model")
                self.assertEqual(item["provider"], "9router")
                self.assertEqual(item["mime_type"], expected_mime)
                self.assertTrue(item["ephemeral"])
                self.assertFalse(item["persisted"])
                self.assertEqual(item["sha256"], hashlib.sha256(expected_bytes).hexdigest())
                decoded = base64.b64decode(item["data_url"].split(",", 1)[1])
                self.assertEqual(decoded, expected_bytes)
                self.assertNotIn(raw_prompt, json.dumps(res))

        last_req = _Mock9RouterImageHandler.received_requests[-1]
        self.assertEqual(last_req["path"], "/v1/images/generations")
        self.assertEqual(last_req["headers"].get("Authorization"), "Bearer secret-9router-key-xyz")
        self.assertEqual(last_req["body"]["model"], "ag/exact-configured-model")
        self.assertEqual(last_req["body"]["n"], 1)
        self.assertEqual(last_req["body"]["response_format"], "b64_json")

        self.assertEqual(self._table_counts(), before_tables)
        self.assertEqual(set(Path(self.tmpdir.name).rglob("*")), before_files)
        self.assertNotIn(raw_prompt, log_stream.getvalue())
        self.assertNotIn("secret-9router-key-xyz", log_stream.getvalue())

    def test_rejects_remote_urls_redirects_svg_and_corrupt_outputs(self) -> None:
        path = f"/v1/workspaces/{self.ws_id}/images/generations"
        for mode, expected_status, expected_code in (
            ("remote_url", 502, "image_output_invalid"),
            ("svg_data_url", 502, "image_output_unsupported"),
            ("svg_b64", 502, "image_output_unsupported"),
            ("corrupt_png", 502, "image_output_invalid"),
            ("oversized_png_dims", 502, "image_output_invalid"),
            ("mime_mismatch_data_url", 502, "image_output_invalid"),
            ("multiple_images", 502, "image_output_invalid"),
            ("invalid_json", 502, "image_output_invalid"),
            ("redirect_302", 503, "image_provider_failed"),
        ):
            _Mock9RouterImageHandler.mode = mode
            with self.subTest(mode=mode), mock.patch.dict(
                os.environ,
                {
                    "NINE_ROUTER_IMAGE_MODEL": IMAGE_MODEL_ID,
                    "MARKETSTUDIO_9ROUTER_URL": self.router_base_url,
                    "MARKETSTUDIO_9ROUTER_API_KEY": "secret-9router-key-xyz",
                },
                clear=True,
            ):
                status, err = self._http("POST", path, {"prompt": "poster roti"}, headers=self.owner_headers)
                self.assertEqual(status, expected_status, err)
                self.assertEqual(err["code"], expected_code)
                self.assertNotIn("secret-9router-key-xyz", json.dumps(err))

        self.assertEqual(_MockArtifactHostHandler.requests_received, [])

    def test_401_429_timeout_and_500_error_handling_without_retries(self) -> None:
        path = f"/v1/workspaces/{self.ws_id}/images/generations"
        for mode, expected_status, expected_code in (
            ("http_401", 503, "image_provider_unauthorized"),
            ("http_429", 429, "image_provider_rate_limited"),
            ("http_500", 503, "image_provider_failed"),
            ("timeout", 504, "image_provider_timeout"),
        ):
            _Mock9RouterImageHandler.received_requests.clear()
            _Mock9RouterImageHandler.mode = mode
            with self.subTest(mode=mode), mock.patch.dict(
                os.environ,
                {
                    "NINE_ROUTER_IMAGE_MODEL": IMAGE_MODEL_ID,
                    "MARKETSTUDIO_9ROUTER_URL": self.router_base_url,
                    "MARKETSTUDIO_9ROUTER_API_KEY": "secret-9router-key-xyz",
                    "NINE_ROUTER_IMAGE_TIMEOUT_SECONDS": "1.0",
                },
                clear=True,
            ):
                status, err = self._http("POST", path, {"prompt": "poster kue"}, headers=self.owner_headers)
                self.assertEqual(status, expected_status, err)
                self.assertEqual(err["code"], expected_code)
                self.assertEqual(len(_Mock9RouterImageHandler.received_requests), 1)
                self.assertNotIn("secret-9router-key-xyz", json.dumps(err))


if __name__ == "__main__":
    unittest.main()

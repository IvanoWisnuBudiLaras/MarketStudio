"""Verify public/production AI-off gate across service, stdlib server, FastAPI, and adapters."""

from __future__ import annotations

import json
import os
import secrets
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path
from unittest.mock import patch

from app.ai_image import configured_provider
from app.ai_review import call_9router_json, call_gemini_json, get_ai_provider_config_status
from app.chat_9router import list_chat_models, require_configured_9router_chat
from app.domain import DomainError
from app.image_9router import _require_configured_9router, list_image_models
from app.server import create_server
from app.service import BaselineService, SYNTHETIC_PRINCIPALS


class PublicAiGateTests(unittest.TestCase):
    def test_adapters_fail_closed_in_public_mode_with_or_without_keys(self):
        env = {
            "MARKETSTUDIO_ENV": "production",
            "GEMINI_API_KEY": "fake-key-should-be-ignored",
            "MARKETSTUDIO_AI_PROVIDER": "gemini",
            "MARKETSTUDIO_AI_MODEL": "gemini-2.5-flash",
            "NINE_ROUTER_BASE_URL": "http://127.0.0.1:20128",
            "NINE_ROUTER_CHAT_MODEL": "ag/gemini-4-hydrogen-low",
            "NINE_ROUTER_IMAGE_MODEL": "ag/gemini-3.1-flash-image",
        }
        with patch.dict(os.environ, env, clear=False):
            cfg = get_ai_provider_config_status()
            self.assertFalse(cfg["configured"])
            self.assertTrue(cfg["public_disabled"])
            self.assertEqual(call_gemini_json("hi", "gemini-2.5-flash", 1.0), (None, "ai_public_disabled"))
            self.assertEqual(call_9router_json("hi", "ag/gemini-3.8-flash", 1.0), (None, "ai_public_disabled"))
            self.assertEqual(list_chat_models(), {"object": "list", "configured": False, "data": []})
            self.assertEqual(list_image_models(), {"object": "list", "configured": False, "data": []})
            with self.assertRaises(DomainError) as chat_err:
                require_configured_9router_chat()
            self.assertEqual(chat_err.exception.code, "ai_public_disabled")
            with self.assertRaises(DomainError) as img_err:
                _require_configured_9router()
            self.assertEqual(img_err.exception.code, "ai_public_disabled")
            with self.assertRaises(DomainError) as ext_img_err:
                configured_provider()
            self.assertEqual(ext_img_err.exception.code, "ai_public_disabled")

    def test_server_direct_ai_endpoints_return_403_in_public_mode_while_manual_works(self):
        with tempfile.TemporaryDirectory() as tmp:
            db_path = Path(tmp) / "public.sqlite3"
            server = create_server(port=0, db_path=str(db_path), quiet_logs=True)
            worker = threading.Thread(target=server.serve_forever, daemon=True)
            worker.start()
            try:
                actor, passcode = next(iter(SYNTHETIC_PRINCIPALS.items()))
                base = f"http://127.0.0.1:{server.server_port}"

                def req(method: str, path: str, body: dict | None = None, headers: dict | None = None):
                    data = None if body is None else json.dumps(body).encode("utf-8")
                    hdrs = {"Content-Type": "application/json", **(headers or {})}
                    r = urllib.request.Request(f"{base}{path}", data=data, method=method, headers=hdrs)
                    try:
                        with urllib.request.urlopen(r, timeout=5) as resp:
                            return resp.status, json.loads(resp.read().decode("utf-8"))
                    except urllib.error.HTTPError as exc:
                        payload = json.loads(exc.read().decode("utf-8"))
                        exc.close()
                        return exc.code, payload

                status, sess = req("POST", "/v1/sessions", {"actor_id": actor, "passcode": passcode})
                self.assertEqual(status, 201)
                hdrs = {"X-Session-Token": sess["item"]["token"]}
                status, ws = req("POST", "/v1/workspaces", {"name": "Warung Publik"}, headers=hdrs)
                self.assertEqual(status, 201)
                ws_id = ws["item"]["workspace_id"]
                status, off = req(
                    "POST",
                    f"/v1/workspaces/{ws_id}/offerings",
                    {"name": "Kopi Hitam", "offering_type": "goods", "unit": "gelas", "unit_price_idr": 8000},
                    headers=hdrs,
                )
                self.assertEqual(status, 201)
                off_id = off["item"]["offering_id"]
                _, assets = req("GET", f"/v1/workspaces/{ws_id}/creative-assets", headers=hdrs)
                asset_id = assets["items"][0]["asset_id"]

                with patch.dict(os.environ, {"MARKETSTUDIO_PUBLIC_MODE": "1"}, clear=False):
                    for method, path, body in (
                        ("GET", "/v1/models/image", None),
                        ("GET", f"/v1/workspaces/{ws_id}/ai-review/config", None),
                        ("POST", f"/v1/workspaces/{ws_id}/reports/daily/ai-review", {}),
                        ("POST", f"/v1/workspaces/{ws_id}/images/generations", {"prompt": "kopi"}),
                        ("POST", f"/v1/workspaces/{ws_id}/creative-drafts/caption", {"offering_id": off_id, "asset_id": asset_id, "tone": "friendly", "mode": "ai"}),
                    ):
                        code, err = req(method, path, body, headers=hdrs)
                        self.assertEqual(code, 403, f"expected 403 for {method} {path}, got {code}: {err}")
                        self.assertEqual(err["code"], "ai_public_disabled")

                    # Manual caption mode remains operational without AI
                    code, manual = req(
                        "POST",
                        f"/v1/workspaces/{ws_id}/creative-drafts/caption",
                        {"offering_id": off_id, "asset_id": asset_id, "tone": "friendly", "mode": "manual"},
                        headers=hdrs,
                    )
                    self.assertEqual(code, 201, manual)
            finally:
                server.shutdown()
                server.server_close()
                worker.join(timeout=5)

    def test_v3_direct_ai_endpoints_return_403_when_public_mode_set(self):
        try:
            from fastapi.testclient import TestClient
            from app.v3 import app, local_settings
        except ModuleNotFoundError as exc:
            if exc.name in {"fastapi", "httpx"}:
                raise unittest.SkipTest("Install v3 extra to exercise FastAPI AI gate.") from exc
            raise

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            secret = secrets.token_urlsafe(32)
            identities = root / "identities.json"
            identities.write_text(json.dumps({"local-owner": secret}))
            identities.chmod(0o600)

            with patch.dict(os.environ, {"MARKETSTUDIO_ENV": "production"}, clear=False):
                with self.assertRaises(RuntimeError):
                    local_settings()

            env = {
                "MARKETSTUDIO_ENV": "test",
                "MARKETSTUDIO_V3_SQLITE": str(root / "v3.sqlite3"),
                "MARKETSTUDIO_V3_IDENTITIES": str(identities),
            }
            with patch.dict(os.environ, env, clear=False):
                with TestClient(app, raise_server_exceptions=False) as client:
                    sess = client.post("/v1/sessions", json={"actor_id": "local-owner", "passcode": secret})
                    self.assertEqual(sess.status_code, 201)
                    hdrs = {"X-Session-Token": sess.json()["item"]["token"]}
                    ws = client.post("/v1/workspaces", json={"name": "Toko Lokal"}, headers=hdrs).json()["item"]
                    ws_id = ws["workspace_id"]

                    # Local mode active
                    self.assertEqual(client.get("/v1/models/chat", headers=hdrs).status_code, 200)
                    self.assertEqual(client.get("/v1/models/image", headers=hdrs).status_code, 200)
                    self.assertEqual(client.get(f"/v1/workspaces/{ws_id}/ai-review/config", headers=hdrs).status_code, 200)
                    self.assertEqual(client.post(f"/v1/workspaces/{ws_id}/reports/daily/ai-review", json={}, headers=hdrs).status_code, 200)

                    # Public mode off even on direct FastAPI endpoints
                    with patch.dict(os.environ, {"MARKETSTUDIO_PUBLIC_MODE": "1"}, clear=False):
                        for method, path, body in (
                            ("GET", "/v1/models/chat", None),
                            ("GET", "/v1/models/image", None),
                            ("GET", f"/v1/workspaces/{ws_id}/ai-review/config", None),
                            ("POST", f"/v1/workspaces/{ws_id}/reports/daily/ai-review", {}),
                            ("POST", f"/v1/workspaces/{ws_id}/chat/completions", {"messages": [{"role": "user", "content": "hi"}]}),
                            ("POST", f"/v1/workspaces/{ws_id}/images/generations", {"prompt": "kopi"}),
                            ("POST", f"/v1/workspaces/{ws_id}/creative-drafts/caption", {"offering_id": "off_1", "asset_id": "a_1", "tone": "friendly", "mode": "ai"}),
                        ):
                            res = client.request(method, path, json=body, headers=hdrs)
                            self.assertEqual(res.status_code, 403, f"{method} {path}: {res.text}")
                            self.assertEqual(res.json()["code"], "ai_public_disabled")

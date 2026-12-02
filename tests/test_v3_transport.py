"""Exercise FastAPI against the legacy transport contract on separate databases."""
import json
import os
import secrets
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

try:
    import httpx
    from fastapi.testclient import TestClient
    from app.v3 import app, local_settings
except ModuleNotFoundError as exc:
    if exc.name not in {"httpx", "fastapi"}:
        raise
    raise unittest.SkipTest("Install the v3 extra to exercise the FastAPI transport.") from exc

from app.server import create_server
from app.service import SYNTHETIC_PRINCIPALS


class TransportParity(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        root = Path(directory.name)
        self.credentials = {"authorized": secrets.token_urlsafe(32), "other": secrets.token_urlsafe(32)}
        identities = root / "identities.json"
        identities.touch(mode=0o600)
        identities.write_text(json.dumps(self.credentials))
        context = patch.dict(os.environ, MARKETSTUDIO_ENV="test", MARKETSTUDIO_V3_SQLITE=str(root / "new.sqlite"),
                             MARKETSTUDIO_V3_IDENTITIES=str(identities))
        self.addCleanup(context.stop)
        context.start()
        self.new = self.enterContext(TestClient(app, raise_server_exceptions=False))
        legacy = create_server(port=0, db_path=str(root / "legacy.sqlite"), quiet_logs=True)
        worker = threading.Thread(target=legacy.serve_forever, daemon=True)
        worker.start()
        self.addCleanup(worker.join)
        self.addCleanup(legacy.server_close)
        self.addCleanup(legacy.shutdown)
        self.old = self.enterContext(httpx.Client(base_url=f"http://127.0.0.1:{legacy.server_port}"))

    def test_errors_and_reports_match(self):
        def check(response, status):
            self.assertEqual(response.status_code, status, response.text)
            body = response.json()
            self.assertRegex(body.pop("request_id"), r"^req_[a-f0-9]{10}$")
            return body

        def run(client, identity, password):
            cases = [check(client.get("/v1/workspaces"), 401)]
            cases.append(check(client.post("/v1/sessions", content=b"[]"), 422))
            session = check(client.post("/v1/sessions", json={"actor_id": identity, "passcode": password}), 201)
            token = session["item"]["token"]
            headers = {"X-Session-Token": token}
            cases.append(check(client.get("/v1/workspaces", headers=headers), 200))
            cases.append(check(client.post("/v1/workspaces", json={"name": "x"}, headers=headers), 422))
            base = "/v1/workspaces"
            ws = check(client.post(base, json={"name": "Warung Padi"}, headers=headers), 201)["item"]
            path = f"{base}/{ws['workspace_id']}"
            product = {"name": "Beras medium", "offering_type": "goods", "unit": "kg", "unit_price_idr": 14500}
            item = check(client.post(f"{path}/offerings", json=product, headers=headers), 201)["item"]
            offering = item["offering_id"]
            check(client.post(f"{path}/purchases", json={"offering_id": offering, "qty": "10",
                  "total_cost_idr": 120000, "occurred_at": "2026-11-28T00:00:00+07:00"}, headers=headers), 201)
            with_key = {**headers, "Idempotency-Key": "parity-sale"}
            body = {"lines": [{"offering_id": offering, "qty": "2", "total_price_idr": 29000}],
                    "occurred_at": "2026-11-28T00:01:00+07:00"}
            sale = check(client.post(f"{path}/sales", json=body, headers=with_key), 201)
            self.assertEqual(check(client.post(f"{path}/sales", json=body, headers=with_key), 201), sale)
            body["lines"][0]["qty"] = "3"
            cases.append(check(client.post(f"{path}/sales", json=body, headers=with_key), 409))
            report = check(client.get(f"{path}/reports/daily?date=2026-11-28", headers=headers), 200)["report"]
            metrics = tuple(report[field] for field in ("revenue_idr", "cogs_idr", "gross_profit_idr", "net_cash_flow_idr"))
            self.assertEqual(metrics, (29000, 24000, 5000, -91000))
            inv = report["ending_inventory"]["items"][0]
            self.assertEqual((inv["qty_remaining"], inv["value_idr"]), ("8", 96000))
            self.assertEqual(len(report["drill_down"]["sales"]), 1)
            ai_rev = check(client.post(f"{path}/reports/daily/ai-review", json={}, headers=headers), 200)["item"]
            self.assertTrue(ai_rev["read_only"])
            self.assertEqual(ai_rev["status"], "fallback")
            cfg = check(client.get(f"{path}/ai-review/config", headers=headers), 200)["item"]
            self.assertIn("configured", cfg)
            return cases, metrics

        legacy_actor, legacy_password = next(iter(SYNTHETIC_PRINCIPALS.items()))
        self.assertEqual(run(self.old, legacy_actor, legacy_password), run(self.new, "authorized", self.credentials["authorized"]))

    def test_ai_review_tenant_isolation_and_auth(self):
        def headers_for(identity):
            session = self.new.post("/v1/sessions", json={
                "actor_id": identity, "passcode": self.credentials[identity],
            }).json()["item"]
            return {"X-Session-Token": session["token"]}

        headers = headers_for("authorized")
        workspace = self.new.post("/v1/workspaces", headers=headers, json={"name": "Warung Padi"}).json()["item"]
        path = f"/v1/workspaces/{workspace['workspace_id']}"

        # 401 unauthenticated
        self.assertEqual(self.new.post(f"{path}/reports/daily/ai-review", json={}).status_code, 401)
        self.assertEqual(self.new.get(f"{path}/ai-review/config").status_code, 401)

        # 404 non-member (anti-enumeration)
        other = headers_for("other")
        self.assertEqual(self.new.post(f"{path}/reports/daily/ai-review", json={}, headers=other).status_code, 404)
        self.assertEqual(self.new.get(f"{path}/ai-review/config", headers=other).status_code, 404)

        # 200 authorized
        res = self.new.post(f"{path}/reports/daily/ai-review", json={}, headers=headers)
        self.assertEqual(res.status_code, 200)
        self.assertTrue(res.json()["item"]["read_only"])
        self.assertTrue(res.json()["item"]["ledger_unchanged"])

    def test_worksheet_validation_and_revisions(self):
        def headers_for(identity):
            session = self.new.post("/v1/sessions", json={
                "actor_id": identity, "passcode": self.credentials[identity],
            }).json()["item"]
            return {"X-Session-Token": session["token"]}

        headers = headers_for("authorized")
        workspace = self.new.post("/v1/workspaces", headers=headers, json={"name": "Warung Padi"}).json()["item"]
        path = f"/v1/workspaces/{workspace['workspace_id']}/worksheet"
        self.assertEqual(self.new.get(path).status_code, 401)
        self.assertEqual(self.new.put(path, json={}).status_code, 401)
        self.assertEqual(self.new.get(path, headers=headers).json()["item"],
                         {"cells": {}, "revision": 0, "can_edit": True})

        for cells in (
            {"100": {"0": {"v": 1}}}, {"0": {"26": {"v": 1}}},
            {"0": {"0": {"p": {"arbitrary": "data"}}}}, {"0": {"0": {"v": [1]}}},
        ):
            self.assertEqual(self.new.put(path, headers=headers, json={"cells": cells, "revision": 0}).status_code, 422)

        draft = {"cells": {"0": {"0": {"v": "Rencana", "t": 1}, "1": {"f": "=1+2"}}}, "revision": 0}
        for _ in range(2):
            saved = self.new.put(path, headers=headers, json=draft)
            self.assertEqual(saved.status_code, 200, saved.text)
            self.assertEqual(saved.json()["item"], {"revision": 1})
        self.assertEqual(self.new.put(path, headers=headers, json={"cells": {}, "revision": 0}).status_code, 409)

        other = headers_for("other")
        self.assertEqual(self.new.get(path, headers=other).status_code, 404)
        self.assertEqual(self.new.put(path, headers=other, json=draft).status_code, 404)
        app.state.service.add_membership(workspace["workspace_id"], "other")
        self.assertFalse(self.new.get(path, headers=other).json()["item"]["can_edit"])
        self.assertEqual(self.new.put(path, headers=other, json=draft).status_code, 403)
        app.state.service.revoke_membership(workspace["workspace_id"], "other")
        self.assertEqual(self.new.get(path, headers=other).status_code, 404)
        self.assertEqual(self.new.get(path, headers=headers).json()["item"]["cells"], draft["cells"])

    def test_production_fails_closed_and_no_demo_route(self):
        for mode in ("", "production", "typo"):
            with patch.dict(os.environ, MARKETSTUDIO_ENV=mode), self.assertRaises(RuntimeError):
                local_settings()
        for flag in ("MARKETSTUDIO_ENABLE_AI_STUBS", "MARKETSTUDIO_BOOTSTRAP", "MARKETSTUDIO_DATABASE_URL"):
            with patch.dict(os.environ, {flag: "1"}), self.assertRaises(RuntimeError):
                local_settings()
        actor, secret = next(iter(SYNTHETIC_PRINCIPALS.items()))
        result = self.new.post("/v1/sessions", json={"actor_id": actor, "passcode": secret})
        self.assertEqual(result.status_code, 401)
        self.assertEqual(result.headers["cache-control"], "no-store")
        self.assertEqual(self.new.post("/v1/workspaces/demo").status_code, 404)
        self.assertNotIn("/v1/workspaces/demo", self.new.get("/openapi.json").json()["paths"])

    def test_auth_and_onboarding_lifecycle(self):
        # 1. Register with valid 15-digit NPWP + business_name persistence
        valid_npwp = "01.234.567.4-901.000"
        reg_payload = {
            "full_name": "Ivano Wisnu",
            "business_name": "Toko Kopi Mandiri",
            "npwp": valid_npwp,
            "email": "ivano@marketstudio.id",
            "password": "Password123!",
        }
        res = self.new.post("/v1/auth/register", json=reg_payload)
        self.assertEqual(res.status_code, 201, res.text)
        reg_data = res.json()["item"]
        self.assertEqual(reg_data["email"], "ivano@marketstudio.id")
        self.assertEqual(reg_data["full_name"], "Ivano Wisnu")
        self.assertEqual(reg_data["pending_business_name"], "Toko Kopi Mandiri")
        self.assertIn("verification_token", reg_data)
        v_token = reg_data["verification_token"]

        # Duplicate register fails 409
        self.assertEqual(self.new.post("/v1/auth/register", json=reg_payload).status_code, 409)

        # 2. Verify Email (preserves pending_business_name across session reload before onboarding)
        res_v = self.new.post("/v1/auth/verify-email", json={"token": v_token})
        self.assertEqual(res_v.status_code, 200, res_v.text)
        self.assertTrue(res_v.json()["item"]["verified"])
        self.assertEqual(res_v.json()["item"]["pending_business_name"], "Toko Kopi Mandiri")
        sess_token = res_v.json()["item"]["session_token"]
        auth_header = {"Authorization": f"Bearer {sess_token}"}
        pre_sess = self.new.get("/v1/auth/session").json()["item"]
        self.assertFalse(pre_sess["has_workspace"])
        self.assertEqual(pre_sess["pending_business_name"], "Toko Kopi Mandiri")

        # 3. Check /v1/auth/me
        me_res = self.new.get("/v1/auth/me", headers=auth_header)
        self.assertEqual(me_res.status_code, 200)
        me_data = me_res.json()["item"]
        self.assertTrue(me_data["is_email_verified"])
        self.assertEqual(me_data["tax_identity"]["issuing_country"], "ID")
        self.assertEqual(len(me_data["workspaces"]), 0)

        # 4. Onboarding business (One Account, One Business)
        onboard_payload = {
            "business_name": "Toko Kopi Mandiri",
            "business_category": "F&B",
            "business_type": "goods",
            "country": "Indonesia",
            "currency": "IDR",
        }
        res_onboard = self.new.post("/v1/auth/onboarding", headers=auth_header, json=onboard_payload)
        self.assertEqual(res_onboard.status_code, 201, res_onboard.text)
        ws_id = res_onboard.json()["item"]["workspace_id"]

        # Duplicate onboarding fails 409 (One Account, One Business rule)
        self.assertEqual(self.new.post("/v1/auth/onboarding", headers=auth_header, json=onboard_payload).status_code, 409)

        # 5. Login
        login_res = self.new.post("/v1/auth/login", json={"email": "ivano@marketstudio.id", "password": "Password123!"})
        self.assertEqual(login_res.status_code, 200)
        self.assertEqual(login_res.json()["item"]["workspace"]["workspace_id"], ws_id)

        # 6. HttpOnly cookie session check does NOT leak raw token & logout revokes cookie + header
        sess_res = self.new.get("/v1/auth/session")
        self.assertEqual(sess_res.status_code, 200)
        self.assertNotIn("token", sess_res.json()["item"])
        self.assertTrue(sess_res.json()["item"]["authenticated"])

        same_origin = {"Origin": "http://testserver"}

        # 7. Profile validation & tenant isolation
        self.assertEqual(
            self.new.put(f"/v1/workspaces/{ws_id}/profile", headers=same_origin, json={"has_production": "false"}).status_code,
            422,
        )
        prof_res = self.new.put(
            f"/v1/workspaces/{ws_id}/profile",
            headers=same_origin,
            json={"sector": "Kuliner", "business_model": "hybrid", "has_production": True, "has_expiry": True},
        )
        self.assertEqual(prof_res.status_code, 200)
        self.assertTrue(prof_res.json()["item"]["has_expiry"])

        # 8. FEFO batches, true FEFO deduction on sale & range report
        off = self.new.post(
            f"/v1/workspaces/{ws_id}/offerings",
            headers=same_origin,
            json={"name": "Susu", "offering_type": "goods", "unit": "liter", "unit_price_idr": 20000},
        ).json()["item"]["offering_id"]
        b_late = self.new.post(
            f"/v1/workspaces/{ws_id}/purchases",
            headers=same_origin,
            json={"offering_id": off, "qty": "2", "total_cost_idr": 30000, "expires_at": "2026-12-30"},
        ).json()["item"]["batch_id"]
        b_soon_payload = {"offering_id": off, "qty": "2", "total_cost_idr": 30000, "expires_at": "2026-12-10"}
        pur_headers = {**same_origin, "Idempotency-Key": "fefo-purchase-1"}
        pur_first = self.new.post(f"/v1/workspaces/{ws_id}/purchases", headers=pur_headers, json=b_soon_payload)
        self.assertEqual(pur_first.status_code, 201)
        b_soon = pur_first.json()["item"]["batch_id"]
        self.assertEqual(pur_first.json()["item"]["expires_at"], "2026-12-10")
        pur_replay = self.new.post(f"/v1/workspaces/{ws_id}/purchases", headers=pur_headers, json=b_soon_payload)
        self.assertEqual(pur_replay.status_code, 201)
        self.assertEqual(pur_replay.json()["item"]["batch_id"], b_soon)
        self.assertEqual(pur_replay.json()["item"]["expires_at"], "2026-12-10")
        batches = self.new.get(f"/v1/workspaces/{ws_id}/inventory/batches").json()["items"]
        self.assertEqual([b["expires_at"] for b in batches], ["2026-12-10", "2026-12-30"])

        # Selling 2 units deducts earliest-expiring batch first (FEFO)
        self.assertEqual(
            self.new.post(
                f"/v1/workspaces/{ws_id}/sales",
                headers=same_origin,
                json={"lines": [{"offering_id": off, "qty": "2", "total_price_idr": 40000}]},
            ).status_code,
            201,
        )
        batches_after = {b["batch_id"]: b["qty_remaining"] for b in self.new.get(f"/v1/workspaces/{ws_id}/inventory/batches").json()["items"]}
        self.assertEqual(batches_after[b_soon], "0")
        self.assertEqual(batches_after[b_late], "2")

        range_res = self.new.get(f"/v1/workspaces/{ws_id}/reports/range?days=7")
        self.assertEqual(range_res.status_code, 200)
        self.assertEqual(len(range_res.json()["item"]["series"]), 7)

        # 9. Cookie CSRF guard & browser client raw-token suppression + RBAC viewer 403
        csrf_fail = self.new.post(
            f"/v1/workspaces/{ws_id}/offerings",
            headers={"Origin": "https://evil.example", "Host": "testserver"},
            json={"name": "Bad", "offering_type": "goods", "unit": "pcs", "unit_price_idr": 1000},
        )
        self.assertEqual(csrf_fail.status_code, 403)
        self.assertEqual(csrf_fail.json()["code"], "csrf_origin_mismatch")

        viewer_sess = self.new.post(
            "/v1/sessions",
            json={"actor_id": "other", "passcode": self.credentials["other"]},
        ).json()["item"]["token"]
        app.state.service.add_membership(ws_id, "other", role="viewer")
        v_headers = {"Authorization": f"Bearer {viewer_sess}"}
        for endpoint, body in (
            (f"/v1/workspaces/{ws_id}/offerings", {"name": "Teh", "offering_type": "goods", "unit": "pcs", "unit_price_idr": 5000}),
            (f"/v1/workspaces/{ws_id}/purchases", {"offering_id": off, "qty": "1", "total_cost_idr": 1000}),
            (f"/v1/workspaces/{ws_id}/offerings/{off}/pricing", {"new_price_idr": 21000}),
            (f"/v1/workspaces/{ws_id}/offerings/{off}/archive", {}),
            (f"/v1/workspaces/{ws_id}/offerings/{off}/unarchive", {}),
        ):
            self.assertEqual(self.new.post(endpoint, headers=v_headers, json=body).status_code, 403)

        browser_login = self.new.post(
            "/v1/auth/login",
            headers={"x-marketstudio-client": "browser"},
            json={"email": "ivano@marketstudio.id", "password": "Password123!"},
        )
        self.assertEqual(browser_login.status_code, 200)
        self.assertNotIn("token", browser_login.json()["item"])

        # Logout revokes both header and cookie sessions
        self.assertEqual(self.new.post("/v1/auth/logout", headers=auth_header).status_code, 200)
        self.assertEqual(self.new.get("/v1/auth/session", headers=auth_header).status_code, 401)

    def test_p0_9router_image_slice_v3_parity_and_isolation(self):
        import base64
        from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
        from app.creative import encode_png_rgb

        png_bytes = encode_png_rgb(8, 6, (bytes((37, 99, 235)) * 8) * 6)
        png_b64 = base64.b64encode(png_bytes).decode("ascii")
        seen_requests = []
        mock_mode = ["valid"]

        class _MockRouter(BaseHTTPRequestHandler):
            def log_message(self, format, *args):  # noqa: A002
                pass

            def do_POST(self):  # noqa: N802
                length = int(self.headers.get("Content-Length", "0"))
                body = json.loads(self.rfile.read(length).decode("utf-8")) if length else {}
                seen_requests.append({"path": self.path, "headers": dict(self.headers), "body": body})
                if mock_mode[0] == "http_429":
                    payload = json.dumps({"error": "rate_limited"}).encode("utf-8")
                    self.send_response(429)
                elif mock_mode[0] == "remote_url":
                    payload = json.dumps({"data": [{"url": "https://artifact.example.com/a.png"}]}).encode("utf-8")
                    self.send_response(200)
                else:
                    payload = json.dumps({"data": [{"b64_json": png_b64}]}).encode("utf-8")
                    self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)

        router = ThreadingHTTPServer(("127.0.0.1", 0), _MockRouter)
        router_thread = threading.Thread(target=router.serve_forever, daemon=True)
        router_thread.start()
        self.addCleanup(router_thread.join)
        self.addCleanup(router.server_close)
        self.addCleanup(router.shutdown)

        def headers_for(identity):
            session = self.new.post("/v1/sessions", json={
                "actor_id": identity, "passcode": self.credentials[identity],
            }).json()["item"]
            return {"X-Session-Token": session["token"]}

        # Unauthenticated /v1/models/image -> 401
        self.assertEqual(self.new.get("/v1/models/image").status_code, 401)
        self.assertEqual(self.old.get("/v1/models/image").status_code, 401)

        headers = headers_for("authorized")
        other = headers_for("other")
        models_new = self.new.get("/v1/models/image", headers=headers)
        self.assertEqual(models_new.status_code, 200)
        self.assertEqual(models_new.headers["cache-control"], "no-store")
        self.assertEqual(
            models_new.json()["data"],
            [{"id": "ag/gemini-3.1-flash-image", "object": "model", "owned_by": "ag"}],
        )

        legacy_actor, legacy_password = next(iter(SYNTHETIC_PRINCIPALS.items()))
        old_tok = self.old.post("/v1/sessions", json={"actor_id": legacy_actor, "passcode": legacy_password}).json()["item"]["token"]
        models_old = self.old.get("/v1/models/image", headers={"X-Session-Token": old_tok})
        self.assertEqual(models_old.status_code, 200)
        self.assertEqual(models_old.json()["data"], models_new.json()["data"])

        ws = self.new.post("/v1/workspaces", headers=headers, json={"name": "Warung Padi"}).json()["item"]
        gen_path = f"/v1/workspaces/{ws['workspace_id']}/images/generations"

        # 401 unauthenticated, 404 non-member, 403 viewer
        self.assertEqual(self.new.post(gen_path, json={"prompt": "poster kopi"}).status_code, 401)
        self.assertEqual(self.new.post(gen_path, headers=other, json={"prompt": "poster kopi"}).status_code, 404)
        app.state.service.add_membership(ws["workspace_id"], "other", role="viewer")
        self.assertEqual(self.new.post(gen_path, headers=other, json={"prompt": "poster kopi"}).status_code, 403)

        router_url = f"http://127.0.0.1:{router.server_port}/v1/chat/completions"
        with patch.dict(os.environ, {
            "NINE_ROUTER_IMAGE_MODEL": "ag/gemini-3.1-flash-image",
            "MARKETSTUDIO_9ROUTER_URL": router_url,
            "MARKETSTUDIO_9ROUTER_API_KEY": "v3-secret-key",
        }):
            ok = self.new.post(gen_path, headers=headers, json={"prompt": "poster produk kopi", "model": "ag/gemini-3.1-flash-image"})
            self.assertEqual(ok.status_code, 200, ok.text)
            item = ok.json()["item"]
            self.assertEqual(item["model"], "ag/gemini-3.1-flash-image")
            self.assertEqual(item["mime_type"], "image/png")
            self.assertTrue(item["ephemeral"])
            self.assertFalse(item["persisted"])
            self.assertEqual(len(seen_requests), 1)
            self.assertEqual(seen_requests[0]["path"], "/v1/images/generations")
            self.assertEqual(seen_requests[0]["body"]["model"], "ag/gemini-3.1-flash-image")

            mock_mode[0] = "http_429"
            rate_limited = self.new.post(gen_path, headers=headers, json={"prompt": "poster produk kopi"})
            self.assertEqual(rate_limited.status_code, 429)
            self.assertEqual(rate_limited.json()["code"], "image_provider_rate_limited")

            mock_mode[0] = "remote_url"
            rejected_url = self.new.post(gen_path, headers=headers, json={"prompt": "poster produk kopi"})
            self.assertEqual(rejected_url.status_code, 502)
            self.assertEqual(rejected_url.json()["code"], "image_output_unsupported")



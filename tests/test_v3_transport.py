"""Exercise FastAPI against the legacy transport contract on separate databases."""
import json
import os
import queue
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

from app.domain import DomainError
from app.server import create_server
from app.service import SYNTHETIC_PRINCIPALS


class StreamQueueTest(unittest.TestCase):
    def test_backpressure_releases_producer_on_disconnect(self):
        from app.v3 import _queue_put_until_closed

        events = queue.Queue(maxsize=1)
        events.put(("event", "first"))
        closed = threading.Event()
        result = []
        producer = threading.Thread(target=lambda: result.append(_queue_put_until_closed(events, ("event", "second"), closed)))
        producer.start()
        self.assertTrue(producer.is_alive())
        closed.set()
        producer.join(timeout=1)
        self.assertFalse(producer.is_alive())
        self.assertEqual(result, [False])
        self.assertEqual(events.get_nowait(), ("event", "first"))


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
                             MARKETSTUDIO_V3_IDENTITIES=str(identities),
                             MARKETSTUDIO_TAX_IDENTITY_KEY="MDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDA=")
        self.addCleanup(context.stop)
        context.start()
        self.new = self.enterContext(TestClient(app, raise_server_exceptions=False))
        legacy = create_server(port=0, db_path=str(root / "legacy.sqlite"), quiet_logs=True)
        self.legacy_service = legacy.service
        worker = threading.Thread(target=legacy.serve_forever, daemon=True)
        worker.start()
        self.addCleanup(worker.join)
        self.addCleanup(legacy.server_close)
        self.addCleanup(legacy.shutdown)
        self.old = self.enterContext(httpx.Client(base_url=f"http://127.0.0.1:{legacy.server_port}"))

    def test_catalog_import_pending_is_scoped_and_single_flight(self):
        from concurrent.futures import ThreadPoolExecutor
        from app.jobs import JobWorker

        def headers_for(actor):
            login = self.new.post("/v1/sessions", json={"actor_id": actor, "passcode": self.credentials[actor]})
            return {"X-Session-Token": login.json()["item"]["token"]}

        headers = headers_for("authorized")
        outsider = headers_for("other")
        workspace = self.new.post("/v1/workspaces", headers=headers, json={"name": "Impor grid"}).json()["item"]["workspace_id"]
        path = f"/v1/workspaces/{workspace}/offerings/import-jobs"
        body = {"rows": [{"name": "Kopi", "unit": "pcs", "offering_type": "goods", "unit_price_idr": 15000}]}

        def submit(key):
            return self.new.post(path, headers={**headers, "Idempotency-Key": key}, json=body)

        with ThreadPoolExecutor(max_workers=2) as pool:
            first, second = list(pool.map(submit, ("tab-one", "tab-two")))
        self.assertEqual(sorted([first.status_code, second.status_code]), [202, 409])
        winner, rejected = (first, second) if first.status_code == 202 else (second, first)
        self.assertEqual(rejected.json()["code"], "catalog_import_active")
        job_id = winner.json()["item"]["job_id"]
        key = "tab-one" if first.status_code == 202 else "tab-two"
        self.assertEqual(submit(key).json()["item"]["job_id"], job_id)
        active_job = self.new.get(f"{path}/active", headers=headers)
        self.assertEqual(active_job.status_code, 200, active_job.text)
        self.assertEqual(active_job.json()["item"]["job_id"], job_id)
        self.assertEqual(self.new.get(f"{path}/active", headers=outsider).status_code, 404)

        JobWorker(app.state.service).run_once()
        self.assertIsNone(self.new.get(f"{path}/active", headers=headers).json()["item"])
        self.assertEqual(submit("new-import").status_code, 202)

    def test_job_results_require_current_capabilities(self):
        service = app.state.service
        owner = service.provision_admin_user(full_name="Owner", email="jobs-owner@example.test", password="ParityOnly123", workspace_name="Jobs")
        admin = service.provision_admin_user(full_name="Admin", email="jobs-admin@example.test", password="ParityOnly123")
        member = service.provision_admin_user(full_name="Member", email="jobs-member@example.test", password="ParityOnly123")
        outsider = service.provision_admin_user(full_name="Outsider", email="jobs-outsider@example.test", password="ParityOnly123")
        service.provision_super_admin(admin["user_id"])
        workspace = owner["workspace"]["workspace_id"]
        service.add_membership(workspace, member["user_id"], role="viewer")
        token = service.login_user({"email": owner["email"], "password": "ParityOnly123"})["token"]
        headers = {"X-Session-Token": token}
        def user_headers(user):
            return {"X-Session-Token": service.login_user({"email": user["email"], "password": "ParityOnly123"})["token"]}
        member_headers, outside_headers = user_headers(member), user_headers(outsider)
        for kind, capability in (("creative.poster_image", "creative.read"), ("catalog.bulk_import", "products.read")):
            job = service.enqueue_job(kind, {}, workspace_id=workspace, created_by=owner["user_id"])
            with service._tx(immediate=True) as conn:
                conn.execute("UPDATE jobs SET status = 'succeeded', result_json = ? WHERE job_id = ?",
                             (json.dumps({"marker": "private-result"}), job["job_id"]))
            url = f"/v1/workspaces/{workspace}/jobs/{job['job_id']}"
            self.assertEqual(self.new.get(url, headers=headers).status_code, 200)
            self.assertEqual(self.new.get(url, headers=member_headers).status_code, 200)
            self.assertEqual(self.new.get(url, headers=outside_headers).status_code, 404)
            service.set_user_entitlement(admin["user_id"], owner["user_id"], capability, False, "Test revocation")
            denied = self.new.get(url, headers=headers)
            self.assertEqual(denied.status_code, 403)
            self.assertNotIn("private-result", denied.text)
            self.assertEqual(self.new.get(url, headers=member_headers).status_code, 200)
            service.set_user_entitlement(admin["user_id"], owner["user_id"], capability, True, "Test restoration")
            self.assertEqual(self.new.get(url, headers=headers).status_code, 200)

        import_url = f"/v1/workspaces/{workspace}/offerings/import-jobs"
        body = {"rows": [{"name": "Kopi", "unit": "pcs", "offering_type": "goods", "unit_price_idr": 1000}]}
        keyed = {**headers, "Idempotency-Key": "import-replay"}
        submitted = self.new.post(import_url, headers=keyed, json=body)
        self.assertEqual(submitted.status_code, 202, submitted.text)
        job_id = submitted.json()["item"]["job_id"]
        with service._tx(immediate=True) as conn:
            conn.execute("UPDATE jobs SET status = 'succeeded', result_json = ? WHERE job_id = ?",
                         (json.dumps({"marker": "private-result"}), job_id))
        service.set_user_entitlement(admin["user_id"], owner["user_id"], "products.read", False, "Test replay")
        self.assertEqual(self.new.post(import_url, headers=keyed, json=body).status_code, 403)
        self.assertEqual(self.new.get(f"{import_url}/active", headers=headers).status_code, 403)
        self.assertEqual(self.new.post(f"{import_url}/{job_id}/retry-failed", headers=headers, json={}).status_code, 403)
        service.set_user_entitlement(admin["user_id"], owner["user_id"], "products.read", True, "Restore access")
        poster_url = f"/v1/workspaces/{workspace}/creative-image-jobs"
        poster_body = {"asset_id": "image-fixture", "offering_id": "off-fixture", "style": "studio"}
        poster_headers = {**headers, "Idempotency-Key": "poster-replay"}
        poster = self.new.post(poster_url, headers=poster_headers, json=poster_body)
        self.assertEqual(poster.status_code, 202, poster.text)
        with service._tx(immediate=True) as conn:
            conn.execute("UPDATE jobs SET status = 'succeeded', result_json = ? WHERE job_id = ?",
                         (json.dumps({"marker": "private-result"}), poster.json()["item"]["job_id"]))
        service.set_user_entitlement(admin["user_id"], owner["user_id"], "creative.read", False, "Test poster replay")
        self.assertEqual(self.new.post(poster_url, headers=poster_headers, json=poster_body).status_code, 403)
        service.set_user_entitlement(admin["user_id"], owner["user_id"], "creative.read", True, "Restore access")
        service.set_user_entitlement(admin["user_id"], owner["user_id"], "products.read", False, "Test poster replay")
        self.assertEqual(self.new.post(poster_url, headers=poster_headers, json=poster_body).status_code, 403)

    def test_transaction_reversal_is_atomic_idempotent_and_reported(self):
        session = self.new.post("/v1/sessions", json={"actor_id": "authorized", "passcode": self.credentials["authorized"]})
        headers = {"X-Session-Token": session.json()["item"]["token"]}
        ws = self.new.post("/v1/workspaces", headers=headers, json={"name": "Warung Koreksi"}).json()["item"]["workspace_id"]
        path = f"/v1/workspaces/{ws}"
        product = self.new.post(f"{path}/offerings", headers=headers, json={
            "name": "Kopi Koreksi", "offering_type": "goods", "unit": "pcs", "unit_price_idr": 9000,
        }).json()["item"]["offering_id"]

        def buy():
            response = self.new.post(f"{path}/purchases", headers=headers, json={
                "offering_id": product, "qty": "4", "total_cost_idr": 12000,
            })
            self.assertEqual(response.status_code, 201, response.text)
            return response.json()["item"]["purchase_id"]

        original_purchase = buy()
        sale = self.new.post(f"{path}/sales", headers=headers, json={"lines": [{"offering_id": product, "qty": "1"}]})
        self.assertEqual(sale.status_code, 201, sale.text)
        sid = sale.json()["item"]["sale_id"]

        def reverse(kind, identifier, key, reason="Salah catat"):
            return self.new.post(f"{path}/transactions/{kind}/{identifier}/reverse",
                                 headers={**headers, "Idempotency-Key": key}, json={"reason": reason})

        with app.state.service._tx(immediate=True) as conn:
            move = dict(conn.execute("SELECT * FROM stock_movements WHERE workspace_id = ? AND reference_type = 'sale' AND reference_id = ?", (ws, sid)).fetchone())
            conn.execute("DELETE FROM stock_movements WHERE movement_id = ?", (move["movement_id"],))
        self.assertEqual(reverse("sale", sid, "missing-stock").status_code, 409)
        with app.state.service._tx(immediate=True) as conn:
            self.assertEqual(conn.execute("SELECT COUNT(*) AS n FROM transaction_reversals").fetchone()["n"], 0)
            self.assertEqual(conn.execute("SELECT qty_on_hand FROM inventory_pools WHERE workspace_id = ? AND offering_id = ?", (ws, product)).fetchone()["qty_on_hand"], "3")
            columns = list(move)
            conn.execute(f"INSERT INTO stock_movements ({', '.join(columns)}) VALUES ({', '.join('?' for _ in columns)})", tuple(move.values()))
            conn.execute("UPDATE stock_movements SET qty_delta = '-2' WHERE movement_id = ?", (move["movement_id"],))
        self.assertEqual(reverse("sale", sid, "wrong-stock").status_code, 409)
        with app.state.service._tx(immediate=True) as conn:
            conn.execute("UPDATE stock_movements SET qty_delta = ? WHERE movement_id = ?", (move["qty_delta"], move["movement_id"]))

        blocked = reverse("purchase", original_purchase, "blocked")
        self.assertEqual(blocked.status_code, 409, blocked.text)
        outsider = self.new.post("/v1/sessions", json={"actor_id": "other", "passcode": self.credentials["other"]})
        foreign = self.new.post(f"{path}/transactions/sale/{sid}/reverse", headers={
            "X-Session-Token": outsider.json()["item"]["token"], "Idempotency-Key": "cross-tenant",
        }, json={"reason": "Percobaan lintas ruang"})
        self.assertIn(foreign.status_code, (403, 404))
        with app.state.service._tx(immediate=True) as conn:
            conn.execute("""CREATE TRIGGER reject_reversal_cash BEFORE INSERT ON cash_movements
                            WHEN NEW.reference_type = 'transaction_reversal' BEGIN SELECT RAISE(ABORT, 'fixture'); END""")
        self.assertEqual(reverse("sale", sid, "reverse-sale").status_code, 500)
        with app.state.service._tx(immediate=True) as conn:
            self.assertEqual(conn.execute("SELECT COUNT(*) AS n FROM transaction_reversals").fetchone()["n"], 0)
            self.assertEqual(conn.execute("SELECT qty_remaining FROM inventory_batches WHERE purchase_id = ?",
                                          (original_purchase,)).fetchone()["qty_remaining"], "3")
            conn.execute("DROP TRIGGER reject_reversal_cash")
        sale_reverse = reverse("sale", sid, "reverse-sale")
        self.assertEqual(sale_reverse.status_code, 201, sale_reverse.text)
        self.assertEqual(sale_reverse.json()["item"], reverse("sale", sid, "reverse-sale").json()["item"])
        self.assertEqual(reverse("sale", sid, "reverse-sale", "Berbeda").status_code, 409)
        self.assertEqual(reverse("sale", sid, "new-key").status_code, 409)
        refund = reverse("purchase", buy(), "reverse-purchase")
        self.assertEqual(refund.status_code, 201, refund.text)

        report = self.new.get(f"{path}/reports/daily", headers=headers).json()["report"]
        self.assertEqual((report["revenue_idr"], report["cogs_idr"], report["net_cash_flow_idr"]), (0, 0, -12000))
        self.assertEqual(report["ending_inventory"]["total_value_idr"], 12000)
        self.assertEqual(report["ending_inventory"]["total_qty"], "4")
        self.assertEqual(len(report["drill_down"]["transaction_reversals"]), 2)
        self.assertEqual(report["drill_down"]["sales"][0]["total_revenue_idr"], 9000)
        self.assertEqual(len(report["drill_down"]["purchases"]), 2)
        for suffix in ("", f"&offering_id={product}"):
            route = f"{path}/reports/range?days=1{suffix}"
            response = self.new.get(route, headers=headers)
            self.assertEqual(response.status_code, 200, response.text)
            series = response.json()["item"]["series"]
            self.assertEqual((series[0]["revenue_idr"], series[0]["cogs_idr"]), (0, 0))
        with app.state.service._tx() as conn:
            pool = conn.execute("SELECT * FROM inventory_pools WHERE workspace_id = ? AND offering_id = ?", (ws, product)).fetchone()
            self.assertEqual((pool["qty_on_hand"], pool["total_value_idr"]), ("4", 12000))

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

    def test_export_poster_requires_current_preview_and_workspace_access(self):
        import base64

        def authenticate(identity):
            session = self.new.post("/v1/sessions", json={"actor_id": identity, "passcode": self.credentials[identity]})
            self.assertEqual(session.status_code, 201, session.text)
            return {"X-Session-Token": session.json()["item"]["token"]}

        headers = authenticate("authorized")
        workspace = self.new.post("/v1/workspaces", headers=headers, json={"name": "Toko Poster"}).json()["item"]
        path = f"/v1/workspaces/{workspace['workspace_id']}"
        assets = self.new.get(f"{path}/creative-assets", headers=headers).json()["items"]
        created = self.new.post(f"{path}/creative-drafts", headers=headers, json={
            "title": "Poster Kopi", "headline": "Kopi pilihan", "asset_id": assets[0]["asset_id"],
        })
        self.assertEqual(created.status_code, 201, created.text)
        draft = f"{path}/creative-drafts/{created.json()['item']['draft_id']}"
        for fmt in ("svg", "png"):
            preview = self.new.post(f"{draft}/preview", headers=headers, json={"format": fmt})
            self.assertEqual(preview.status_code, 200, preview.text)
            item = preview.json()["item"]
            body = {"format": fmt, "expected_version": item["draft"]["version"],
                    "expected_revision_hash": item["draft"]["revision_hash"], "preview_sha256": item["preview_sha256"]}
            exported = self.new.post(f"{draft}/export", headers=headers, json=body)
            self.assertEqual(exported.status_code, 200)
            self.assertEqual(exported.content, base64.b64decode(item["preview_data_url"].split(",", 1)[1]))
            self.assertIn(f'.{fmt}"', exported.headers["content-disposition"])
        denied = self.new.post(f"{draft}/export", headers=authenticate("other"), json=body)
        self.assertIn(denied.status_code, (403, 404))
        edited = self.new.put(draft, headers=headers, json={"headline": "Judul baru", "expected_version": body["expected_version"]})
        self.assertEqual(edited.status_code, 200, edited.text)
        self.assertEqual(self.new.post(f"{draft}/export", headers=headers, json=body).status_code, 409)

    def test_catalog_photo_poster_keeps_snapshot_and_editable_layers(self):
        import base64
        from io import BytesIO
        from PIL import Image

        def jpeg(color):
            buffer = BytesIO()
            Image.new("RGB", (90, 60), color).save(buffer, "JPEG")
            return "data:image/jpeg;base64," + base64.b64encode(buffer.getvalue()).decode()

        session = self.new.post("/v1/sessions", json={
            "actor_id": "authorized", "passcode": self.credentials["authorized"],
        })
        headers = {"X-Session-Token": session.json()["item"]["token"]}
        workspace = self.new.post("/v1/workspaces", headers=headers, json={"name": "Poster Foto"}).json()["item"]
        ws = workspace["workspace_id"]
        path = f"/v1/workspaces/{ws}"
        product = self.new.post(f"{path}/offerings", headers=headers, json={
            "name": "Kopi Foto", "offering_type": "goods", "unit": "pcs", "unit_price_idr": 22000,
        }).json()["item"]["offering_id"]
        photo_path = f"{path}/offerings/{product}/photo"
        photo = jpeg("teal")
        self.assertEqual(self.new.put(photo_path, headers=headers, json={
            "original_data_url": photo, "preview_data_url": jpeg("black"),
        }).status_code, 200)
        vision_path = f"{path}/vision/catalog-photo"
        vision_body = {"offering_id": product, "prompt": "Deskripsikan produk"}
        consent = {"X-MarketStudio-AI-Consent": "1"}
        outsider = self.new.post("/v1/sessions", json={
            "actor_id": "other", "passcode": self.credentials["other"],
        }).json()["item"]["token"]
        with patch("app.ai_config.get_capability_model", return_value="fixture-vision"), patch(
            "app.chat_9router.require_configured_9router_chat",
            return_value=("http://127.0.0.1/v1/chat/completions", "fixture-vision", "", 5),
        ), patch("app.chat_9router._open_upstream_turn") as upstream:
            self.assertEqual(self.new.post(vision_path, headers=headers, json=vision_body).json()["code"],
                             "ai_consent_required")
            denied = self.new.post(vision_path, headers={**consent, "X-Session-Token": outsider}, json=vision_body)
            self.assertEqual(denied.status_code, 404, denied.text)
            upstream.assert_not_called()
            upstream.return_value = (BytesIO(json.dumps({
                "choices": [{"message": {"content": "Produk kopi"}}],
                "usage": {"total_tokens": 12},
            }).encode()), "fixture-vision")
            analyzed = self.new.post(vision_path, headers={**headers, **consent}, json=vision_body)
            self.assertEqual(analyzed.status_code, 200, analyzed.text)
            self.assertEqual(analyzed.json()["item"]["description"], "Produk kopi")
            upstream.assert_called_once()
            self.assertFalse(upstream.call_args.kwargs["include_tools"])

        response = self.new.post(f"{path}/creative-drafts", headers=headers, json={
            "title": "Kopi Foto", "headline": "Diskon Jumat", "use_product_photo": True,
            "offering_id": product, "price_label": "Rp 22.000",
        })
        self.assertEqual(response.status_code, 201, response.text)
        draft = response.json()["item"]
        self.assertEqual(draft["asset_source"], "catalog_photo")
        self.assertEqual(draft["offering_id"], product)
        mismatched = self.new.post(f"{path}/creative-drafts/caption", headers=headers, json={
            "asset_id": draft["asset_id"], "offering_id": "off_other", "tone": "friendly", "mode": "manual",
        })
        self.assertEqual(mismatched.status_code, 422, mismatched.text)
        self.assertEqual(mismatched.json()["code"], "photo_product_mismatch")
        url = f"{path}/creative-drafts/{draft['draft_id']}"
        preview = self.new.post(f"{url}/preview", headers=headers, json={"format": "svg"}).json()["item"]
        svg = base64.b64decode(preview["preview_data_url"].split(",", 1)[1])
        import re
        embedded = base64.b64decode(re.search(rb'href="data:image/png;base64,([A-Za-z0-9+/=]+)', svg)[1])
        with Image.open(BytesIO(embedded)) as image:
            self.assertEqual(image.size, (90, 60))
            self.assertGreater(image.getpixel((0, 0))[1], 100)
        self.assertIn(b"Rp 22.000", svg)
        self.assertEqual(self.new.delete(photo_path, headers=headers).status_code, 200)
        unchanged = self.new.post(f"{url}/preview", headers=headers, json={"format": "svg"}).json()["item"]
        self.assertEqual(unchanged["preview_sha256"], preview["preview_sha256"])
        from app.ai_image import StubImageProvider
        from app.jobs import JobWorker
        from app import quota

        payload = {"asset_id": f"img_{'a' * 32}", "offering_id": product, "style": "studio",
                   "background_effects": ["dew", "shadow"], "background_instructions": "Warm light from the right"}
        queue_path = f"{path}/creative-image-jobs"
        self.assertEqual(self.new.post(queue_path, headers=headers, json=payload).status_code, 403)
        consent = {**headers, "X-MarketStudio-AI-Consent": "1"}
        rejected = self.new.post(queue_path, headers=consent, json={**payload, "background_instructions": "a" * 401})
        self.assertEqual(rejected.status_code, 422)
        self.assertEqual(rejected.json()["code"], "invalid_poster_instructions")
        queued = self.new.post(queue_path, headers=consent, json=payload)
        self.assertEqual(queued.status_code, 202, queued.text)

        class CapturingStub(StubImageProvider):
            prompt = ""

            def generate(self, prompt):
                self.prompt = prompt
                return super().generate(prompt)

        provider = CapturingStub("valid")
        with patch("app.service.configured_provider", return_value=provider):
            worker = JobWorker(app.state.service)
            worker.run_once()
            self.assertIn("condensation", provider.prompt)
            self.assertIn("Warm light from the right", provider.prompt)
            self.assertIn("natural shadow", provider.prompt)
            self.assertNotIn("Kopi Foto", provider.prompt)
        job_id = queued.json()["item"]["job_id"]
        self.assertEqual(app.state.service.get_job(job_id)["status"], "succeeded")
        with app.state.service._tx() as conn:
            usage = conn.execute("SELECT committed FROM ai_daily_usage WHERE workspace_id = ? AND day = ? AND operation = ?",
                                 (ws, quota.jakarta_day(), "image")).fetchone()
            self.assertEqual(usage["committed"], 1)
        saved_preview = self.new.post(f"{url}/preview", headers=headers, json={"format": "png"}).json()["item"]
        temporary = self.new.post(f"{url}/preview", headers=headers, json={"format": "png", "changes": {
            "expected_version": 1, "headline": "Belum disimpan",
            "layer_layout": {"headline": {"x": 10, "y": 15, "scale": 125}},
        }})
        self.assertEqual(temporary.status_code, 200, temporary.text)
        self.assertTrue(temporary.json()["item"]["temporary"])
        not_exportable = self.new.post(f"{url}/export", headers=headers, json={
            "format": "png", "expected_version": 1, "preview_sha256": temporary.json()["item"]["preview_sha256"],
        })
        self.assertNotEqual(not_exportable.status_code, 200)
        saved_export = self.new.post(f"{url}/export", headers=headers, json={
            "format": "png", "expected_version": 1, "preview_sha256": saved_preview["preview_sha256"],
        })
        self.assertEqual(saved_export.status_code, 200, saved_export.text)
        unchanged_draft = self.new.get(f"{path}/creative-drafts", headers=headers).json()["items"][0]
        self.assertEqual(unchanged_draft["headline"], "Diskon Jumat")
        self.assertEqual(unchanged_draft["version"], 1)
        stale = self.new.post(f"{url}/preview", headers=headers, json={"format": "png", "changes": {
            "expected_version": 2, "headline": "Tidak valid",
        }})
        self.assertEqual(stale.status_code, 409, stale.text)
        denied_preview = self.new.post(f"{url}/preview", headers={"X-Session-Token": outsider}, json={
            "format": "png", "changes": {"expected_version": 1, "headline": "Tidak boleh"},
        })
        self.assertEqual(denied_preview.status_code, 404, denied_preview.text)
        edited = self.new.put(url, headers=headers, json={
            "price_label": "Rp 20.000", "photo_layout": {"position": "right", "scale": 65},
            "layer_layout": {"headline": {"x": 10, "y": 15, "scale": 125},
                             "background": {"x": 10, "y": 40, "scale": 50},
                             "photo": {"x": 50, "y": 10, "scale": 75}},
            "background_asset_id": payload["asset_id"], "expected_version": 1,
        })
        self.assertEqual(edited.status_code, 200, edited.text)
        self.assertEqual(edited.json()["item"]["photo_layout"], {"position": "right", "scale": 65})
        self.assertEqual(edited.json()["item"]["layer_layout"]["headline"], {"x": 10, "y": 15, "scale": 125})
        for fmt in ("svg", "png"):
            latest = self.new.post(f"{url}/preview", headers=headers, json={"format": fmt}).json()["item"]
            export = self.new.post(f"{url}/export", headers=headers, json={
                "format": fmt, "expected_version": 2, "preview_sha256": latest["preview_sha256"],
            })
            self.assertEqual(export.status_code, 200)
            self.assertEqual(export.content, base64.b64decode(latest["preview_data_url"].split(",", 1)[1]))
            if fmt == "svg":
                self.assertEqual(export.content.count(b"data:image/png;base64,"), 2)
                self.assertIn(b'translate(64 120) scale(1.25) translate(-40 -192)', export.content)
                self.assertIn(b'translate(64 320) scale(0.5) translate(-42 -268)', export.content)
                self.assertIn(b'translate(320 80) scale(0.75)', export.content)
            else:
                with Image.open(BytesIO(export.content)) as image:
                    self.assertEqual(image.size, (640, 800))
                    self.assertNotEqual(image.getpixel((70, 325)), (248, 250, 252))
        invalid_layers = self.new.put(url, headers=headers, json={
            "layer_layout": {"headline": {"x": 10, "y": 15, "scale": True}}, "expected_version": 2,
        })
        self.assertEqual(invalid_layers.status_code, 422, invalid_layers.text)
        invalid_layout = self.new.put(url, headers=headers, json={
            "photo_layout": {"position": "free", "scale": 65, "x": 101, "y": 20}, "expected_version": 2,
        })
        self.assertEqual(invalid_layout.status_code, 422, invalid_layout.text)
        repositioned = self.new.put(url, headers=headers, json={
            "photo_layout": {"position": "free", "scale": 65, "x": 25, "y": 75}, "expected_version": 2,
        })
        self.assertEqual(repositioned.status_code, 200, repositioned.text)
        self.assertEqual(repositioned.json()["item"]["photo_layout"],
                         {"position": "free", "scale": 65, "x": 25, "y": 75})
        self.assertEqual(repositioned.json()["item"]["layer_layout"], edited.json()["item"]["layer_layout"])
        free_svg = self.new.post(f"{url}/preview", headers=headers, json={"format": "svg"}).json()["item"]
        rendered = base64.b64decode(free_svg["preview_data_url"].split(",", 1)[1])
        self.assertIn(b'<image x="130" y="340" width="230" height="153"', rendered)
        with app.state.service._tx(immediate=True) as conn:
            conn.execute(
                "INSERT INTO ai_quota_overrides (principal, operation, daily_limit, updated_by, updated_at) VALUES (?, 'image', 2, ?, ?)",
                ("authorized", "fixture", quota.jakarta_day()),
            )
        automatic = {"asset_id": f"img_{'b' * 32}", "offering_id": product, "style": "studio",
                     "automatic_draft": {"draft_id": draft["draft_id"], "version": 3}}
        self.assertEqual(self.new.post(queue_path, headers=headers, json=automatic).status_code, 403)
        stale = self.new.post(queue_path, headers=consent, json={
            **automatic, "asset_id": f"img_{'c' * 32}", "automatic_draft": {**automatic["automatic_draft"], "version": 1},
        })
        self.assertEqual(stale.status_code, 202)
        planned = self.new.post(queue_path, headers=consent, json=automatic)
        self.assertEqual(planned.status_code, 202)
        provider.prompt = ""
        with patch("app.service.configured_provider", return_value=provider) as factory:
            worker.run_once()
            factory.assert_not_called()
            worker.run_once()
            factory.assert_called_once()
        self.assertEqual(app.state.service.get_job(stale.json()["item"]["job_id"])["status"], "failed")
        self.assertEqual(app.state.service.get_job(planned.json()["item"]["job_id"])["status"], "succeeded")
        self.assertRegex(provider.prompt, r"muted complementary palette around #[0-9A-F]{6}")
        self.assertIn("separate offer and call-to-action", provider.prompt)
        self.assertNotIn("Rp 20.000", provider.prompt)
        self.assertNotIn("data:image", provider.prompt)
        assets = self.new.get(f"{path}/creative-assets", headers=headers).json()["items"]
        self.assertNotIn("png", next(asset for asset in assets if asset["asset_id"] == draft["asset_id"]))

    def test_entitlement_changes_apply_to_reads_writes_and_replays_on_both_transports(self):
        for name, client, service in (
            ("legacy", self.old, self.legacy_service), ("v3", self.new, app.state.service),
        ):
            with self.subTest(transport=name):
                def actor_headers(account):
                    return {"X-Session-Token": service.login_user({
                        "email": account["email"], "password": "ParityOnly123",
                    })["token"]}

                owner = service.provision_admin_user(
                    full_name="Workspace Owner", email="owner@parity.test", password="ParityOnly123",
                    workspace_name="Transport Audit",
                )
                admin = service.provision_admin_user(
                    full_name="Super Admin", email="admin@parity.test", password="ParityOnly123",
                )
                owner_id, admin_id = owner["user_id"], admin["user_id"]
                service.provision_super_admin(admin_id)
                headers, admin_headers = actor_headers(owner), actor_headers(admin)
                path = f"/v1/workspaces/{owner['workspace']['workspace_id']}"
                product = {"name": "Layanan Uji", "offering_type": "service", "unit": "layanan",
                           "unit_price_idr": 15000, "service_cost_idr": 5000}
                created = client.post(f"{path}/offerings", json=product, headers=headers)
                self.assertEqual(created.status_code, 201, created.text)
                offering = created.json()["item"]["offering_id"]
                sale = {"lines": [{"offering_id": offering, "qty": "2", "total_price_idr": 30000}]}
                request_headers = {**headers, "Idempotency-Key": "transport-entitlement"}
                first = client.post(f"{path}/sales", json=sale, headers=request_headers)
                self.assertEqual(first.status_code, 201, first.text)
                self.assertEqual(first.json()["item"]["total_revenue_idr"], 30000)
                for route in ("offerings", "reports/daily", "creative-drafts"):
                    self.assertEqual(client.get(f"{path}/{route}", headers=admin_headers).status_code, 404)

                service.set_user_entitlement(admin_id, owner_id, "finance.read", False, "Transport audit")
                service.set_user_entitlement(admin_id, owner_id, "ai.review", False, "Transport audit")
                disclosed = client.get(f"{path}/offerings", headers=headers)
                self.assertEqual(disclosed.status_code, 200, disclosed.text)
                self.assertIsNone(disclosed.json()["items"][0]["service_cost_idr"])
                self.assertEqual(client.get(f"{path}/reports/daily", headers=headers).status_code, 403)
                self.assertEqual(client.get(f"{path}/ai-review/config", headers=headers).status_code, 403)
                replay = client.post(f"{path}/sales", json=sale, headers=request_headers)
                self.assertEqual(replay.status_code, 201, replay.text)
                item = replay.json()["item"]
                self.assertEqual(item["sale_id"], first.json()["item"]["sale_id"])
                self.assertIsNone(item["total_revenue_idr"])
                self.assertIsNone(item["lines"][0]["revenue_idr"])
                self.assertIsNone(item["lines"][0]["cogs_idr"])
                service.set_user_entitlement(admin_id, owner_id, "transactions.create", False, "Transport audit")
                self.assertEqual(client.post(f"{path}/sales", json=sale, headers=request_headers).status_code, 403)
                if name == "v3":
                    capabilities = client.get(f"{path}/capabilities", headers=headers).json()["item"]
                    self.assertTrue(capabilities["products.read"])
                    self.assertFalse(capabilities["finance.read"])
                    self.assertFalse(capabilities["transactions.create"])
                    workbook = client.get(f"{path}/workbook", headers=headers)
                    self.assertEqual(workbook.status_code, 200, workbook.text)
                    projection = {sheet["id"]: sheet for sheet in workbook.json()["item"]["linked_sheets"]}
                    self.assertFalse(projection["ringkasan"]["materialized"])
                    self.assertTrue(projection["produk-jasa"]["materialized"])
                    service.set_user_entitlement(admin_id, owner_id, "spreadsheet.read", False, "Transport audit")
                    self.assertEqual(client.get(f"{path}/workbook", headers=headers).status_code, 403)
                    self.assertEqual(client.post(f"{path}/worksheet/export", json={}, headers=headers).status_code, 403)
                service.set_user_entitlement(admin_id, owner_id, "creative.read", False, "Transport audit")
                self.assertEqual(client.get(f"{path}/creative-drafts", headers=headers).status_code, 403)
                with service._tx() as conn:
                    self.assertEqual(conn.execute("SELECT COUNT(*) AS count FROM sales").fetchone()["count"], 1)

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
        report = range_res.json()["item"]
        self.assertEqual(len(report["series"]), 7)
        self.assertEqual(sum(point["revenue_idr"] for point in report["series"]), 40000)
        self.assertEqual(sum(point["purchases_count"] for point in report["series"]), 2)
        self.assertEqual(report["top_offerings"][0]["offering_id"], off)
        recent_sales = [item for item in report["recent_transactions"] if item["kind"] == "sale"]
        self.assertEqual(len(recent_sales), 1)
        self.assertEqual(recent_sales[0]["description"], "Susu (2 liter)")

        filtered_res = self.new.get(f"/v1/workspaces/{ws_id}/reports/range?days=7&offering_id={off}")
        self.assertEqual(filtered_res.status_code, 200)
        self.assertEqual(filtered_res.json()["item"], report)

        range_path = f"/v1/workspaces/{ws_id}/reports/range?days=7"
        with patch.object(app.state.service, "_tx", side_effect=DomainError(503, "database_unavailable", "Database unavailable")):
            unavailable = self.new.get(range_path)
        self.assertEqual(unavailable.status_code, 503)
        self.assertEqual(unavailable.json()["code"], "database_unavailable")
        restored = self.new.get(range_path)
        self.assertEqual(restored.status_code, 200)
        self.assertEqual(restored.json()["item"], report)

        archive_path = f"/v1/workspaces/{ws_id}/offerings/{off}/archive"
        restore_path = f"/v1/workspaces/{ws_id}/offerings/{off}/unarchive"
        self.assertEqual(self.new.post(archive_path, headers=same_origin, json={}).status_code, 422)
        self.assertEqual(self.new.post(archive_path, headers=same_origin, json={"reason": "Produk dihentikan"}).status_code, 200)
        self.assertEqual(self.new.post(restore_path, headers=same_origin, json={"reason": " "}).status_code, 422)
        self.assertEqual(self.new.post(restore_path, headers=same_origin, json={"reason": "Produk kembali"}).status_code, 200)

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

        # Kuota AI diuji terpisah; beri ruang agar beberapa generasi dalam satu hari uji tidak saling memblokir.
        limits = patch.dict("app.quota.DEFAULT_DAILY_LIMITS", {"chat": 1000, "image": 1000})
        limits.start()
        self.addCleanup(limits.stop)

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
        self.assertEqual(models_new.json()["data"], [])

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
            self.assertEqual(self.new.get("/v1/models/image", headers=headers).json()["data"],
                             [{"id": "ag/gemini-3.1-flash-image", "object": "model", "owned_by": "openai_compatible"}])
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
            self.assertEqual(rejected_url.json()["code"], "image_output_invalid")

    def test_p0_9router_chat_slice_v3_auth_streaming_and_tools(self):
        from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

        seen_requests = []
        mock_mode = ["sse_tool"]

        class _MockChatRouter(BaseHTTPRequestHandler):
            def log_message(self, format, *args):  # noqa: A002
                pass

            def do_POST(self):  # noqa: N802
                length = int(self.headers.get("Content-Length", "0"))
                body = json.loads(self.rfile.read(length).decode("utf-8")) if length else {}
                idx = len(seen_requests)
                seen_requests.append({"path": self.path, "headers": dict(self.headers), "body": body})
                if mock_mode[0] == "http_429":
                    payload = json.dumps({"error": "rate_limited"}).encode("utf-8")
                    self.send_response(429)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("Content-Length", str(len(payload)))
                    self.end_headers()
                    self.wfile.write(payload)
                    return

                if mock_mode[0] == "json_sim":
                    if idx == 0 or not any(m.get("role") == "tool" for m in body.get("messages", [])):
                        payload = json.dumps({
                            "choices": [{
                                "index": 0,
                                "message": {
                                    "role": "assistant",
                                    "content": None,
                                    "tool_calls": [{
                                        "id": "call_sim_v3",
                                        "type": "function",
                                        "function": {
                                            "name": "simulate_offering_price",
                                            "arguments": json.dumps({"selling_price_idr": 10000, "discount_percent": 20, "unit_cost_idr": 5000}),
                                        },
                                    }],
                                },
                                "finish_reason": "tool_calls",
                            }]
                        }).encode("utf-8")
                    else:
                        tool_msg = next(m for m in reversed(body["messages"]) if m.get("role") == "tool")
                        sim = json.loads(tool_msg["content"])
                        payload = json.dumps({
                            "choices": [{
                                "index": 0,
                                "message": {"role": "assistant", "content": f"Net Rp{sim['net_price_idr']:,}"},
                                "finish_reason": "stop",
                            }]
                        }).encode("utf-8")
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("Content-Length", str(len(payload)))
                    self.end_headers()
                    self.wfile.write(payload)
                    return

                if mock_mode[0] == "sse_slow":
                    self.send_response(200)
                    self.send_header("Content-Type", "text/event-stream")
                    self.end_headers()
                    try:
                        ch1 = json.dumps({"choices": [{"index": 0, "delta": {"content": "Satu "}, "finish_reason": None}]})
                        self.wfile.write(f"data: {ch1}\n\n".encode("utf-8"))
                        self.wfile.flush()
                        import time
                        time.sleep(1.0)
                        ch2 = json.dumps({"choices": [{"index": 0, "delta": {"content": "Dua"}, "finish_reason": "stop"}]})
                        self.wfile.write(f"data: {ch2}\n\ndata: [DONE]\n\n".encode("utf-8"))
                        self.wfile.flush()
                    except OSError:
                        pass
                    return

                # Default sse_tool
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream")
                self.end_headers()
                if not any(m.get("role") == "tool" for m in body.get("messages", [])):
                    ch = {
                        "choices": [{
                            "index": 0,
                            "delta": {
                                "tool_calls": [{
                                    "index": 0,
                                    "id": "call_snap_v3",
                                    "type": "function",
                                    "function": {"name": "get_daily_business_snapshot", "arguments": "{}"},
                                }]
                            },
                            "finish_reason": "tool_calls",
                        }]
                    }
                    self.wfile.write(b"data: " + json.dumps(ch).encode("utf-8") + b"\n\ndata: [DONE]\n\n")
                else:
                    tool_msg = next(m for m in reversed(body["messages"]) if m.get("role") == "tool")
                    snap = json.loads(tool_msg["content"])
                    rev = snap["metrics"]["revenue_idr"]
                    c1 = {"choices": [{"index": 0, "delta": {"content": "Omzet "}, "finish_reason": None}]}
                    c2 = {"choices": [{"index": 0, "delta": {"content": f"Rp{rev:,}"}, "finish_reason": "stop"}]}
                    self.wfile.write(b"data: " + json.dumps(c1).encode("utf-8") + b"\n\n")
                    self.wfile.write(b"data: " + json.dumps(c2).encode("utf-8") + b"\n\n")
                    self.wfile.write(b"data: [DONE]\n\n")
                self.wfile.flush()

        router = ThreadingHTTPServer(("127.0.0.1", 0), _MockChatRouter)
        router_thread = threading.Thread(target=router.serve_forever, daemon=True)
        router_thread.start()
        self.addCleanup(router_thread.join, 2.0)
        self.addCleanup(router.server_close)
        self.addCleanup(router.shutdown)

        def headers_for(identity):
            session = self.new.post("/v1/sessions", json={
                "actor_id": identity, "passcode": self.credentials[identity],
            }).json()["item"]
            return {"X-Session-Token": session["token"]}

        self.assertEqual(self.new.get("/v1/models/chat").status_code, 401)
        headers = headers_for("authorized")
        other = headers_for("other")

        with patch.dict(os.environ, {"NINE_ROUTER_CHAT_MODEL": ""}, clear=False):
            unconfigured_models = self.new.get("/v1/models/chat", headers=headers)
            self.assertEqual(unconfigured_models.status_code, 200)
            self.assertFalse(unconfigured_models.json()["configured"])
            self.assertEqual(unconfigured_models.json()["data"], [])

        ws = self.new.post("/v1/workspaces", headers=headers, json={"name": "Warung Chat"}).json()["item"]
        chat_path = f"/v1/workspaces/{ws['workspace_id']}/chat/completions"

        # 401 unauthenticated, 404 non-member, 403 CSRF origin mismatch on cookie auth
        self.assertEqual(self.new.post(chat_path, json={"messages": [{"role": "user", "content": "Halo"}]}).status_code, 401)
        self.assertEqual(self.new.post(chat_path, headers=other, json={"messages": [{"role": "user", "content": "Halo"}]}).status_code, 404)
        csrf_fail = self.new.post(
            chat_path,
            headers={"Origin": "https://evil.example", "Host": "testserver"},
            cookies={"ms_session": headers["X-Session-Token"]},
            json={"messages": [{"role": "user", "content": "Halo"}]},
        )
        self.assertEqual(csrf_fail.status_code, 403)
        self.assertEqual(csrf_fail.json()["code"], "csrf_origin_mismatch")

        # Read-only viewer membership allowed
        app.state.service.add_membership(ws["workspace_id"], "other", role="viewer")

        router_url = f"http://127.0.0.1:{router.server_port}"
        with patch.dict(os.environ, {"NINE_ROUTER_BASE_URL": router_url, "NINE_ROUTER_CHAT_MODEL": ""}, clear=False):
            missing_model = self.new.post(chat_path, headers=headers, json={"messages": [{"role": "user", "content": "Halo"}]})
            self.assertEqual(missing_model.status_code, 503)
            self.assertEqual(missing_model.json()["code"], "chat_provider_unconfigured")

        with patch.dict(os.environ, {
            "NINE_ROUTER_CHAT_MODEL": "ag/gemini-4-hydrogen-low",
            "NINE_ROUTER_BASE_URL": router_url,
            "NINE_ROUTER_API_KEY": "v3-chat-test-key",
        }):
            models = self.new.get("/v1/models/chat", headers=headers)
            self.assertEqual(models.status_code, 200)
            self.assertTrue(models.json()["configured"])
            self.assertEqual(models.json()["data"], [{"id": "ag/gemini-4-hydrogen-low", "object": "model", "owned_by": "ag"}])

            # Streaming SSE with tool loop (as viewer)
            with self.new.stream(
                "POST",
                chat_path,
                headers=other,
                json={
                    "messages": [{"role": "user", "content": "Berapa omzet hari ini?"}],
                    "context": {"studio": "intelligence", "summary_note": "Lihat ringkasan hari ini"},
                },
            ) as stream_resp:
                self.assertEqual(stream_resp.status_code, 200)
                self.assertIn("text/event-stream", stream_resp.headers["content-type"])
                self.assertEqual(stream_resp.headers["cache-control"], "no-store")
                body_text = "".join(stream_resp.iter_text())
            self.assertIn("event: tool_call", body_text)
            self.assertIn("get_daily_business_snapshot", body_text)
            self.assertIn("Omzet ", body_text)
            self.assertIn("Rp0", body_text)
            self.assertIn("event: done", body_text)
            self.assertEqual(seen_requests[0]["path"], "/v1/chat/completions")
            self.assertEqual(seen_requests[0]["body"]["model"], "ag/gemini-4-hydrogen-low")

            # Non-streaming JSON mode with simulation tool
            mock_mode[0] = "json_sim"
            sim_resp = self.new.post(
                chat_path,
                headers=headers,
                json={"messages": [{"role": "user", "content": "Simulasi harga"}], "stream": False},
            )
            self.assertEqual(sim_resp.status_code, 200, sim_resp.text)
            self.assertEqual(sim_resp.json()["item"]["message"]["content"], "Net Rp8,000")
            self.assertEqual(sim_resp.json()["item"]["tool_calls_executed"][0]["name"], "simulate_offering_price")

            # Real 429 provider error propagation
            mock_mode[0] = "http_429"
            rate_limited = self.new.post(chat_path, headers=headers, json={"messages": [{"role": "user", "content": "Halo"}]})
            self.assertEqual(rate_limited.status_code, 429)
            self.assertEqual(rate_limited.json()["code"], "chat_provider_rate_limited")

            # Early disconnect/cancel test
            mock_mode[0] = "sse_slow"
            with self.new.stream("POST", chat_path, headers=headers, json={"messages": [{"role": "user", "content": "Halo"}]}) as slow_resp:
                self.assertEqual(slow_resp.status_code, 200)
                first_chunk = ""
                for line in slow_resp.iter_lines():
                    if "Satu " in line:
                        first_chunk = line
                        break
                self.assertIn("Satu ", first_chunk)


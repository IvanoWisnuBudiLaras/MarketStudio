import os
import tempfile
import unittest
from importlib.util import find_spec
from pathlib import Path
from unittest.mock import patch

from app.db import init_db
from app.domain import DomainError
from app.service import BaselineService
V3_AVAILABLE = find_spec("fastapi") is not None and find_spec("httpx") is not None
if V3_AVAILABLE:
    from fastapi.testclient import TestClient

    from app.v3 import app


@unittest.skipUnless(V3_AVAILABLE, "Install the v3 extra to run admin API tests.")
class AdminAPITest(unittest.TestCase):
    def test_overview_requires_actual_super_admin_session(self):
        with tempfile.TemporaryDirectory() as directory:
            path = str(Path(directory) / "admin.sqlite")
            init_db(db_path=path)
            service = BaselineService(path)
            try:
                admin = service.provision_admin_user(full_name="Admin", email="admin@example.test", password="SandiKuat123!")
                user = service.provision_admin_user(full_name="User", email="user@example.test", password="SandiKuat123!")
                service.provision_super_admin(admin["user_id"])
                _, workspace = service.create_workspace({"name": "Ruang User", "business_type": "goods"}, actor=user["user_id"])
                workspace_id = workspace["workspace_id"]
                admin_token = service.login_user({"email": admin["email"], "password": "SandiKuat123!"})["token"]
                user_token = service.login_user({"email": user["email"], "password": "SandiKuat123!"})["token"]
                with patch.dict(os.environ, {"MARKETSTUDIO_ENV": "test", "MARKETSTUDIO_PUBLIC_MODE": "0"}), patch.object(app.state, "service", service, create=True), patch.object(app.state, "identities", {}, create=True), patch.object(app.state, "env_mode", "test", create=True), patch.object(app.state, "proxy_secret", None, create=True):
                    client = TestClient(app)
                    try:
                        self.assertEqual(client.get("/v1/admin/overview").status_code, 401)
                        denied = client.get("/v1/admin/overview", headers={"Authorization": f"Bearer {user_token}", "X-Role": "SUPER_ADMIN"})
                        self.assertEqual(denied.status_code, 403)
                        self.assertEqual(client.get("/v1/admin/users", headers={"Authorization": f"Bearer {user_token}"}).status_code, 403)
                        self.assertEqual(client.get("/v1/admin/audit", headers={"Authorization": f"Bearer {user_token}"}).status_code, 403)
                        self.assertEqual(client.get("/v1/admin/audit?category=security", headers={"Authorization": f"Bearer {user_token}"}).status_code, 403)
                        self.assertEqual(client.get("/v1/admin/workspaces", headers={"Authorization": f"Bearer {user_token}"}).status_code, 403)
                        self.assertEqual(client.get("/v1/admin/system", headers={"Authorization": f"Bearer {user_token}"}).status_code, 403)
                        allowed = client.get("/v1/admin/overview", headers={"Authorization": f"Bearer {admin_token}"})
                        self.assertEqual(allowed.status_code, 200)
                        self.assertEqual(allowed.json()["item"]["users"], 2)
                        system = client.get("/v1/admin/system", headers={"Authorization": f"Bearer {admin_token}"})
                        self.assertEqual(system.status_code, 200)
                        security_events = client.get("/v1/admin/audit?category=security", headers={"Authorization": f"Bearer {admin_token}"})
                        self.assertEqual(security_events.status_code, 200)
                        self.assertTrue(security_events.json()["item"]["items"])
                        self.assertTrue(all(event["action"].startswith(("security.", "auth.")) for event in security_events.json()["item"]["items"]))
                        self.assertEqual(client.get("/v1/admin/audit?category=unknown", headers={"Authorization": f"Bearer {admin_token}"}).status_code, 422)
                        activity = client.get("/v1/admin/audit?category=activity", headers={"Authorization": f"Bearer {admin_token}"})
                        self.assertEqual(activity.status_code, 200)
                        self.assertTrue(activity.json()["item"]["items"])
                        self.assertTrue(all(not event["action"].startswith(("security.", "auth.", "ai.", "creative_image.")) for event in activity.json()["item"]["items"]))
                        self.assertEqual(client.get("/v1/admin/audit?category=ai", headers={"Authorization": f"Bearer {admin_token}"}).json()["item"]["total"], 0)

                        self.assertEqual(system.json()["item"]["database"], "reachable")
                        self.assertEqual(system.json()["item"]["provider_monitoring"], "not_configured")
                        self.assertIn(system.json()["item"]["registration_mode"], {"open", "closed", "trial"})
                        listed_workspaces = client.get("/v1/admin/workspaces?q=Ruang", headers={"Authorization": f"Bearer {admin_token}"})
                        self.assertEqual(listed_workspaces.status_code, 200)
                        self.assertEqual(listed_workspaces.json()["item"]["items"][0]["owner_id"], user["user_id"])
                        self.assertNotIn("sales", listed_workspaces.json()["item"]["items"][0])
                        members_url = f"/v1/admin/workspaces/{workspace_id}/members"
                        self.assertEqual(client.get(members_url, headers={"Authorization": f"Bearer {user_token}"}).status_code, 403)
                        members = client.get(members_url, headers={"Authorization": f"Bearer {admin_token}"}).json()["item"]
                        self.assertEqual(members["items"], [{"actor_id": user["user_id"], "role": "owner", "full_name": "User", "status": "active"}])

                        admins = client.get("/v1/admin/users?global_role=SUPER_ADMIN&status=active", headers={"Authorization": f"Bearer {admin_token}"})
                        self.assertEqual(admins.status_code, 200)
                        self.assertEqual([item["user_id"] for item in admins.json()["item"]["items"]], [admin["user_id"]])
                        self.assertEqual(client.get("/v1/admin/users?status=suspended", headers={"Authorization": f"Bearer {admin_token}"}).json()["item"]["total"], 0)
                        self.assertEqual(client.get("/v1/admin/users?global_role=invalid", headers={"Authorization": f"Bearer {admin_token}"}).status_code, 422)
                        self.assertEqual(client.get("/v1/admin/users?global_role=SUPER_ADMIN", headers={"Authorization": f"Bearer {user_token}"}).status_code, 403)
                        listed = client.get("/v1/admin/users?q=User&limit=1", headers={"Authorization": f"Bearer {admin_token}"})
                        self.assertEqual(listed.status_code, 200)
                        self.assertEqual(listed.json()["item"]["total"], 1)
                        item = listed.json()["item"]["items"][0]
                        self.assertEqual(item["email_masked"], "u***@example.test")
                        self.assertNotIn("password_hash", item)
                        self.assertNotIn("email", item)
                        self.assertEqual(client.get("/v1/admin/users?limit=51", headers={"Authorization": f"Bearer {admin_token}"}).status_code, 422)
                        user_headers = {"Authorization": f"Bearer {user_token}"}
                        admin_headers = {"Authorization": f"Bearer {admin_token}"}
                        profile_url = f"/v1/workspaces/{workspace_id}/profile"
                        self.assertEqual(client.get(profile_url, headers=user_headers).json()["item"]["relevance"], {"purchase": True, "inventory": True})
                        self.assertEqual(client.get(profile_url, headers=admin_headers).status_code, 404)
                        profile = client.put(profile_url, headers=user_headers, json={"sector": "Jasa", "business_model": "service"})
                        self.assertEqual(profile.status_code, 200)
                        self.assertEqual(profile.json()["item"]["relevance"], {"purchase": False, "inventory": False})
                        self.assertEqual(client.get(f"/v1/workspaces/{workspace_id}/reports/daily", headers=user_headers).status_code, 200)
                        production = client.put(profile_url, headers=user_headers, json={"sector": "Campuran", "business_model": "hybrid", "has_production": True, "has_inventory": False})
                        self.assertEqual(production.json()["item"]["relevance"], {"purchase": True, "inventory": False})
                        goods = client.put(profile_url, headers=user_headers, json={"sector": "Barang", "business_model": "goods", "has_inventory": True})
                        self.assertEqual(goods.json()["item"]["relevance"], {"purchase": True, "inventory": True})

                        entitlement_url = f"/v1/admin/users/{user['user_id']}/entitlements"
                        details = client.get(entitlement_url, headers=admin_headers)
                        self.assertEqual(details.status_code, 200)
                        self.assertEqual(details.json()["item"]["memberships"][0]["workspace_id"], workspace_id)
                        self.assertNotIn("sales", details.json()["item"]["memberships"][0])
                        self.assertEqual(client.get(entitlement_url, headers=user_headers).status_code, 403)
                        self.assertEqual(client.put(entitlement_url, headers=user_headers, json={"feature": "ai.chat", "enabled": False, "reason": "test"}).status_code, 403)
                        self.assertEqual(client.put(entitlement_url, headers=admin_headers, json={"feature": "ai.chat", "enabled": False, "reason": " "}).status_code, 422)
                        for feature in ("ai.chat", "ai.tools.execute", "creative.generate"):
                            update = client.put(entitlement_url, headers=admin_headers, json={"feature": feature, "enabled": False, "reason": "Uji kebijakan"})
                            self.assertEqual(update.status_code, 200)
                        with service._tx() as conn:
                            events = conn.execute("SELECT payload_json FROM audit_events WHERE action = 'security.entitlement_updated' AND entity_id = ?", (user["user_id"],)).fetchall()
                            self.assertEqual(len(events), 3)
                            self.assertIn("Uji kebijakan", str(events[0]["payload_json"]))
                        audit = client.get("/v1/admin/audit", params={"user": admin["user_id"], "action": "security.entitlement_updated"}, headers=admin_headers)
                        self.assertEqual(audit.status_code, 200)
                        self.assertEqual(audit.json()["item"]["total"], 3)
                        target_audit = client.get("/v1/admin/audit", params={"target_user": user["user_id"], "action": "security.entitlement_updated"}, headers=admin_headers)
                        self.assertEqual(target_audit.json()["item"]["total"], 3)
                        empty_target = client.get("/v1/admin/audit", params={"target_user": "usr_other", "action": "security.entitlement_updated"}, headers=admin_headers)
                        self.assertEqual(empty_target.json()["item"]["total"], 0)
                        self.assertNotIn("payload_json", audit.json()["item"]["items"][0])
                        change = audit.json()["item"]["items"][0]["entitlement_change"]
                        self.assertNotIn("reason", change)
                        filtered = client.get("/v1/admin/audit", params={"request_id": change["request_id"]}, headers=admin_headers)
                        self.assertEqual(filtered.json()["item"]["total"], 1)
                        self.assertEqual(filtered.json()["item"]["items"][0]["entitlement_change"], change)
                        future = client.get("/v1/admin/audit", params={"from_time": "2100-01-01T00:00:00Z"}, headers=admin_headers)
                        self.assertEqual(future.json()["item"]["total"], 0)
                        self.assertEqual(client.get("/v1/admin/audit", params={"from_time": "2026-01-01"}, headers=admin_headers).status_code, 422)
                        capabilities = client.get(f"/v1/workspaces/{workspace_id}/capabilities", headers=user_headers)
                        self.assertFalse(capabilities.json()["item"]["ai.chat"])
                        self.assertEqual(client.get(f"/v1/workspaces/{workspace_id}/capabilities", headers=admin_headers).status_code, 404)
                        self.assertEqual(client.post(f"/v1/workspaces/{workspace_id}/chat/completions", headers=admin_headers, json={"messages": []}).status_code, 404)
                        self.assertEqual(client.get(f"/v1/workspaces/{workspace_id}/reports/daily", headers=admin_headers).status_code, 404)
                        self.assertEqual(client.post(f"/v1/workspaces/{workspace_id}/chat/completions", headers=user_headers, json={"messages": []}).status_code, 403)
                        self.assertEqual(client.put(entitlement_url, headers=admin_headers, json={"feature": "ai.tools.execute", "enabled": True, "reason": "Uji dependensi chat"}).status_code, 200)
                        self.assertFalse(client.get(f"/v1/workspaces/{workspace_id}/capabilities", headers=user_headers).json()["item"]["ai.tools.execute"])
                        self.assertEqual(client.put(entitlement_url, headers=admin_headers, json={"feature": "ai.chat", "enabled": True, "reason": "Uji hak data tool"}).status_code, 200)

                        self.assertEqual(client.post(f"/v1/workspaces/{workspace_id}/images/generations", headers=user_headers, json={"prompt": "test"}).status_code, 403)
                        update = client.put(entitlement_url, headers=admin_headers, json={"feature": "creative.read", "enabled": False, "reason": "Uji creative"})
                        self.assertEqual(update.status_code, 200)
                        self.assertEqual(client.get(f"/v1/workspaces/{workspace_id}/creative-assets", headers=user_headers).status_code, 403)
                        self.assertEqual(client.get(f"/v1/workspaces/{workspace_id}/creative-drafts", headers=user_headers).status_code, 403)
                        self.assertEqual(client.post(f"/v1/workspaces/{workspace_id}/creative-drafts", headers=user_headers, json={}).status_code, 403)
                        client.put(entitlement_url, headers=admin_headers, json={"feature": "creative.read", "enabled": True, "reason": "Uji hak tulis"})
                        client.put(entitlement_url, headers=admin_headers, json={"feature": "creative.write", "enabled": False, "reason": "Uji hak tulis"})
                        self.assertEqual(client.get(f"/v1/workspaces/{workspace_id}/creative-assets", headers=user_headers).status_code, 200)
                        self.assertEqual(client.post(f"/v1/workspaces/{workspace_id}/creative-drafts", headers=user_headers, json={}).status_code, 403)
                        self.assertEqual(client.post(f"/v1/workspaces/{workspace_id}/creative-drafts/draft_foo/preview", headers=user_headers, json={}).status_code, 403)
                        with self.assertRaises(DomainError) as catalog_write:
                            service.preview_catalog(workspace_id, user["user_id"], {})
                        self.assertEqual(catalog_write.exception.status_code, 403)

                        offering = client.post(f"/v1/workspaces/{workspace_id}/offerings", headers=user_headers, json={"name": "Barang Uji", "offering_type": "goods", "unit": "pcs", "unit_price_idr": 1000})
                        self.assertEqual(offering.status_code, 201)
                        offering_id = offering.json()["item"]["offering_id"]
                        self.assertEqual(client.put(entitlement_url, headers=admin_headers, json={"feature": "creative.write", "enabled": True, "reason": "Uji proyeksi poster"}).status_code, 200)
                        creative_url = f"/v1/workspaces/{workspace_id}/creative-drafts"
                        creative_headers = {**user_headers, "Idempotency-Key": "linked-poster"}
                        poster = {"asset_id": "asset_bakso_bowl_v1", "title": "Poster", "headline": "Promosi"}
                        linked_poster = {**poster, "offering_id": offering_id}
                        linked = client.post(creative_url, headers=creative_headers, json=linked_poster)
                        self.assertEqual(linked.status_code, 201, linked.text)
                        draft_id = linked.json()["item"]["draft_id"]
                        self.assertEqual(client.post(creative_url, headers=user_headers, json=poster).status_code, 201)

                        update = client.put(entitlement_url, headers=admin_headers, json={"feature": "inventory.write", "enabled": False, "reason": "Uji stok"})
                        self.assertEqual(update.status_code, 200)
                        self.assertEqual(client.post(f"/v1/workspaces/{workspace_id}/purchases", headers=user_headers, json={}).status_code, 403)
                        self.assertEqual(client.get(f"/v1/workspaces/{workspace_id}/inventory/batches", headers=user_headers).status_code, 200)
                        self.assertEqual(client.post(f"/v1/workspaces/{workspace_id}/sales", headers=user_headers, json={"lines": [{"offering_id": offering_id, "qty": "1", "total_price_idr": 1000}]}).status_code, 403)
                        service_offering = client.post(f"/v1/workspaces/{workspace_id}/offerings", headers=user_headers, json={"name": "Jasa Uji", "offering_type": "service", "unit": "kali", "unit_price_idr": 1000})
                        self.assertEqual(service_offering.status_code, 201)
                        service_id = service_offering.json()["item"]["offering_id"]
                        self.assertEqual(client.post(f"/v1/workspaces/{workspace_id}/sales", headers=user_headers, json={"lines": [{"offering_id": service_id, "qty": "1", "total_price_idr": 1000}]}).status_code, 201)
                        client.put(entitlement_url, headers=admin_headers, json={"feature": "inventory.write", "enabled": True, "reason": "Pulihkan stok"})
                        purchase_url = f"/v1/workspaces/{workspace_id}/purchases"
                        purchase_headers = {**user_headers, "Idempotency-Key": "purchase-replay-test"}
                        purchase_payload = {"offering_id": offering_id, "qty": "2", "total_cost_idr": 800}
                        purchase = client.post(purchase_url, headers=purchase_headers, json=purchase_payload)
                        self.assertEqual(purchase.status_code, 201)
                        pricing_url = f"/v1/workspaces/{workspace_id}/offerings/{service_id}/pricing"
                        pricing_headers = {**user_headers, "Idempotency-Key": "pricing-replay-test"}
                        pricing_payload = {"new_price_idr": 1500, "service_cost_idr": 500, "strategy_notes": "Biaya rahasia"}
                        priced = client.post(pricing_url, headers=pricing_headers, json=pricing_payload)
                        self.assertEqual(priced.status_code, 200)
                        self.assertEqual(priced.json()["item"]["offering"]["unit_cost_idr"], 500)
                        sale_url = f"/v1/workspaces/{workspace_id}/sales"
                        sale_headers = {**user_headers, "Idempotency-Key": "sale-replay-test"}
                        sale_payload = {"lines": [{"offering_id": service_id, "qty": "1", "total_price_idr": 1500, "direct_cost_idr": 500}]}
                        sale = client.post(sale_url, headers=sale_headers, json=sale_payload)
                        self.assertEqual(sale.status_code, 201)
                        self.assertEqual(sale.json()["item"]["total_cogs_idr"], 500)
                        for feature in ("finance.read", "inventory.read"):
                            self.assertEqual(client.put(entitlement_url, headers=admin_headers, json={"feature": feature, "enabled": False, "reason": "Uji pembatasan baca"}).status_code, 200)
                            for path in ("reports/daily", "reports/range", "inventory/batches"):
                                self.assertEqual(client.get(f"/v1/workspaces/{workspace_id}/{path}", headers=user_headers).status_code, 403)
                            new_purchase = client.post(purchase_url, headers=user_headers, json=purchase_payload)
                            self.assertEqual(new_purchase.status_code, 201)
                            new_sale = client.post(sale_url, headers=user_headers, json=sale_payload)
                            self.assertEqual(new_sale.status_code, 201)
                            self.assertIsNone(new_sale.json()["item"]["total_cogs_idr"])
                            if feature == "finance.read":
                                self.assertIsNone(new_purchase.json()["item"]["total_cost_idr"])
                            else:
                                self.assertIsNone(new_purchase.json()["item"]["qty"])
                            purchase_replay = client.post(purchase_url, headers=purchase_headers, json=purchase_payload)
                            self.assertEqual(purchase_replay.status_code, 201)
                            if feature == "finance.read":
                                self.assertIsNone(purchase_replay.json()["item"]["total_cost_idr"])
                            else:
                                self.assertIsNone(purchase_replay.json()["item"]["qty"])
                            sale_replay = client.post(sale_url, headers=sale_headers, json=sale_payload)
                            self.assertEqual(sale_replay.status_code, 201)
                            self.assertIsNone(sale_replay.json()["item"]["total_cogs_idr"])
                            self.assertIsNone(sale_replay.json()["item"]["lines"][0]["cogs_idr"])
                            if feature == "finance.read":
                                self.assertIsNone(sale_replay.json()["item"]["total_revenue_idr"])
                            replayed = client.post(pricing_url, headers=pricing_headers, json=pricing_payload)
                            self.assertEqual(replayed.status_code, 200)
                            self.assertIsNone(replayed.json()["item"]["offering"]["unit_cost_idr"])
                            self.assertIsNone(replayed.json()["item"]["decision"]["unit_cost_idr"])
                            self.assertIsNone(replayed.json()["item"]["decision"]["strategy_notes"])
                            self.assertIsNone(service.list_pricing_decisions(workspace_id, service_id, user["user_id"])[0]["strategy_notes"])
                            visible_products = client.get(f"/v1/workspaces/{workspace_id}/offerings", headers=user_headers)
                            self.assertEqual(visible_products.status_code, 200)
                            visible_offering = next(item for item in visible_products.json()["items"] if item["offering_id"] == offering_id)
                            self.assertIsNone(visible_offering["unit_cost_idr"])
                            self.assertIsNone(visible_offering["inventory_value_idr"])
                            self.assertIsNone(visible_offering["margin_idr"])
                            self.assertEqual(visible_offering["cost_status"], "restricted")
                            if feature == "inventory.read":
                                self.assertIsNone(visible_offering["qty_on_hand"])
                            archived = client.post(f"/v1/workspaces/{workspace_id}/offerings/{offering_id}/archive", headers=user_headers, json={"reason": "Uji akses"})
                            self.assertEqual(archived.status_code, 200)
                            self.assertIsNone(archived.json()["item"]["unit_cost_idr"])
                            self.assertEqual(client.post(f"/v1/workspaces/{workspace_id}/offerings/{offering_id}/unarchive", headers=user_headers, json={"reason": "Pulihkan"}).status_code, 200)
                            workbook = client.get(f"/v1/workspaces/{workspace_id}/workbook", headers=user_headers)
                            self.assertEqual(workbook.status_code, 200)
                            self.assertFalse(next(sheet for sheet in workbook.json()["item"]["linked_sheets"] if sheet["id"] == "ringkasan")["materialized"])
                            product_sheet = next(sheet for sheet in workbook.json()["item"]["linked_sheets"] if sheet["id"] == "produk-jasa")
                            self.assertTrue(product_sheet["materialized"])
                            self.assertTrue(all(row["4"]["v"] == "Akses dibatasi" for key, row in product_sheet["cellData"].items() if key != "0"))
                            from app.chat_9router import _execute_authorized_tool
                            with self.assertRaises(DomainError) as blocked_report:
                                _execute_authorized_tool(service, workspace_id, user["user_id"], "get_daily_business_snapshot", "{}")
                            self.assertEqual(blocked_report.exception.status_code, 403)
                            if feature == "finance.read":
                                with self.assertRaises(DomainError) as blocked_simulation:
                                    _execute_authorized_tool(service, workspace_id, user["user_id"], "simulate_offering_price", '{"selling_price_idr":1000}')
                                self.assertEqual(blocked_simulation.exception.status_code, 403)
                                self.assertEqual(client.post(f"/v1/workspaces/{workspace_id}/simulations", headers=user_headers, json={}).status_code, 403)
                            self.assertEqual(client.put(entitlement_url, headers=admin_headers, json={"feature": feature, "enabled": True, "reason": "Pulihkan akses"}).status_code, 200)
                        self.assertEqual(client.put(entitlement_url, headers=admin_headers, json={"feature": "products.write", "enabled": False, "reason": "Uji pisah tulis baca"}).status_code, 200)
                        self.assertEqual(client.get(f"/v1/workspaces/{workspace_id}/offerings", headers=user_headers).status_code, 200)
                        self.assertEqual(client.post(f"/v1/workspaces/{workspace_id}/offerings", headers=user_headers, json={}).status_code, 403)
                        self.assertEqual(client.put(entitlement_url, headers=admin_headers, json={"feature": "products.write", "enabled": True, "reason": "Pulihkan tulis"}).status_code, 200)
                        self.assertEqual(client.put(entitlement_url, headers=admin_headers, json={"feature": "transactions.create", "enabled": False, "reason": "Uji pisah transaksi"}).status_code, 200)
                        self.assertEqual(client.get(f"/v1/workspaces/{workspace_id}/reports/daily", headers=user_headers).status_code, 200)
                        self.assertEqual(client.post(sale_url, headers=user_headers, json=sale_payload).status_code, 403)
                        self.assertEqual(client.put(entitlement_url, headers=admin_headers, json={"feature": "transactions.create", "enabled": True, "reason": "Pulihkan transaksi"}).status_code, 200)
                        self.assertEqual(client.put(entitlement_url, headers=admin_headers, json={"feature": "products.read", "enabled": False, "reason": "Uji pisah baca tulis"}).status_code, 200)
                        drafts = client.get(creative_url, headers=user_headers).json()["items"]
                        self.assertEqual(len(drafts), 1)
                        self.assertIsNone(drafts[0]["offering_id"])
                        self.assertEqual(client.post(creative_url, headers=creative_headers, json=linked_poster).status_code, 403)
                        self.assertEqual(client.post(f"{creative_url}/{draft_id}/preview", headers=user_headers, json={}).status_code, 403)
                        for get_artifact in (
                            lambda: service.get_poster_draft(workspace_id, draft_id, user["user_id"]),
                            lambda: service.export_poster_draft(workspace_id, draft_id, user["user_id"], {}),
                        ):
                            with self.assertRaises(DomainError) as artifact_denied:
                                get_artifact()
                            self.assertEqual(artifact_denied.exception.status_code, 403)
                        archived_without_read = client.post(f"/v1/workspaces/{workspace_id}/offerings/{offering_id}/archive", headers=user_headers, json={"reason": "Uji tulis"})
                        self.assertEqual(archived_without_read.status_code, 200)
                        self.assertNotIn("name", archived_without_read.json()["item"])
                        self.assertNotIn("unit_price_idr", archived_without_read.json()["item"])
                        price_without_read = client.post(pricing_url, headers=pricing_headers, json=pricing_payload)
                        self.assertEqual(price_without_read.status_code, 200)
                        self.assertNotIn("name", price_without_read.json()["item"]["offering"])
                        self.assertNotIn("previous_price_idr", price_without_read.json()["item"]["decision"])
                        self.assertIsNone(client.post(sale_url, headers=sale_headers, json=sale_payload).json()["item"]["lines"][0]["offering_type"])
                        viewer = service.provision_admin_user(full_name="Viewer", email="viewer@example.test", password="SandiKuat123!")
                        service.add_membership(workspace_id, viewer["user_id"], role="viewer")
                        viewer_token = service.login_user({"email": viewer["email"], "password": "SandiKuat123!"})["token"]
                        viewer_headers = {"Authorization": f"Bearer {viewer_token}", "X-Role": "owner"}
                        for path in ("offerings", "reports/daily", "reports/range", "inventory/batches", "price-benchmarks/snapshots"):
                            self.assertEqual(client.get(f"/v1/workspaces/{workspace_id}/{path}", headers=viewer_headers).status_code, 200)
                        for path in ("offerings", "sales", "purchases", f"offerings/{offering_id}/archive", f"offerings/{offering_id}/pricing"):
                            self.assertEqual(client.post(f"/v1/workspaces/{workspace_id}/{path}", headers=viewer_headers, json={}).status_code, 403)
                        service.revoke_membership(workspace_id, viewer["user_id"])
                        self.assertEqual(client.get(f"/v1/workspaces/{workspace_id}/reports/daily", headers=viewer_headers).status_code, 404)
                        service.set_membership_role(workspace_id, viewer["user_id"], "unknown_role")
                        self.assertEqual(client.get(f"/v1/workspaces/{workspace_id}/profile", headers=viewer_headers).status_code, 404)
                        self.assertEqual(client.get(f"/v1/workspaces/{workspace_id}/reports/daily", headers=viewer_headers).status_code, 404)
                        self.assertEqual(client.get("/v1/workspaces", headers=viewer_headers).json()["items"], [])
                        self.assertEqual(client.get("/v1/auth/me", headers=viewer_headers).json()["item"]["workspaces"], [])
                        self.assertIsNone(service.get_membership_role(workspace_id, viewer["user_id"]))
                        self.assertIsNone(service.login_user({"email": viewer["email"], "password": "SandiKuat123!"})["workspace"])
                        workspace_payload = {"name": "Uji replay", "business_type": "goods"}
                        _, replay_workspace = service.create_workspace(workspace_payload, idempotency_key="unknown-role-test", actor=viewer["user_id"])
                        service.set_membership_role(replay_workspace["workspace_id"], viewer["user_id"], "unknown_role")
                        with self.assertRaises(DomainError) as denied_replay:
                            service.create_workspace(workspace_payload, idempotency_key="unknown-role-test", actor=viewer["user_id"])
                        self.assertEqual(denied_replay.exception.status_code, 403)


                        for feature in ("products.read", "products.write"):
                            update = client.put(entitlement_url, headers=admin_headers, json={"feature": feature, "enabled": False, "reason": "Uji produk"})
                            self.assertEqual(update.status_code, 200)
                        self.assertEqual(client.get(f"/v1/workspaces/{workspace_id}/offerings", headers=user_headers).status_code, 403)
                        self.assertEqual(client.get(f"/v1/workspaces/{workspace_id}/price-benchmarks/snapshots", headers=user_headers).status_code, 403)
                        self.assertEqual(client.post(f"/v1/workspaces/{workspace_id}/price-benchmarks/compare", headers=user_headers, json={}).status_code, 403)
                        self.assertEqual(client.get(f"/v1/workspaces/{workspace_id}/reports/daily", headers=user_headers).status_code, 403)
                        with self.assertRaises(DomainError) as detail_denied:
                            service.get_offering(workspace_id, offering_id, user["user_id"])
                        self.assertEqual(detail_denied.exception.status_code, 403)
                        with self.assertRaises(DomainError) as history_denied:
                            service.list_pricing_decisions(workspace_id, offering_id, user["user_id"])
                        self.assertEqual(history_denied.exception.status_code, 403)

                        with self.assertRaises(DomainError) as catalog_read:
                            service.get_catalog(workspace_id, user["user_id"])
                        self.assertEqual(catalog_read.exception.status_code, 403)

                        workbook = client.get(f"/v1/workspaces/{workspace_id}/workbook", headers=user_headers)
                        self.assertEqual(workbook.status_code, 200)
                        products = next(sheet for sheet in workbook.json()["item"]["linked_sheets"] if sheet["id"] == "produk-jasa")
                        self.assertFalse(products["materialized"])
                        self.assertEqual(client.post(f"/v1/workspaces/{workspace_id}/offerings", headers=user_headers, json={"name": "Produk", "offering_type": "goods", "unit": "pcs", "unit_price_idr": 1000}).status_code, 403)
                        update = client.put(entitlement_url, headers=admin_headers, json={"feature": "transactions.create", "enabled": False, "reason": "Uji transaksi"})
                        self.assertEqual(update.status_code, 200)
                        self.assertEqual(client.post(f"/v1/workspaces/{workspace_id}/sales", headers=user_headers, json={}).status_code, 403)
                        self.assertEqual(client.post(f"/v1/workspaces/{workspace_id}/purchases", headers=user_headers, json={}).status_code, 403)
                        update = client.put(entitlement_url, headers=admin_headers, json={"feature": "spreadsheet.write", "enabled": False, "reason": "Uji spreadsheet"})
                        self.assertEqual(update.status_code, 200)
                        read_only = client.get(f"/v1/workspaces/{workspace_id}/workbook", headers=user_headers)
                        self.assertFalse(read_only.json()["item"]["can_edit"])
                        self.assertEqual(client.put(f"/v1/workspaces/{workspace_id}/workbook", headers=user_headers, json={}).status_code, 403)
                        update = client.put(entitlement_url, headers=admin_headers, json={"feature": "spreadsheet.read", "enabled": False, "reason": "Uji baca"})
                        self.assertEqual(update.status_code, 200)
                        self.assertEqual(client.get(f"/v1/workspaces/{workspace_id}/workbook", headers=user_headers).status_code, 403)
                        self.assertEqual(client.get(f"/v1/workspaces/{workspace_id}/worksheet", headers=user_headers).status_code, 403)
                        self.assertEqual(client.post(f"/v1/workspaces/{workspace_id}/worksheet/export", headers=user_headers, json={}).status_code, 403)
                        update = client.put(entitlement_url, headers=admin_headers, json={"feature": "spreadsheet.write", "enabled": True, "reason": "Uji dependensi"})
                        self.assertEqual(update.status_code, 200)
                        effective = client.get(f"/v1/workspaces/{workspace_id}/capabilities", headers=user_headers).json()["item"]
                        self.assertFalse(effective["spreadsheet.write"])
                        self.assertEqual(client.put(f"/v1/workspaces/{workspace_id}/workbook", headers=user_headers, json={}).status_code, 403)
                        self.assertEqual(client.put(entitlement_url, headers=admin_headers, json={"feature": "ai.tools.execute", "enabled": False, "reason": "Uji penolakan tool"}).status_code, 200)
                        from app.chat_9router import _execute_authorized_tool
                        with self.assertRaises(DomainError) as blocked:
                            _execute_authorized_tool(service, workspace_id, user["user_id"], "get_daily_business_snapshot", "{}")
                        self.assertEqual(getattr(blocked.exception, "code", None), "feature_forbidden")
                        login = client.post("/v1/auth/login", json={"email": admin["email"], "password": "SandiKuat123!"})
                        self.assertEqual(login.status_code, 200)
                        self.assertEqual(login.json()["item"]["global_role"], "SUPER_ADMIN")
                    finally:
                        client.close()
            finally:
                service.close()

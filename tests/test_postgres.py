"""Unit and isolated PostgreSQL 17 integration tests for MarketStudio Issue #54."""

from __future__ import annotations

import json
import os
import shutil
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path
from unittest import mock
from urllib.parse import urlsplit, urlunsplit

os.environ["MARKETSTUDIO_QUIET_LOGS"] = "1"

from app.db import (  # noqa: E402
    DatabaseConfig,
    DbRow,
    db_transaction,
    init_db,
    is_postgres_dsn,
    redact_dsn,
    resolve_db_config,
    translate_qmark_to_pyformat,
)
from app import jobs, quota  # noqa: E402
from app.domain import DomainError  # noqa: E402
from app.migrations import (  # noqa: E402
    MigrationError,
    apply_migrations,
    discover_migrations,
    get_migration_status,
    grant_runtime_privileges,
    rollback_migrations,
    verify_migrations_current,
)
from app.server import create_server  # noqa: E402
from app.service import BaselineService  # noqa: E402

PG_TEST_URL = os.environ.get("MARKETSTUDIO_TEST_POSTGRES_URL", "").strip()


class PostgresAdapterUnitTest(unittest.TestCase):
    """Dependency-free unit tests for env resolution, DSN redaction, SQL translation, and migrations."""

    def test_resolve_db_config_defaults_and_overrides(self) -> None:
        with mock.patch.dict(os.environ, {}, clear=True):
            cfg_default = resolve_db_config()
            self.assertEqual(cfg_default.backend, "sqlite")
            self.assertTrue(cfg_default.target.endswith("marketstudio.db"))

        # Explicit SQLite path overrides MARKETSTUDIO_DB_BACKEND=postgres
        with mock.patch.dict(
            os.environ,
            {"MARKETSTUDIO_DB_BACKEND": "postgres", "DATABASE_URL": "postgresql://u:p@localhost:5432/db"},
            clear=True,
        ):
            cfg_explicit_sqlite = resolve_db_config(db_path="/tmp/test_override.db")
            self.assertEqual(cfg_explicit_sqlite.backend, "sqlite")
            self.assertEqual(cfg_explicit_sqlite.target, "/tmp/test_override.db")

        # Explicit postgres backend without DATABASE_URL fails loudly (no silent fallback)
        with mock.patch.dict(os.environ, {"MARKETSTUDIO_DB_BACKEND": "postgres"}, clear=True):
            with self.assertRaises(ValueError):
                resolve_db_config()

        # Unknown backend fails loudly
        with mock.patch.dict(os.environ, {"MARKETSTUDIO_DB_BACKEND": "mysql"}, clear=True):
            with self.assertRaises(ValueError):
                resolve_db_config()

        # Remote host defaults sslmode=require and auto_migrate respects production env
        with mock.patch.dict(
            os.environ,
            {
                "MARKETSTUDIO_DB_BACKEND": "postgres",
                "DATABASE_URL": "postgresql://svc:secret@db.example.supabase.co:6543/postgres",
                "MARKETSTUDIO_ENV": "production",
            },
            clear=True,
        ):
            cfg_remote = resolve_db_config()
            self.assertEqual(cfg_remote.backend, "postgres")
            self.assertEqual(cfg_remote.sslmode, "require")
            self.assertIsNone(cfg_remote.prepare_threshold)
            self.assertFalse(cfg_remote.auto_migrate)

        # Localhost skips sslmode=require unless requested
        cfg_local = resolve_db_config(database_url="postgresql://admin:pw@127.0.0.1:55432/ms_test")
        self.assertEqual(cfg_local.backend, "postgres")
        self.assertIsNone(cfg_local.sslmode)
        self.assertTrue(is_postgres_dsn(cfg_local.target))

    def test_redact_dsn_masks_credentials(self) -> None:
        raw = "postgresql://secret_user:super_secret_pw@db.example.com:6543/postgres?sslmode=require&password=inline_pw"
        redacted = redact_dsn(raw)
        self.assertNotIn("secret_user", redacted)
        self.assertNotIn("super_secret_pw", redacted)
        self.assertNotIn("inline_pw", redacted)
        self.assertIn("db.example.com:6543/postgres", redacted)
        self.assertIn("sslmode=require", redacted)
        self.assertIn("***@", redacted)
        self.assertEqual(redact_dsn("data/marketstudio.db"), "data/marketstudio.db")

    def test_translate_qmark_to_pyformat(self) -> None:
        sql = (
            "SELECT \"col?%\" FROM t -- comment with ? and 50%\n"
            "WHERE a = ? /* nested /* ? 10% */ comment */ AND b = 'it''s 100% ok?' AND c LIKE '%x%' AND d = ?"
        )
        translated = translate_qmark_to_pyformat(sql)
        expected = (
            "SELECT \"col?%%\" FROM t -- comment with ? and 50%%\n"
            "WHERE a = %s /* nested /* ? 10%% */ comment */ AND b = 'it''s 100%% ok?' AND c LIKE '%%x%%' AND d = %s"
        )
        self.assertEqual(translated, expected)

    def test_db_row_contract(self) -> None:
        row = DbRow(
            ["qty", "zero_qty", "micro_qty", "occurred_at", "total_idr"],
            [
                Decimal("2.50"),
                Decimal("0.00"),
                Decimal("0.0000000000000001"),
                datetime(2026, 11, 27, 17, 0, 0, tzinfo=timezone(timedelta(hours=7))),
                15000,
            ],
        )
        self.assertEqual(row["qty"], "2.5")
        self.assertEqual(row["zero_qty"], "0")
        self.assertEqual(row["micro_qty"], "0.0000000000000001")
        self.assertEqual(row["occurred_at"], "2026-11-27T10:00:00+00:00")
        self.assertEqual(row[4], 15000)
        as_dict = dict(row)
        self.assertEqual(as_dict["qty"], "2.5")
        q, z, m, ts, tot = row
        self.assertEqual((q, z, m, ts, tot), ("2.5", "0", "0.0000000000000001", "2026-11-27T10:00:00+00:00", 15000))

    def test_discover_migrations_valid(self) -> None:
        specs = discover_migrations()
        self.assertEqual([s.version for s in specs], ["0001", "0002", "0003", "0004", "0005", "0006", "0007", "0008", "0009", "0010", "0011", "0012", "0013", "0014", "0015", "0016", "0017", "0018", "0019", "0020", "0021", "0022", "0023", "0024", "0025", "0026", "0027", "0028", "0029", "0030"])
        self.assertEqual(specs[0].name, "initial_schema")
        self.assertEqual(specs[1].name, "rls_and_service_privileges")
        self.assertEqual(specs[3].name, "offering_pricing_and_archive")
        self.assertEqual(specs[4].name, "auth_and_v3_tables")
        self.assertEqual(specs[5].name, "v3_workbooks")
        self.assertEqual(specs[6].name, "native_pg_runtime_privileges")
        self.assertEqual(specs[7].name, "security_foundation")
        self.assertEqual(specs[8].name, "entitlement_admin")
        self.assertEqual(specs[9].name, "ai_entitlement_baseline")
        self.assertEqual(specs[10].name, "product_entitlement_baseline")
        self.assertEqual(specs[11].name, "transaction_entitlement_baseline")
        self.assertEqual(specs[12].name, "inventory_write_baseline")
        self.assertEqual(specs[13].name, "spreadsheet_entitlement_baseline")
        self.assertEqual(specs[14].name, "creative_entitlement_baseline")
        for spec in specs:
            self.assertTrue(spec.up_path.is_file())
            self.assertTrue(spec.down_path.is_file())
            self.assertEqual(len(spec.checksum), 64)


def _replace_dsn_credentials(dsn: str, username: str, password: str) -> str:
    parts = urlsplit(dsn)
    host = parts.hostname or "127.0.0.1"
    if ":" in host and not host.startswith("["):
        host = f"[{host}]"
    port = f":{parts.port}" if parts.port is not None else ""
    netloc = f"{username}:{password}@{host}{port}"
    return urlunsplit((parts.scheme, netloc, parts.path, parts.query, parts.fragment))


@unittest.skipUnless(PG_TEST_URL, "Set MARKETSTUDIO_TEST_POSTGRES_URL to run live PostgreSQL 17 integration tests")
class PostgresIntegrationTest(unittest.TestCase):
    """Full end-to-end verification against an isolated local PostgreSQL 17 database."""

    _DOMAIN_TABLES = (
        "private_demo_accounts",
        "ai_provider_configs",
        "ai_daily_usage",
        "ai_quota_reservations",
        "poster_dispatches",
        "transaction_reversals",
        "ai_quota_overrides",
        "job_schedules",
        "jobs",
        "runtime_settings",
        "creative_assets",
        "creative_image_attempts",
        "poster_drafts",
        "catalog_versions",
        "user_feature_entitlements",
        "user_security_roles",
        "v3_pending_business_names",
        "v3_batch_expiry",
        "v3_workspace_profiles",
        "v3_workbooks",
        "v3_worksheets",
        "auth_rate_limits",
        "password_reset_tokens",
        "email_verification_tokens",
        "tax_identities",
        "users",
        "pricing_decisions",
        "audit_events",
        "idempotency_keys",
        "cash_movements",
        "sale_lines",
        "sales",
        "stock_movements",
        "inventory_pools",
        "inventory_batches",
        "purchases",
        "offering_photos",
        "offerings",
        "workspace_memberships",
        "workspaces",
        "sessions",
    )

    def setUp(self) -> None:
        self.enterContext(mock.patch.dict(os.environ, {"MARKETSTUDIO_TAX_IDENTITY_KEY": "MDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDA="}))
        self.pg_url = PG_TEST_URL
        apply_migrations(self.pg_url)
        with db_transaction(database_url=self.pg_url) as conn:
            conn.execute(f"TRUNCATE TABLE {', '.join(self._DOMAIN_TABLES)}")
        self.server = create_server(host="127.0.0.1", port=0, database_url=self.pg_url, auto_migrate=False)
        self.port = self.server.server_address[1]
        self.base_url = f"http://127.0.0.1:{self.port}"
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.token_a = self._login("actor_a", "dev-a-pass")
        self.token_b = self._login("actor_b", "dev-b-pass")

    def tearDown(self) -> None:
        self._stop_server()

    def _stop_server(self) -> None:
        if getattr(self, "server", None) is not None:
            self.server.shutdown()
            self.server.server_close()
            self.thread.join(timeout=2)
            self.server = None

    def _login(self, actor_id: str, passcode: str, base_url: str | None = None) -> str:
        status, res = self._request(
            "POST",
            "/v1/sessions",
            {"actor_id": actor_id, "passcode": passcode},
            base_url=base_url,
        )
        self.assertEqual(status, 201)
        return res["item"]["token"]

    def _request(
        self,
        method: str,
        path: str,
        body: dict | None = None,
        headers: dict[str, str] | None = None,
        token: str | None = None,
        base_url: str | None = None,
    ) -> tuple[int, dict]:
        req_headers = dict(headers or {})
        if token:
            req_headers["Authorization"] = f"Bearer {token}"
        data = None
        if body is not None:
            data = json.dumps(body).encode("utf-8")
            req_headers["Content-Type"] = "application/json"
        req = urllib.request.Request(
            f"{base_url or self.base_url}{path}", data=data, headers=req_headers, method=method
        )
        try:
            with urllib.request.urlopen(req) as resp:
                return resp.status, json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            with exc:
                return exc.code, json.loads(exc.read().decode("utf-8"))

    def _table_counts(self) -> dict[str, int]:
        with db_transaction(database_url=self.pg_url) as conn:
            return {
                tbl: int(conn.execute(f"SELECT COUNT(*) AS c FROM {tbl}").fetchone()["c"])
                for tbl in self._DOMAIN_TABLES
            }

    def test_archive_reason_is_audited_and_tenant_scoped(self) -> None:
        status, workspace = self._request("POST", "/v1/workspaces", {"name": "Uji Arsip"}, token=self.token_a)
        self.assertEqual(status, 201)
        workspace_id = workspace["item"]["workspace_id"]
        status, offering = self._request("POST", f"/v1/workspaces/{workspace_id}/offerings", {
            "name": "Beras", "offering_type": "goods", "unit": "kg", "unit_price_idr": 15000,
        }, token=self.token_a)
        self.assertEqual(status, 201)
        offering_id = offering["item"]["offering_id"]
        path = f"/v1/workspaces/{workspace_id}/offerings/{offering_id}"
        self.assertEqual(self._request("POST", f"{path}/archive", {"reason": " "}, token=self.token_a)[0], 422)
        self.assertEqual(self._request("POST", f"{path}/archive", {"reason": "Tidak tersedia"}, token=self.token_b)[0], 404)
        self.server.service.add_membership(workspace_id, "actor_b", role="viewer")
        self.assertEqual(self._request("POST", f"{path}/archive", {"reason": "Tidak tersedia"}, token=self.token_b)[0], 403)
        self.assertEqual(self._request("POST", f"{path}/unarchive", {"reason": "Tidak tersedia"}, token=self.token_b)[0], 403)
        self.assertEqual(self._request("POST", f"{path}/archive", {"reason": "  Tidak tersedia  "}, token=self.token_a)[0], 200)
        self.assertEqual(self._request("POST", f"{path}/unarchive", {}, token=self.token_a)[0], 422)
        self.assertEqual(self._request("POST", f"{path}/unarchive", {"reason": "Tersedia kembali"}, token=self.token_a)[0], 200)
        with db_transaction(database_url=self.pg_url) as conn:
            rows = conn.execute("SELECT action, payload_json FROM audit_events WHERE entity_id = ? AND action IN (?, ?)",
                                (offering_id, "offering.archived", "offering.unarchived")).fetchall()
        reasons = {row["action"]: json.loads(row["payload_json"])["reason"] for row in rows}
        self.assertEqual(reasons, {"offering.archived": "Tidak tersedia", "offering.unarchived": "Tersedia kembali"})

    def test_super_admin_provisioning_is_singleton(self) -> None:
        svc = self.server.service
        first = svc.provision_admin_user(full_name="Admin Satu", email="admin1@example.test", password="SandiAman123!")
        second = svc.provision_admin_user(full_name="Admin Dua", email="admin2@example.test", password="SandiAman123!")
        first_id = first["user_id"]
        second_id = second["user_id"]
        self.assertEqual(svc.provision_super_admin(first_id)["global_role"], "SUPER_ADMIN")
        listed = svc.list_admin_users(first_id, "Admin Dua", limit=1)
        self.assertEqual(listed["total"], 1)
        self.assertEqual(listed["items"][0]["email_masked"], "a***@example.test")
        _, workspace = svc.create_workspace({"name": "Tenant Uji", "business_type": "goods"}, actor=second_id)
        tenants = svc.list_admin_workspaces(first_id, "Tenant Uji")
        self.assertEqual(tenants["items"][0]["workspace_id"], workspace["workspace_id"])
        self.assertEqual(tenants["items"][0]["owner_id"], second_id)
        details = svc.get_user_entitlements(first_id, second_id)
        self.assertEqual(details["memberships"][0]["workspace_id"], workspace["workspace_id"])
        svc.set_user_entitlement(first_id, second_id, "ai.chat", False, "Uji audit")
        audit = svc.list_admin_audit(first_id, user=first_id, action="security.entitlement_updated")
        self.assertEqual(audit["total"], 1)
        self.assertEqual(svc.list_admin_audit(first_id, target_user=second_id, action="security.entitlement_updated")["total"], 1)
        self.assertEqual(svc.list_admin_audit(first_id, target_user=first_id, action="security.entitlement_updated")["total"], 0)
        self.assertNotIn("payload_json", audit["items"][0])
        self.assertEqual(svc.list_admin_audit(first_id, from_time="2100-01-01T00:00:00Z")["total"], 0)
        with self.assertRaises(DomainError):
            svc.list_admin_users(second_id)
        with self.assertRaises(DomainError) as caught:
            svc.provision_super_admin(second_id)
        self.assertEqual(caught.exception.code, "super_admin_exists")

    def test_ai_baseline_migration_preserves_explicit_denial(self) -> None:
        self._stop_server()
        rollback_migrations(self.pg_url, to_version="0009")
        svc = BaselineService(database_url=self.pg_url, backend="postgres")
        try:
            user = svc.provision_admin_user(full_name="Uji Migrasi", email="migration@example.test", password="SandiAman123!")
            with db_transaction(database_url=self.pg_url) as conn:
                conn.execute("UPDATE user_feature_entitlements SET enabled = ? WHERE user_id = ? AND feature_key = ?", (False, user["user_id"], "ai.chat"))
                conn.execute("DELETE FROM user_feature_entitlements WHERE user_id = ? AND feature_key = ?", (user["user_id"], "ai.review"))
            self.assertEqual(apply_migrations(self.pg_url), ["0010", "0011", "0012", "0013", "0014", "0015", "0016", "0017", "0018", "0019", "0020", "0021", "0022", "0023", "0024", "0025", "0026", "0027", "0028", "0029", "0030"])
            with db_transaction(database_url=self.pg_url) as conn:
                rows = conn.execute("SELECT feature_key, enabled FROM user_feature_entitlements WHERE user_id = ?", (user["user_id"],)).fetchall()
            grants = {row["feature_key"]: bool(row["enabled"]) for row in rows}
            self.assertFalse(grants["ai.chat"])
            self.assertTrue(grants["ai.review"])
        finally:
            svc.close()

    def test_product_baseline_migration_preserves_explicit_denial(self) -> None:
        self._stop_server()
        rollback_migrations(self.pg_url, to_version="0010")
        svc = BaselineService(database_url=self.pg_url, backend="postgres")
        try:
            user = svc.provision_admin_user(full_name="Uji Produk", email="product-migration@example.test", password="SandiAman123!")
            with db_transaction(database_url=self.pg_url) as conn:
                conn.execute("UPDATE user_feature_entitlements SET enabled = ? WHERE user_id = ? AND feature_key = ?", (False, user["user_id"], "products.read"))
                conn.execute("DELETE FROM user_feature_entitlements WHERE user_id = ? AND feature_key = ?", (user["user_id"], "products.write"))
            self.assertEqual(apply_migrations(self.pg_url), ["0011", "0012", "0013", "0014", "0015", "0016", "0017", "0018", "0019", "0020", "0021", "0022", "0023", "0024", "0025", "0026", "0027", "0028", "0029", "0030"])
            with db_transaction(database_url=self.pg_url) as conn:
                rows = conn.execute("SELECT feature_key, enabled FROM user_feature_entitlements WHERE user_id = ?", (user["user_id"],)).fetchall()
            grants = {row["feature_key"]: bool(row["enabled"]) for row in rows}
            self.assertFalse(grants["products.read"])
            self.assertTrue(grants["products.write"])
        finally:
            svc.close()

    def test_transaction_baseline_migration_preserves_explicit_denial(self) -> None:
        self._stop_server()
        rollback_migrations(self.pg_url, to_version="0011")
        svc = BaselineService(database_url=self.pg_url, backend="postgres")
        try:
            user = svc.provision_admin_user(full_name="Uji Transaksi", email="transaction-migration@example.test", password="SandiAman123!")
            with db_transaction(database_url=self.pg_url) as conn:
                conn.execute("UPDATE user_feature_entitlements SET enabled = ? WHERE user_id = ? AND feature_key = ?", (False, user["user_id"], "transactions.create"))
            self.assertEqual(apply_migrations(self.pg_url), ["0012", "0013", "0014", "0015", "0016", "0017", "0018", "0019", "0020", "0021", "0022", "0023", "0024", "0025", "0026", "0027", "0028", "0029", "0030"])
            with db_transaction(database_url=self.pg_url) as conn:
                row = conn.execute("SELECT enabled FROM user_feature_entitlements WHERE user_id = ? AND feature_key = ?", (user["user_id"], "transactions.create")).fetchone()
            self.assertFalse(bool(row["enabled"]))
        finally:
            svc.close()

    def test_inventory_baseline_migration_preserves_explicit_denial(self) -> None:
        self._stop_server()
        rollback_migrations(self.pg_url, to_version="0012")
        svc = BaselineService(database_url=self.pg_url, backend="postgres")
        try:
            user = svc.provision_admin_user(full_name="Uji Persediaan", email="inventory-migration@example.test", password="SandiAman123!")
            with db_transaction(database_url=self.pg_url) as conn:
                conn.execute("UPDATE user_feature_entitlements SET enabled = ? WHERE user_id = ? AND feature_key = ?", (False, user["user_id"], "inventory.write"))
            self.assertEqual(apply_migrations(self.pg_url), ["0013", "0014", "0015", "0016", "0017", "0018", "0019", "0020", "0021", "0022", "0023", "0024", "0025", "0026", "0027", "0028", "0029", "0030"])
            with db_transaction(database_url=self.pg_url) as conn:
                row = conn.execute("SELECT enabled FROM user_feature_entitlements WHERE user_id = ? AND feature_key = ?", (user["user_id"], "inventory.write")).fetchone()
            self.assertFalse(bool(row["enabled"]))
        finally:
            svc.close()

    def test_spreadsheet_baseline_migration_preserves_explicit_denial(self) -> None:
        self._stop_server()
        rollback_migrations(self.pg_url, to_version="0013")
        svc = BaselineService(database_url=self.pg_url, backend="postgres")
        try:
            user = svc.provision_admin_user(full_name="Uji Spreadsheet", email="spreadsheet-migration@example.test", password="SandiAman123!")
            with db_transaction(database_url=self.pg_url) as conn:
                conn.execute("UPDATE user_feature_entitlements SET enabled = ? WHERE user_id = ? AND feature_key = ?", (False, user["user_id"], "spreadsheet.read"))
            self.assertEqual(apply_migrations(self.pg_url), ["0014", "0015", "0016", "0017", "0018", "0019", "0020", "0021", "0022", "0023", "0024", "0025", "0026", "0027", "0028", "0029", "0030"])
            with db_transaction(database_url=self.pg_url) as conn:
                row = conn.execute("SELECT enabled FROM user_feature_entitlements WHERE user_id = ? AND feature_key = ?", (user["user_id"], "spreadsheet.read")).fetchone()
            self.assertFalse(bool(row["enabled"]))
        finally:
            svc.close()

    def test_transaction_reversal_preserves_fefo_and_period_totals(self):
        from concurrent.futures import ThreadPoolExecutor

        svc = self.server.service
        _, workspace = svc.create_workspace({"name": "Pembalikan PG"}, actor="actor_a")
        ws = workspace["workspace_id"]
        _, product = svc.create_offering(ws, "actor_a", {
            "name": "Kopi FEFO", "offering_type": "goods", "unit": "pcs", "unit_price_idr": 10000,
        })
        oid = product["offering_id"]
        for cost in (4000, 6000):
            svc.create_purchase(ws, "actor_a", {"offering_id": oid, "qty": "2", "total_cost_idr": cost})
        _, sale = svc.create_sale(ws, "actor_a", {"lines": [{"offering_id": oid, "qty": "3"}]})
        def reverse():
            return svc.reverse_transaction(ws, "actor_a", "sale", sale["sale_id"], "Salah catat", "same-key")
        with ThreadPoolExecutor(max_workers=2) as pool:
            replies = list(pool.map(lambda _: reverse(), range(2)))
        self.assertEqual(replies[0], replies[1])
        report = svc.get_daily_report(ws, "actor_a")
        self.assertEqual((report["revenue_idr"], report["cogs_idr"], report["net_cash_flow_idr"]), (0, 0, -10000))
        self.assertEqual((report["ending_inventory"]["total_qty"], report["ending_inventory"]["total_value_idr"]), ("4", 10000))
        with svc._tx() as conn:
            rows = conn.execute("SELECT qty_initial, qty_remaining FROM inventory_batches WHERE workspace_id = ?", (ws,)).fetchall()
            self.assertEqual(len(rows), 2)
            self.assertTrue(all(row["qty_initial"] == row["qty_remaining"] == "2" for row in rows))

    def test_photo_snapshot_blocks_destructive_schema_rollback(self):
        import base64
        from psycopg.errors import RaiseException
        from app.creative import encode_png_rgb

        svc = self.server.service
        _, workspace = svc.create_workspace({"name": "Snapshot foto PG"}, actor="actor_a")
        wid = workspace["workspace_id"]
        _, offering = svc.create_offering(wid, "actor_a", {
            "name": "Kopi Foto", "offering_type": "goods", "unit": "pcs", "unit_price_idr": 15000,
        })
        offering_id = offering["offering_id"]
        photo = "data:image/png;base64," + base64.b64encode(encode_png_rgb(2, 2, b"\x00\x44\x88" * 4)).decode()
        svc.set_offering_photo(wid, offering_id, "actor_a", {"original_data_url": photo, "preview_data_url": photo})
        _, draft = svc.create_poster_draft(wid, "actor_a", {
            "offering_id": offering_id, "use_product_photo": True, "title": "Poster Foto", "headline": "Promo Kopi",
        })
        with self.assertRaisesRegex(RaiseException, "Preserve catalog photo snapshots"):
            rollback_migrations(self.pg_url, to_version="0027")
        self.assertEqual(get_migration_status(self.pg_url)["pending"], ["0029", "0030"])
        self.assertEqual(apply_migrations(self.pg_url), ["0029", "0030"])
        preview = svc.preview_poster_draft(wid, draft["draft_id"], "actor_a", {"format": "svg"})
        self.assertEqual(preview["asset"]["asset_source"], "catalog_photo")

    def test_creative_postgres_persists_assets_drafts_and_preview(self):
        from app.ai_image import StubImageProvider

        svc = self.server.service
        _, workspace = svc.create_workspace({"name": "Creative PG"}, actor="actor_a")
        wid = workspace["workspace_id"]
        _, product = svc.create_offering(wid, "actor_a", {"name": "Produk", "offering_type": "goods", "unit": "pcs", "unit_price_idr": 12000})
        asset_id = "img_" + "1" * 32
        svc.generate_creative_image(wid, "actor_a", asset_id, {"offering_id": product["offering_id"], "style": "studio"}, provider=StubImageProvider("valid"))
        payload = {"asset_id": asset_id, "offering_id": product["offering_id"], "title": "Poster Uji", "headline": "Promo"}
        status, draft = svc.create_poster_draft(wid, "actor_a", payload, idempotency_key="creative-pg")
        self.assertEqual(status, 201)
        with BaselineService(database_url=self.pg_url)._tx() as conn:
            self.assertTrue(conn.execute("SELECT png FROM creative_image_attempts WHERE asset_id = ?", (asset_id,)).fetchone()["png"])
        self.assertEqual(svc.create_poster_draft(wid, "actor_a", payload, idempotency_key="creative-pg")[1], draft)
        preview = svc.preview_poster_draft(wid, draft["draft_id"], "actor_a", {"format": "png"})
        self.assertEqual(preview["draft"]["draft_id"], draft["draft_id"])
        with self.assertRaises(DomainError) as denied:
            svc.get_poster_draft(wid, draft["draft_id"], "actor_b")
        self.assertEqual(denied.exception.status_code, 404)
        catalog = svc.preview_catalog(wid, "actor_a", {"offering_ids": [product["offering_id"]]})
        published = svc.publish_catalog(wid, "actor_a", catalog["draft"]["version_id"])
        self.assertIn("Produk", svc.get_public_catalog(published["public_path"].split("/")[-1]))

    def test_poster_export_serializes_with_revision_update(self):
        from concurrent.futures import ThreadPoolExecutor
        from app.ai_image import StubImageProvider
        from app.service import render_poster_artifact

        svc = self.server.service
        _, workspace = svc.create_workspace({"name": "Poster lock PG"}, actor="actor_a")
        wid = workspace["workspace_id"]
        _, product = svc.create_offering(wid, "actor_a", {"name": "Produk", "offering_type": "goods", "unit": "pcs", "unit_price_idr": 12000})
        asset_id = "img_" + "2" * 32
        svc.generate_creative_image(wid, "actor_a", asset_id, {"offering_id": product["offering_id"], "style": "studio"}, provider=StubImageProvider("valid"))
        _, draft = svc.create_poster_draft(wid, "actor_a", {"asset_id": asset_id, "offering_id": product["offering_id"], "title": "Poster Uji", "headline": "Promo"})
        draft_id = draft["draft_id"]
        preview = svc.preview_poster_draft(wid, draft_id, "actor_a", {"format": "svg"})
        rendering, release, updating, updated = (threading.Event() for _ in range(4))

        def delayed_render(*args, **kwargs):
            rendering.set()
            if not release.wait(10):
                raise TimeoutError("export test release timed out")
            return render_poster_artifact(*args, **kwargs)

        def update():
            updating.set()
            try:
                return svc.update_poster_draft(wid, draft_id, "actor_a", {"headline": "Promo baru", "expected_version": 1})
            finally:
                updated.set()

        with mock.patch("app.service.render_poster_artifact", side_effect=delayed_render), ThreadPoolExecutor(max_workers=2) as pool:
            exported = pool.submit(svc.export_poster_draft, wid, draft_id, "actor_a", {
                "format": "svg", "expected_version": 1, "preview_sha256": preview["preview_sha256"],
            })
            try:
                self.assertTrue(rendering.wait(10))
                changed = pool.submit(update)
                self.assertTrue(updating.wait(10))
                self.assertFalse(updated.wait(0.3), "revision update passed the export lock")
            finally:
                release.set()
            self.assertEqual(exported.result(timeout=10)["draft"]["version"], 1)
            self.assertEqual(changed.result(timeout=10)["version"], 2)

        rendering.clear()
        release.clear()
        with mock.patch("app.service.render_poster_artifact", side_effect=delayed_render), ThreadPoolExecutor(max_workers=2) as pool:
            temporary = pool.submit(svc.preview_poster_draft, wid, draft_id, "actor_a", {
                "format": "svg", "changes": {"headline": "Percobaan", "expected_version": 2},
            })
            try:
                self.assertTrue(rendering.wait(10))
                changed = pool.submit(svc.update_poster_draft, wid, draft_id, "actor_a", {
                    "headline": "Versi ketiga", "expected_version": 2,
                })
                self.assertEqual(changed.result(timeout=5)["version"], 3)
            finally:
                release.set()
            self.assertEqual(temporary.result(timeout=10)["draft"]["version"], 2)

    def test_production_private_ai_and_admin_mfa(self):
        from base64 import b32encode, b64encode
        from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
        import secrets
        import time

        from fastapi.testclient import TestClient

        from app.admin_auth import _totp
        from app.creative import encode_png_rgb
        from app.v3 import app

        seen = []

        class Provider(BaseHTTPRequestHandler):
            def log_message(self, *_args):
                pass

            def do_POST(self):
                request = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                seen.append((self.path, request))
                if self.path.endswith("/images/generations"):
                    result = {"data": [{"b64_json": b64encode(encode_png_rgb(1, 1, b"\x00\x00\x00")).decode("ascii")}]}
                else:
                    prompt = request["messages"][-1]["content"]
                    content = "Terima kasih"
                    if "pilihan yang diberikan." in prompt:
                        choices = json.loads(prompt.splitlines()[-1])["choices"]
                        content = json.dumps({key: values[0] for key, values in choices.items()})
                    elif "numeric_claims (object matching metrics)" in prompt:
                        snapshot = json.loads(prompt.splitlines()[-1])
                        content = json.dumps({
                            "summary": "Ringkasan sintetis", "highlights": [], "missing_data": [],
                            "numeric_claims": snapshot["metrics"], "citations": {
                                "snapshot_id": snapshot["snapshot_id"], "period_date": snapshot["period"]["date"],
                                "source_ids": snapshot["source_ids"],
                            },
                        })
                    result = {"choices": [{"message": {"role": "assistant", "content": content}, "finish_reason": "stop"}]}
                reply = json.dumps(result).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(reply)))
                self.end_headers()
                self.wfile.write(reply)

        provider = ThreadingHTTPServer(("127.0.0.1", 0), Provider)
        provider_thread = threading.Thread(target=provider.serve_forever, daemon=True)
        provider_thread.start()
        self.addCleanup(provider.server_close)
        self.addCleanup(provider_thread.join)
        self.addCleanup(provider.shutdown)

        svc = self.server.service
        admin = svc.provision_admin_user(full_name="Admin", email="private-admin@example.test", password="SandiAman123!")
        member = svc.provision_admin_user(full_name="Pemilik", email="private-user@example.test", password="SandiAman123!")
        outsider = svc.provision_admin_user(full_name="Lain", email="private-other@example.test", password="SandiAman123!")
        svc.provision_super_admin(admin["user_id"])
        password = "SandiAman123!"
        stale_token = svc.login_user({"email": admin["email"], "password": password})["token"]
        _, workspace = svc.create_workspace({"name": "AI Privat"}, actor=member["user_id"])
        wid = workspace["workspace_id"]
        _, foreign = svc.create_workspace({"name": "Tenant Lain"}, actor=outsider["user_id"])
        secret = secrets.token_bytes(20)
        proxy_secret = secrets.token_hex(24)
        instant = int(time.time())

        with mock.patch.dict(os.environ, {
            "MARKETSTUDIO_ENV": "production",
            "MARKETSTUDIO_REGISTRATION_MODE": "closed",
            "MARKETSTUDIO_PUBLIC_MODE": "0",
            "MARKETSTUDIO_PRIVATE_AI": "1",
            "MARKETSTUDIO_PRIVATE_AI_USERS": member["user_id"],
            "MARKETSTUDIO_ADMIN_TOTP_SECRET": b32encode(secret).decode("ascii"),
            "NINE_ROUTER_BASE_URL": f"http://127.0.0.1:{provider.server_port}",
            "MARKETSTUDIO_AI_EGRESS_ALLOW": "127.0.0.1",
            "NINE_ROUTER_API_KEY": secrets.token_hex(20),
            "NINE_ROUTER_CHAT_MODEL": "test/chat-model",
            "NINE_ROUTER_IMAGE_MODEL": "test/image-model",
        }, clear=True), mock.patch("app.admin_auth.time.time", return_value=instant):
            with self.subTest("transport"):
                for key, value in {
                    "service": svc, "env_mode": "production", "proxy_secret": proxy_secret,
                    "registration_mode": "closed", "identities": set(),
                }.items():
                    self.enterContext(mock.patch.object(app.state, key, value, create=True))
                client = TestClient(app, base_url="https://testserver")
                self.addCleanup(client.close)
                via_proxy = {"x-marketstudio-proxy-secret": proxy_secret}
                admin_login = {"email": admin["email"], "password": password}
                self.assertEqual(client.get("/v1/admin/overview", headers={**via_proxy, "Authorization": f"Bearer {stale_token}"}).status_code, 401)
                required = client.post("/v1/auth/login", headers=via_proxy, json=admin_login)
                self.assertEqual((required.status_code, required.json()["code"]), (403, "admin_mfa_required"))
                admin_login["totp_code"] = _totp(secret, instant // 30)
                logged_in = client.post("/v1/auth/login", headers=via_proxy, json=admin_login)
                self.assertEqual(logged_in.status_code, 200, logged_in.text)
                admin_headers = {**via_proxy, "Authorization": f"Bearer {logged_in.json()['item']['token']}"}
                self.assertEqual(client.get("/v1/admin/overview", headers=admin_headers).status_code, 200)
                self.assertEqual(client.post("/v1/auth/login", headers=via_proxy, json=admin_login).status_code, 403)

                def login(user):
                    return svc.login_user({"email": user["email"], "password": password})["token"]

                user_headers = {**via_proxy, "Authorization": f"Bearer {login(member)}"}
                outside_headers = {**via_proxy, "Authorization": f"Bearer {login(outsider)}", "x-marketstudio-ai-consent": "1"}
                chat = f"/v1/workspaces/{wid}/chat/completions"
                chat_body = {"messages": [{"role": "user", "content": "Pesan sintetis"}], "stream": False}
                base = f"/v1/workspaces/{wid}"
                consent_headers = {**user_headers, "x-marketstudio-ai-consent": "1"}
                self.assertTrue(svc.runtime_setting("private_ai"))
                for path, body in (
                    ("chat/completions", chat_body),
                    ("images/generations", {"prompt": "Gambar sintetis"}),
                    ("creative-drafts/caption", {"tone": "friendly"}),
                    ("reports/daily/ai-review", {}),
                ):
                    denied = client.post(f"{base}/{path}", headers=consent_headers, json=body)
                    self.assertEqual((denied.status_code, denied.json()["code"]), (403, "ai_public_disabled"), path)
                for url in ("/v1/models/chat", "/v1/models/image", f"{base}/ai-review/config"):
                    denied = client.get(url, headers=consent_headers, params={"workspace_id": wid})
                    self.assertEqual((denied.status_code, denied.json()["code"]), (403, "ai_public_disabled"), url)
                capabilities = client.get(f"{base}/capabilities", headers=user_headers).json()["item"]
                for capability in ("ai.chat", "ai.review", "ai.tools.execute", "creative.generate"):
                    self.assertFalse(capabilities[capability], capability)
                for capability in ("finance.read", "spreadsheet.write", "creative.write"):
                    self.assertTrue(capabilities[capability], capability)
                system = client.get("/v1/admin/system", headers=admin_headers).json()["item"]
                self.assertEqual(system["private_ai_policy"], "suspended")
                for path in ("reports/daily", "workbook"):
                    available = client.get(f"{base}/{path}", headers=user_headers)
                    self.assertEqual(available.status_code, 200, available.text)
                asset_id = svc.list_creative_assets(wid, member["user_id"])[0]["asset_id"]
                manual = client.post(f"{base}/creative-drafts", headers=user_headers, json={
                    "title": "Draft manual", "headline": "Promo usaha", "caption": "Caption manual", "asset_id": asset_id,
                })
                self.assertEqual(manual.status_code, 201, manual.text)
                self.assertEqual(manual.json()["item"]["caption"], "Caption manual")
                self.assertFalse(seen)

                self.enterContext(mock.patch("app.v3.PRODUCTION_AI_RELEASE_ENABLED", True))
                self.assertEqual(client.post(chat, headers=outside_headers, json=chat_body).status_code, 403)
                self.assertEqual(client.post(chat, headers=user_headers, json=chat_body).json()["code"], "ai_consent_required")
                user_headers["x-marketstudio-ai-consent"] = "1"
                self.assertEqual(client.post(f"/v1/workspaces/{foreign['workspace_id']}/chat/completions", headers=user_headers, json=chat_body).status_code, 404)
                with mock.patch.dict(os.environ, {"MARKETSTUDIO_PUBLIC_MODE": "1"}):
                    self.assertEqual(client.post(chat, headers=user_headers, json=chat_body).json()["code"], "ai_public_disabled")
                self.assertFalse(seen)

                for _ in range(6):
                    response = client.post(chat, headers=user_headers, json=chat_body)
                    self.assertEqual(response.status_code, 200, response.text)
                self.assertEqual(client.post(chat, headers=user_headers, json=chat_body).status_code, 429)
                self.assertEqual(len(seen), 6)
                self.assertEqual(seen[0][0], "/v1/chat/completions")
                request_id = response.json()["request_id"]
                logs = client.get("/v1/admin/audit", params={"category": "ai", "request_id": request_id}, headers=admin_headers)
                self.assertEqual(logs.json()["item"]["total"], 1)
                self.assertNotIn("Pesan sintetis", logs.text)
                image = f"/v1/workspaces/{wid}/images/generations"
                image_body = {"prompt": "Gambar sintetis"}
                self.assertEqual(client.get("/v1/models/image", headers=user_headers, params={"workspace_id": wid}).json()["data"][0]["id"], "test/image-model")
                svc.set_user_entitlement(admin["user_id"], member["user_id"], "creative.generate", False, "Uji hak anggota")
                self.assertEqual(client.post(image, headers=user_headers, json=image_body).status_code, 403)
                self.assertEqual(client.get("/v1/models/image", headers=user_headers, params={"workspace_id": wid}).status_code, 403)
                self.assertEqual(len(seen), 6)
                svc.set_user_entitlement(admin["user_id"], member["user_id"], "creative.generate", True, "Uji akses gambar")
                limits = mock.patch.dict(quota.DEFAULT_DAILY_LIMITS, {"chat": 1000, "image": 1000})
                limits.start()
                self.addCleanup(limits.stop)
                for _ in range(2):
                    generated = client.post(image, headers=user_headers, json=image_body)
                    self.assertEqual(generated.status_code, 200, generated.text)
                    self.assertEqual(generated.json()["item"]["mime_type"], "image/png")
                self.assertEqual(client.post(image, headers=user_headers, json=image_body).status_code, 429)
                self.assertEqual(seen[-1][0], "/v1/images/generations")

                review = f"/v1/workspaces/{wid}/reports/daily/ai-review"
                self.assertEqual(client.post(review, headers={**user_headers, "x-marketstudio-ai-consent": "0"}, json={}).status_code, 403)
                reviewed = client.post(review, headers=user_headers, json={})
                self.assertEqual(reviewed.status_code, 200, reviewed.text)
                self.assertEqual(reviewed.json()["item"]["status"], "succeeded", reviewed.text)

                status, offering = svc.create_offering(wid, member["user_id"], {
                    "name": "Produk Privat Uji", "offering_type": "service", "unit": "layanan", "unit_price_idr": 15000,
                }, actor=member["user_id"])
                self.assertEqual(status, 201)
                asset = svc.list_creative_assets(wid, member["user_id"])[0]["asset_id"]
                caption = f"/v1/workspaces/{wid}/creative-drafts/caption"
                captioned = client.post(caption, headers=user_headers, json={"offering_id": offering["offering_id"], "asset_id": asset, "tone": "friendly"})
                self.assertEqual(captioned.status_code, 201, captioned.text)
                self.assertNotIn("Produk Privat Uji", json.dumps(seen[-1][1]))

                draft_url = f"/v1/workspaces/{wid}/creative-drafts/{captioned.json()['item']['draft_id']}"
                self.assertEqual(client.post(f"{draft_url}/archive", headers=user_headers, json={}).status_code, 422)
                archived = client.post(f"{draft_url}/archive", headers=user_headers, json={"reason": "Uji arsip"})
                self.assertEqual(archived.status_code, 200, archived.text)
                self.assertEqual(archived.json()["item"]["status"], "archived")
                self.assertEqual(client.put(draft_url, headers=user_headers, json={"caption": "Tidak boleh"}).status_code, 409)
                restored = client.post(f"{draft_url}/restore", headers=user_headers, json={"reason": "Uji pemulihan"})
                self.assertEqual(restored.json()["item"]["status"], "draft")
                updated = client.put(draft_url, headers=user_headers, json={"caption": "Caption diperbarui #Uji"})
                self.assertEqual(updated.status_code, 200, updated.text)
                self.assertEqual(updated.json()["item"]["caption"], "Caption diperbarui #Uji")

                settings = "/v1/admin/settings"
                disable = {"key": "spreadsheet", "enabled": False, "reason": "Uji kebijakan runtime", "confirmed": True}
                self.assertEqual(client.put(settings, headers=user_headers, json=disable).status_code, 403)
                self.assertEqual(client.put(settings, headers=admin_headers, json={**disable, "confirmed": False}).status_code, 422)
                changed = client.put(settings, headers=admin_headers, json=disable)
                self.assertEqual(changed.status_code, 200, changed.text)
                events = client.get("/v1/admin/audit", headers=admin_headers, params={"category": "system", "request_id": changed.json()["request_id"]})
                setting_change = events.json()["item"]["items"][0]["setting_change"]
                self.assertTrue(setting_change["previous"])
                self.assertFalse(setting_change["enabled"])
                self.assertEqual(setting_change["reason"], disable["reason"])
                caps = client.get(f"/v1/workspaces/{wid}/capabilities", headers=user_headers).json()["item"]
                self.assertFalse(caps["spreadsheet.read"])
                self.assertEqual(client.get(f"/v1/workspaces/{wid}/workbook", headers=user_headers).status_code, 403)

                enabled_maintenance = client.put(settings, headers=admin_headers, json={**disable, "key": "maintenance", "enabled": True})
                self.assertEqual(enabled_maintenance.status_code, 200, enabled_maintenance.text)
                self.assertEqual(client.post(f"/v1/workspaces/{wid}/offerings", headers=user_headers, json={}).json()["code"], "maintenance_mode")
                self.assertEqual(client.put(settings, headers=admin_headers, json={**disable, "key": "maintenance"}).status_code, 200)
                self.assertEqual(client.put(settings, headers=admin_headers, json={**disable, "key": "private_ai"}).status_code, 200)
                self.assertEqual(client.post(review, headers=user_headers, json={}).json()["code"], "ai_public_disabled")


    def test_unknown_membership_role_fails_closed(self) -> None:
        svc = BaselineService(database_url=self.pg_url, backend="postgres")
        try:
            user = svc.provision_admin_user(full_name="Role Unknown", email="unknown-role@example.test", password="SandiAman123!")
            uid = user["user_id"]
            payload = {"name": "Private", "business_type": "goods"}
            _, workspace = svc.create_workspace(payload, idempotency_key="unknown", actor=uid)
            wid = workspace["workspace_id"]
            svc.set_membership_role(wid, uid, "unknown_role")
            self.assertEqual(svc.list_workspaces(uid), [])
            self.assertEqual(svc.get_current_user_profile(uid)["workspaces"], [])
            self.assertIsNone(svc.login_user({"email": user["email"], "password": "SandiAman123!"})["workspace"])
            with self.assertRaises(DomainError) as denied:
                svc.get_daily_report(wid, uid)
            self.assertEqual(denied.exception.status_code, 404)
            with self.assertRaises(DomainError) as replay:
                svc.create_workspace(payload, idempotency_key="unknown", actor=uid)
            self.assertEqual(replay.exception.status_code, 403)
        finally:
            svc.close()

    def test_admin_user_filters(self) -> None:
        svc = BaselineService(database_url=self.pg_url, backend="postgres")
        try:
            admin = svc.provision_admin_user(full_name="Admin Filter", email="filter-admin@example.test", password="SandiAman123!")
            svc.provision_super_admin(admin["user_id"])
            user = svc.provision_admin_user(full_name="User Filter", email="filter-user@example.test", password="SandiAman123!")
            admins = svc.list_admin_users(admin["user_id"], status="active", global_role="SUPER_ADMIN")
            self.assertEqual([item["user_id"] for item in admins["items"]], [admin["user_id"]])
            self.assertEqual(svc.list_admin_users(admin["user_id"], status="suspended")["total"], 0)
            request_id = "req_pg_admin_test"
            svc.set_user_entitlement(admin["user_id"], user["user_id"], "ai.chat", False, "Uji audit", request_id=request_id)
            events = svc.list_admin_audit(admin["user_id"], request_id=request_id)
            self.assertEqual(events["total"], 1)
            self.assertEqual(events["items"][0]["entitlement_change"]["request_id"], request_id)

            with self.assertRaises(DomainError):
                svc.list_admin_users(user["user_id"], global_role="SUPER_ADMIN")
        finally:
            svc.close()

    def test_offering_redaction_after_finance_access_revoked(self) -> None:
        svc = BaselineService(database_url=self.pg_url, backend="postgres")
        try:
            user = svc.provision_admin_user(full_name="Uji Akses", email="redaction@example.test", password="SandiAman123!")
            uid = user["user_id"]
            _, workspace = svc.create_workspace({"name": "Uji", "business_type": "services"}, actor=uid)
            wid = workspace["workspace_id"]
            _, offering = svc.create_offering(wid, uid, {"name": "Servis", "offering_type": "service", "unit": "kali", "unit_price_idr": 1000, "service_cost_idr": 400})
            oid = offering["offering_id"]
            self.assertEqual(offering["unit_cost_idr"], 400)
            _, price = svc.save_pricing_decision(wid, oid, uid, {"new_price_idr": 1500}, idempotency_key="price")
            self.assertEqual(price["decision"]["unit_cost_idr"], 400)
            with db_transaction(database_url=self.pg_url) as conn:
                conn.execute("UPDATE user_feature_entitlements SET enabled = ? WHERE user_id = ? AND feature_key = ?", (False, uid, "finance.read"))
            self.assertIsNone(svc.list_offerings(wid, uid)[0]["unit_cost_idr"])
            self.assertIsNone(svc.get_offering(wid, oid, uid)["service_cost_idr"])
            _, replay = svc.save_pricing_decision(wid, oid, uid, {"new_price_idr": 1500}, idempotency_key="price")
            self.assertIsNone(replay["decision"]["unit_cost_idr"])
            self.assertIsNone(replay["offering"]["margin_idr"])
            with db_transaction(database_url=self.pg_url) as conn:
                conn.execute("UPDATE user_feature_entitlements SET enabled = ? WHERE user_id = ? AND feature_key = ?", (False, uid, "products.read"))
            for read in (lambda: svc.list_benchmark_snapshots(wid, uid), lambda: svc.get_offering(wid, oid, uid), lambda: svc.list_pricing_decisions(wid, oid, uid)):
                with self.assertRaises(DomainError) as denied:
                    read()
                self.assertEqual(denied.exception.status_code, 403)

        finally:
            svc.close()

    def test_finance_inventory_baseline_preserves_explicit_denial(self) -> None:
        self._stop_server()
        rollback_migrations(self.pg_url, to_version="0015")
        svc = BaselineService(database_url=self.pg_url, backend="postgres")
        try:
            user = svc.provision_admin_user(full_name="Uji Keuangan", email="finance-migration@example.test", password="SandiAman123!")
            with db_transaction(database_url=self.pg_url) as conn:
                conn.execute("UPDATE user_feature_entitlements SET enabled = ? WHERE user_id = ? AND feature_key = ?", (False, user["user_id"], "finance.read"))
                conn.execute("DELETE FROM user_feature_entitlements WHERE user_id = ? AND feature_key = ?", (user["user_id"], "inventory.read"))
            self.assertEqual(apply_migrations(self.pg_url), ["0016", "0017", "0018", "0019", "0020", "0021", "0022", "0023", "0024", "0025", "0026", "0027", "0028", "0029", "0030"])
            with db_transaction(database_url=self.pg_url) as conn:
                rows = conn.execute("SELECT feature_key, enabled FROM user_feature_entitlements WHERE user_id = ?", (user["user_id"],)).fetchall()
            grants = {row["feature_key"]: bool(row["enabled"]) for row in rows}
            self.assertFalse(grants["finance.read"])
            self.assertTrue(grants["inventory.read"])
        finally:
            svc.close()

    def test_creative_baseline_migration_preserves_explicit_denial(self) -> None:
        self._stop_server()
        rollback_migrations(self.pg_url, to_version="0014")
        svc = BaselineService(database_url=self.pg_url, backend="postgres")
        try:
            user = svc.provision_admin_user(full_name="Uji Creative", email="creative-migration@example.test", password="SandiAman123!")
            with db_transaction(database_url=self.pg_url) as conn:
                conn.execute("UPDATE user_feature_entitlements SET enabled = ? WHERE user_id = ? AND feature_key = ?", (False, user["user_id"], "creative.read"))
                conn.execute("DELETE FROM user_feature_entitlements WHERE user_id = ? AND feature_key = ?", (user["user_id"], "creative.write"))
            self.assertEqual(apply_migrations(self.pg_url), ["0015", "0016", "0017", "0018", "0019", "0020", "0021", "0022", "0023", "0024", "0025", "0026", "0027", "0028", "0029", "0030"])
            with db_transaction(database_url=self.pg_url) as conn:
                rows = conn.execute("SELECT feature_key, enabled FROM user_feature_entitlements WHERE user_id = ?", (user["user_id"],)).fetchall()
            grants = {row["feature_key"]: bool(row["enabled"]) for row in rows}
            self.assertFalse(grants["creative.read"])
            self.assertTrue(grants["creative.write"])
        finally:
            svc.close()

    def test_queue_limit_holds_under_concurrent_postgres_admission(self) -> None:
        from concurrent.futures import ThreadPoolExecutor

        barrier = threading.Barrier(2)

        def enqueue(workspace_id):
            with db_transaction(database_url=self.pg_url) as conn:
                barrier.wait(timeout=5)
                try:
                    job = jobs.enqueue_tx(conn, kind="fixture", workspace_id=workspace_id, max_depth=1)
                    return job["status"]
                except DomainError as error:
                    return error.code

        with ThreadPoolExecutor(max_workers=2) as worker:
            self.assertCountEqual(worker.map(enqueue, ("ws-a", "ws-b")), ["queued", "job_queue_full"])

    def test_queue_replay_is_idempotent_when_parallel_admission_fills_queue(self) -> None:
        from concurrent.futures import ThreadPoolExecutor

        barrier = threading.Barrier(2)

        def enqueue(_):
            with db_transaction(database_url=self.pg_url) as conn:
                barrier.wait(timeout=5)
                return jobs.enqueue_tx(conn, kind="fixture", workspace_id="ws-a",
                                       idempotency_key="same-key", max_depth=1)["job_id"]

        with ThreadPoolExecutor(max_workers=2) as worker:
            identifiers = list(worker.map(enqueue, range(2)))
        self.assertEqual(identifiers[0], identifiers[1])

    def test_poster_idempotency_rejects_parallel_other_actor(self) -> None:
        from concurrent.futures import ThreadPoolExecutor

        barrier = threading.Barrier(2)

        def enqueue(actor):
            with db_transaction(database_url=self.pg_url) as conn:
                barrier.wait(timeout=5)
                try:
                    job = jobs.enqueue_tx(conn, kind="creative.poster_image", workspace_id="ws-a",
                                          created_by=actor, payload={"actor_id": actor}, idempotency_key="same-key")
                    return job["created_by"]
                except DomainError as error:
                    return error.code

        with ThreadPoolExecutor(max_workers=2) as worker:
            results = list(worker.map(enqueue, ("actor_a", "actor_b")))
        self.assertEqual(results.count("idempotency_conflict"), 1)
        self.assertEqual(len(set(results) & {"actor_a", "actor_b"}), 1)

    def test_catalog_import_admission_is_serialized_across_postgres_connections(self) -> None:
        from concurrent.futures import ThreadPoolExecutor

        service = self.server.service
        _, workspace = service.create_workspace({"name": "Impor paralel", "business_type": "goods"}, actor="actor_a")
        ws = workspace["workspace_id"]
        barrier = threading.Barrier(2)

        def enqueue(key):
            barrier.wait(timeout=5)
            try:
                return service.enqueue_job("catalog.bulk_import", {"rows": []}, workspace_id=ws, created_by="actor_a",
                                           idempotency_key=key, single_active_import=True)
            except DomainError as error:
                return error.code

        with ThreadPoolExecutor(max_workers=2) as worker:
            results = list(worker.map(enqueue, ("import-one", "import-two")))
        accepted = [result for result in results if isinstance(result, dict)]
        self.assertEqual(len(accepted), 1)
        self.assertIn("catalog_import_active", results)
        self.assertEqual(service.active_catalog_import(ws, "actor_a")["job_id"], accepted[0]["job_id"])

    def test_pg_poster_cancel_reserves_quota_and_fences_late_provider_output(self) -> None:
        from app.ai_image import StubImageProvider

        service = self.server.service
        _, workspace = service.create_workspace({"name": "Poster PG", "business_type": "goods"}, actor="actor_a")
        ws = workspace["workspace_id"]
        _, offering = service.create_offering(ws, "actor_a", {
            "name": "Kopi", "offering_type": "goods", "unit": "kg", "unit_price_idr": 1000,
        }, actor="actor_a")
        asset_id = "img_" + "1" * 32
        job = service.enqueue_job("creative.poster_image", {
            "workspace_id": ws, "actor_id": "actor_a", "asset_id": asset_id,
            "offering_id": offering["offering_id"], "style": "studio",
        }, workspace_id=ws)
        provider = StubImageProvider("valid")
        generate = provider.generate

        def late_image(prompt):
            service.cancel_job(job["job_id"])
            return generate(prompt)

        with mock.patch("app.service.configured_provider", return_value=provider), \
                mock.patch.object(provider, "generate", side_effect=late_image):
            jobs.JobWorker(service).run_once()

        self.assertEqual(service.get_job(job["job_id"])["status"], "canceled")
        self.assertEqual(service.recover_expired_jobs(), 0)
        with db_transaction(database_url=self.pg_url) as conn:
            self.assertIsNone(conn.execute("SELECT 1 FROM poster_dispatches WHERE job_id = ?", (job["job_id"],)).fetchone())
            usage = conn.execute("SELECT reserved, committed FROM ai_daily_usage WHERE workspace_id = ?", (ws,)).fetchone()
            self.assertEqual((usage["reserved"], usage["committed"]), (1, 0))
            attempt = conn.execute(
                "SELECT status, png FROM creative_image_attempts WHERE workspace_id = ? AND asset_id = ?", (ws, asset_id),
            ).fetchone()
            self.assertEqual(attempt["status"], "cancelled")
            self.assertIsNone(attempt["png"])

    def test_pg_recovery_rechecks_lease_after_concurrent_renewal(self) -> None:
        service = self.server.service
        queued = service.enqueue_job("demo")
        moment = jobs.utc_now()
        with db_transaction(database_url=self.pg_url) as conn:
            claimed = jobs.claim_tx(conn, "worker", now=moment)
        expiry = jobs.parse_iso(claimed["lease_expires_at"])
        recovery_time = expiry + timedelta(seconds=1)

        with db_transaction(database_url=self.pg_url) as conn:
            execute = conn.execute

            def renew_before_update(sql, params=()):
                if sql.lstrip().startswith("UPDATE jobs"):
                    with db_transaction(database_url=self.pg_url) as other:
                        self.assertTrue(jobs.heartbeat_tx(
                            other, queued["job_id"], "worker", now=expiry - timedelta(seconds=1),
                        ))
                return execute(sql, params)

            with mock.patch.object(conn, "execute", side_effect=renew_before_update):
                recovered = jobs.recover_expired_tx(conn, now=recovery_time)

        self.assertEqual(recovered, 0)
        self.assertEqual(service.get_job(queued["job_id"])["status"], "running")

    def test_pg_worker_failure_rechecks_lease_after_concurrent_cancellation(self) -> None:
        service = self.server.service
        queued = service.enqueue_job("demo")
        service.claim_job("worker")
        with db_transaction(database_url=self.pg_url) as conn:
            execute = conn.execute

            def cancel_before_update(sql, params):
                if sql.lstrip().startswith("UPDATE jobs"):
                    service.cancel_job(queued["job_id"])
                return execute(sql, params)

            with mock.patch.object(conn, "execute", side_effect=cancel_before_update):
                status = jobs.fail_tx(conn, queued["job_id"], "worker", "late error")

        self.assertEqual(status, "ignored")
        self.assertEqual(service.get_job(queued["job_id"])["status"], "canceled")

    def test_pg_migrations_apply_idempotent_rollback_and_checksum(self) -> None:
        self._stop_server()

        # 1. Roll back all applied migrations down to 0000
        rolled_all = rollback_migrations(self.pg_url, to_version="0000")
        self.assertEqual(rolled_all, ["0030", "0029", "0028", "0027", "0026", "0025", "0024", "0023", "0022", "0021", "0020", "0019", "0018", "0017", "0016", "0015", "0014", "0013", "0012", "0011", "0010", "0009", "0008", "0007", "0006", "0005", "0004", "0003", "0002", "0001"])
        status_empty = get_migration_status(self.pg_url)
        self.assertEqual(status_empty["applied"], [])
        self.assertEqual(status_empty["pending"], ["0001", "0002", "0003", "0004", "0005", "0006", "0007", "0008", "0009", "0010", "0011", "0012", "0013", "0014", "0015", "0016", "0017", "0018", "0019", "0020", "0021", "0022", "0023", "0024", "0025", "0026", "0027", "0028", "0029", "0030"])
        self.assertFalse(status_empty["current"])

        with db_transaction(database_url=self.pg_url) as conn:
            for tbl in self._DOMAIN_TABLES:
                reg = conn.execute("SELECT to_regclass(?) AS reg", (tbl,)).fetchone()["reg"]
                self.assertIsNone(reg, f"Table {tbl} should be dropped after rollback to 0000")

        # init_db with auto_migrate=False fails cleanly when migrations are pending
        with self.assertRaises(MigrationError):
            init_db(database_url=self.pg_url, auto_migrate=False)

        # 2. Apply migrations up cleanly + verify idempotent re-run
        applied = apply_migrations(self.pg_url)
        self.assertEqual(applied, ["0001", "0002", "0003", "0004", "0005", "0006", "0007", "0008", "0009", "0010", "0011", "0012", "0013", "0014", "0015", "0016", "0017", "0018", "0019", "0020", "0021", "0022", "0023", "0024", "0025", "0026", "0027", "0028", "0029", "0030"])
        applied_again = apply_migrations(self.pg_url)
        self.assertEqual(applied_again, [])
        with db_transaction(database_url=self.pg_url) as conn:
            is_curr, pending, mismatches = verify_migrations_current(conn._conn)
            self.assertTrue(is_curr)
            self.assertEqual(pending, [])
            self.assertEqual(mismatches, [])

        status_current = get_migration_status(self.pg_url)
        self.assertTrue(status_current["current"])
        self.assertEqual([a["version"] for a in status_current["applied"]], ["0001", "0002", "0003", "0004", "0005", "0006", "0007", "0008", "0009", "0010", "0011", "0012", "0013", "0014", "0015", "0016", "0017", "0018", "0019", "0020", "0021", "0022", "0023", "0024", "0025", "0026", "0027", "0028", "0029", "0030"])
        self.assertIn("://***@", status_current["target"])
        parsed_pg = urlsplit(self.pg_url)
        if parsed_pg.password:
            self.assertNotIn(parsed_pg.password, status_current["target"])
        if parsed_pg.username:
            self.assertNotEqual(parsed_pg.username, urlsplit(status_current["target"]).username)

        # Inspect PostgreSQL column types & RLS flags
        with db_transaction(database_url=self.pg_url) as conn:
            cols = {
                (r["table_name"], r["column_name"]): r["data_type"]
                for r in conn.execute(
                    """
                    SELECT table_name, column_name, data_type
                    FROM information_schema.columns
                    WHERE table_schema = current_schema()
                    """
                ).fetchall()
            }
            self.assertEqual(cols[("workspaces", "is_demo")], "boolean")
            self.assertEqual(cols[("workspaces", "demo_slug")], "text")
            self.assertEqual(cols[("offerings", "unit_price_idr")], "bigint")
            self.assertEqual(cols[("offerings", "requires_stock_movement")], "boolean")
            self.assertEqual(cols[("purchases", "qty")], "numeric")
            self.assertEqual(cols[("sales", "occurred_at")], "timestamp with time zone")
            self.assertEqual(cols[("inventory_pools", "qty_on_hand")], "numeric")
            self.assertEqual(cols[("inventory_pools", "total_value_idr")], "bigint")

            rls_rows = conn.execute(
                """
                SELECT relname, relrowsecurity
                FROM pg_class c
                JOIN pg_namespace n ON n.oid = c.relnamespace
                WHERE n.nspname = current_schema() AND c.relkind = 'r'
                """
            ).fetchall()
            rls_map = {r["relname"]: bool(r["relrowsecurity"]) for r in rls_rows}
            for tbl in self._DOMAIN_TABLES + ("schema_migrations",):
                self.assertTrue(rls_map.get(tbl), f"RLS should be enabled on {tbl}")

        # 3. Checksum drift detection using a temp copy of migrations
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp_migs = Path(tmpdir) / "pg"
            shutil.copytree("migrations/postgres", tmp_migs)
            target_up = tmp_migs / "0001_initial_schema.up.sql"
            target_up.write_text(target_up.read_text(encoding="utf-8") + "\n-- checksum drift\n", encoding="utf-8")
            with self.assertRaises(MigrationError):
                apply_migrations(self.pg_url, migrations_dir=tmp_migs)

        # Keep migration 0001, verify RLS is rolled back, then re-apply the rest.
        rolled_one = rollback_migrations(self.pg_url, steps=len(discover_migrations()) - 1)
        self.assertEqual(rolled_one, ["0030", "0029", "0028", "0027", "0026", "0025", "0024", "0023", "0022", "0021", "0020", "0019", "0018", "0017", "0016", "0015", "0014", "0013", "0012", "0011", "0010", "0009", "0008", "0007", "0006", "0005", "0004", "0003", "0002"])
        with db_transaction(database_url=self.pg_url) as conn:
            rls_sales = conn.execute(
                "SELECT relrowsecurity FROM pg_class WHERE relname = 'sales'"
            ).fetchone()["relrowsecurity"]
            self.assertFalse(bool(rls_sales))
        self.assertEqual(apply_migrations(self.pg_url), ["0002", "0003", "0004", "0005", "0006", "0007", "0008", "0009", "0010", "0011", "0012", "0013", "0014", "0015", "0016", "0017", "0018", "0019", "0020", "0021", "0022", "0023", "0024", "0025", "0026", "0027", "0028", "0029", "0030"])

    def test_pg_rls_and_service_pool_privileges_and_503_unavailable(self) -> None:
        import psycopg

        anon_role = "ms_anon_test"
        svc_role = "ms_service_test"
        test_pw = "local_role_pw_only"
        domain_csv = ", ".join(self._DOMAIN_TABLES)

        with db_transaction(database_url=self.pg_url) as conn:
            for role in (anon_role, svc_role):
                exists = conn.execute("SELECT 1 FROM pg_roles WHERE rolname = ?", (role,)).fetchone()
                if exists:
                    conn.execute(f"REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM {role}")
                    conn.execute(f"REVOKE ALL PRIVILEGES ON SCHEMA public FROM {role}")
                    conn.execute(f"DROP ROLE {role}")

            conn.execute(f"CREATE ROLE {anon_role} LOGIN PASSWORD '{test_pw}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS")
            conn.execute(f"CREATE ROLE {svc_role} LOGIN PASSWORD '{test_pw}' NOSUPERUSER NOCREATEDB NOCREATEROLE BYPASSRLS")
            conn.execute(f"GRANT USAGE ON SCHEMA public TO {anon_role}, {svc_role}")
            conn.execute(f"REVOKE ALL ON TABLE {domain_csv}, schema_migrations FROM {anon_role}")
            conn.execute(f"GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE {domain_csv} TO {svc_role}")
            conn.execute(f"GRANT SELECT ON TABLE schema_migrations TO {svc_role}")

        anon_dsn = _replace_dsn_credentials(self.pg_url, anon_role, test_pw)
        svc_dsn = _replace_dsn_credentials(self.pg_url, svc_role, test_pw)
        svc_server = None
        svc_thread = None

        try:
            # 1. Anon role blocked from both reading and writing
            for stmt in (
                "SELECT * FROM workspaces",
                "INSERT INTO workspaces (workspace_id, name, business_type, currency, timezone, created_at) VALUES ('w', 'x', 'y', 'IDR', 'Asia/Jakarta', NOW())",
                "SELECT * FROM schema_migrations",
            ):
                with self.assertRaises(psycopg.errors.InsufficientPrivilege):
                    with db_transaction(database_url=anon_dsn) as conn:
                        conn.execute(stmt)

            # 2. Service role starts server cleanly with auto_migrate=False (no DDL required) and runs full flow
            svc_server = create_server(
                host="127.0.0.1",
                port=0,
                database_url=svc_dsn,
                auto_migrate=False,
                use_pool=True,
            )
            svc_port = svc_server.server_address[1]
            svc_thread = threading.Thread(target=svc_server.serve_forever, daemon=True)
            svc_thread.start()
            svc_base = f"http://127.0.0.1:{svc_port}"

            s_health, health_body = self._request("GET", "/health", base_url=svc_base)
            self.assertEqual(s_health, 200)
            self.assertEqual(health_body["db_backend"], "postgres")

            tok = self._login("actor_a", "dev-a-pass", base_url=svc_base)
            s_ws, ws = self._request("POST", "/v1/workspaces", {"name": "Pool WS"}, token=tok, base_url=svc_base)
            self.assertEqual(s_ws, 201)
            ws_id = ws["item"]["workspace_id"]
            s_off, off = self._request(
                "POST",
                f"/v1/workspaces/{ws_id}/offerings",
                {"name": "Beras", "offering_type": "goods", "unit_price_idr": 15000, "unit": "kg"},
                token=tok,
                base_url=svc_base,
            )
            self.assertEqual(s_off, 201)
            self.assertEqual(off["item"]["tax_status"], "not_assessed")

            # Service role cannot perform DDL or TRUNCATE
            for forbidden in ("DROP TABLE sales", "TRUNCATE TABLE sales"):
                with self.assertRaises(psycopg.errors.InsufficientPrivilege):
                    with db_transaction(database_url=svc_dsn) as conn:
                        conn.execute(forbidden)

            # 3. Connection failure maps cleanly to DomainError(503) without leaking credentials
            bad_cfg = DatabaseConfig(
                backend="postgres",
                target="postgresql://baduser:never_leak_this_pw@127.0.0.1:1/bad_db",
                connect_timeout=1,
            )
            with self.assertRaises(DomainError) as ctx_503:
                with db_transaction(bad_cfg) as conn:
                    conn.execute("SELECT 1")
            self.assertEqual(ctx_503.exception.status_code, 503)
            self.assertEqual(ctx_503.exception.code, "database_unavailable")
            self.assertNotIn("never_leak_this_pw", ctx_503.exception.message)
        finally:
            if svc_server is not None:
                svc_server.shutdown()
                svc_server.server_close()
                if svc_thread is not None:
                    svc_thread.join(timeout=2)
            with db_transaction(database_url=self.pg_url) as conn:
                for role in (anon_role, svc_role):
                    conn.execute(f"REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM {role}")
                    conn.execute(f"REVOKE ALL PRIVILEGES ON SCHEMA public FROM {role}")
                    conn.execute(f"DROP ROLE IF EXISTS {role}")

    def test_pg_fa_warung_bakso_beras_and_fb_residual(self) -> None:
        _, ws_res = self._request("POST", "/v1/workspaces", {"name": "Warung Bakso & Beras"}, token=self.token_a)
        ws_id = ws_res["item"]["workspace_id"]
        _, off_a = self._request(
            "POST",
            f"/v1/workspaces/{ws_id}/offerings",
            {"name": "Daging & Beras Bakso", "offering_type": "goods", "unit_price_idr": 16000, "unit": "kg"},
            token=self.token_a,
        )
        off_a_id = off_a["item"]["offering_id"]
        self.assertNotIn("tax_amount", off_a["item"])
        self.assertEqual(off_a["item"]["tax_status"], "not_assessed")

        self._request(
            "POST",
            f"/v1/workspaces/{ws_id}/purchases",
            {"offering_id": off_a_id, "qty": "2", "total_cost_idr": 20000, "occurred_at": "2026-11-27T08:00:00+07:00"},
            token=self.token_a,
        )
        self._request(
            "POST",
            f"/v1/workspaces/{ws_id}/purchases",
            {"offering_id": off_a_id, "qty": "1", "total_cost_idr": 13000, "occurred_at": "2026-11-27T09:00:00+07:00"},
            token=self.token_a,
        )

        # F-A first sale: 0.5 kg -> HPP 5500, profit 2500, ending 2.5 kg / 27500, cash -25000
        s1_code, s1 = self._request(
            "POST",
            f"/v1/workspaces/{ws_id}/sales",
            {"lines": [{"offering_id": off_a_id, "qty": "0.5", "total_price_idr": 8000}], "occurred_at": "2026-11-27T10:00:00+07:00"},
            headers={"Idempotency-Key": "pg-fa-s1"},
            token=self.token_a,
        )
        self.assertEqual(s1_code, 201)
        self.assertEqual(s1["item"]["total_cogs_idr"], 5500)
        self.assertEqual(s1["item"]["gross_profit_idr"], 2500)
        self.assertEqual(s1["item"]["tax_status"], "not_assessed")
        self.assertNotIn("tax_amount", s1["item"])

        _, rep_fa = self._request("GET", f"/v1/workspaces/{ws_id}/reports/daily?date=2026-11-27", token=self.token_a)
        self.assertEqual(rep_fa["report"]["ending_inventory"]["total_qty"], "2.5")
        self.assertEqual(rep_fa["report"]["ending_inventory"]["total_value_idr"], 27500)
        self.assertEqual(rep_fa["report"]["net_cash_flow_idr"], -25000)

        # F-A extended: + 0.5 + 2.0 -> HPP 5500 / 22000, ending 0 / 0
        _, s2 = self._request(
            "POST",
            f"/v1/workspaces/{ws_id}/sales",
            {"lines": [{"offering_id": off_a_id, "qty": "0.5", "total_price_idr": 8000}], "occurred_at": "2026-11-27T11:00:00+07:00"},
            token=self.token_a,
        )
        _, s3 = self._request(
            "POST",
            f"/v1/workspaces/{ws_id}/sales",
            {"lines": [{"offering_id": off_a_id, "qty": "2.0", "total_price_idr": 32000}], "occurred_at": "2026-11-27T12:00:00+07:00"},
            token=self.token_a,
        )
        self.assertEqual([s2["item"]["total_cogs_idr"], s3["item"]["total_cogs_idr"]], [5500, 22000])

        # F-B residual: 3 units / 10.000 -> [3333, 3334, 3333], sum 10.000
        _, off_b = self._request(
            "POST",
            f"/v1/workspaces/{ws_id}/offerings",
            {"name": "Unit B", "offering_type": "goods", "unit_price_idr": 5000},
            token=self.token_a,
        )
        off_b_id = off_b["item"]["offering_id"]
        self._request(
            "POST",
            f"/v1/workspaces/{ws_id}/purchases",
            {"offering_id": off_b_id, "qty": "3", "total_cost_idr": 10000, "occurred_at": "2026-11-27T13:00:00+07:00"},
            token=self.token_a,
        )
        cogs_b = []
        for idx in range(3):
            _, sb = self._request(
                "POST",
                f"/v1/workspaces/{ws_id}/sales",
                {"lines": [{"offering_id": off_b_id, "qty": "1", "total_price_idr": 5000}], "occurred_at": f"2026-11-27T14:0{idx}:00+07:00"},
                token=self.token_a,
            )
            cogs_b.append(sb["item"]["total_cogs_idr"])
        self.assertEqual(cogs_b, [3333, 3334, 3333])
        self.assertEqual(sum(cogs_b), 10000)

        # Exact Decimal 0.1 + 0.2 = 0.3 NUMERIC precision
        _, off_dec = self._request(
            "POST",
            f"/v1/workspaces/{ws_id}/offerings",
            {"name": "Rempah", "offering_type": "goods", "unit_price_idr": 1000, "unit": "kg"},
            token=self.token_a,
        )
        off_dec_id = off_dec["item"]["offering_id"]
        self._request("POST", f"/v1/workspaces/{ws_id}/purchases", {"offering_id": off_dec_id, "qty": "0.1", "total_cost_idr": 100}, token=self.token_a)
        self._request("POST", f"/v1/workspaces/{ws_id}/purchases", {"offering_id": off_dec_id, "qty": "0.2", "total_cost_idr": 200}, token=self.token_a)
        with db_transaction(database_url=self.pg_url) as conn:
            pool_dec = conn.execute(
                "SELECT qty_on_hand, total_value_idr FROM inventory_pools WHERE workspace_id = ? AND offering_id = ?",
                (ws_id, off_dec_id),
            ).fetchone()
            self.assertEqual((pool_dec["qty_on_hand"], pool_dec["total_value_idr"]), ("0.3", 300))
        s_dec, _ = self._request(
            "POST",
            f"/v1/workspaces/{ws_id}/sales",
            {"lines": [{"offering_id": off_dec_id, "qty": "0.3", "total_price_idr": 500}]},
            token=self.token_a,
        )
        self.assertEqual(s_dec, 201)

    def test_pg_service_jasa_and_hybrid(self) -> None:
        _, ws_res = self._request("POST", "/v1/workspaces", {"name": "Jasa & Hybrid PG"}, token=self.token_a)
        ws_id = ws_res["item"]["workspace_id"]
        _, svc = self._request(
            "POST",
            f"/v1/workspaces/{ws_id}/offerings",
            {"name": "Konsultasi Jasa", "offering_type": "service", "unit_price_idr": 50000, "unit": "sesi", "tax_status": "unknown"},
            token=self.token_a,
        )
        svc_id = svc["item"]["offering_id"]
        self.assertFalse(svc["item"]["requires_stock_movement"])
        self.assertIsNone(svc["item"]["valuation_method"])
        self.assertNotIn("tax_amount", svc["item"])

        s_pur_svc, e_pur_svc = self._request(
            "POST",
            f"/v1/workspaces/{ws_id}/purchases",
            {"offering_id": svc_id, "qty": "1", "total_cost_idr": 10000},
            token=self.token_a,
        )
        self.assertEqual(s_pur_svc, 422)
        self.assertEqual(e_pur_svc["code"], "service_no_stock")

        s_svc, sale_svc = self._request(
            "POST",
            f"/v1/workspaces/{ws_id}/sales",
            {"lines": [{"offering_id": svc_id, "qty": "1", "total_price_idr": 50000}]},
            headers={"Idempotency-Key": "pg-svc-1"},
            token=self.token_a,
        )
        self.assertEqual(s_svc, 201)
        self.assertEqual(sale_svc["item"]["cogs_status"], "open")
        self.assertIsNone(sale_svc["item"]["total_cogs_idr"])

        _, goods = self._request(
            "POST",
            f"/v1/workspaces/{ws_id}/offerings",
            {"name": "Paket Bahan", "offering_type": "goods", "unit_price_idr": 10000},
            token=self.token_a,
        )
        goods_id = goods["item"]["offering_id"]
        self._request(
            "POST",
            f"/v1/workspaces/{ws_id}/purchases",
            {"offering_id": goods_id, "qty": "2", "total_cost_idr": 8000},
            token=self.token_a,
        )
        s_hyb, hyb_res = self._request(
            "POST",
            f"/v1/workspaces/{ws_id}/sales",
            {
                "lines": [
                    {"offering_id": goods_id, "qty": "1", "total_price_idr": 10000},
                    {"offering_id": svc_id, "qty": "1", "total_price_idr": 50000},
                ]
            },
            token=self.token_a,
        )
        self.assertEqual(s_hyb, 201)
        self.assertEqual(hyb_res["item"]["cogs_status"], "open")
        self.assertIsNone(hyb_res["item"]["total_cogs_idr"])

        _, rep = self._request("GET", f"/v1/workspaces/{ws_id}/reports/daily", token=self.token_a)
        self.assertEqual(rep["report"]["cogs_status"], "open")
        self.assertEqual(rep["report"]["gross_profit_status"], "unavailable")
        self.assertEqual(rep["report"]["ending_inventory"]["total_qty"], "1")
        self.assertEqual(rep["report"]["ending_inventory"]["total_value_idr"], 4000)

    def test_pg_two_tenant_isolation_and_membership_revocation(self) -> None:
        s_unauth, _ = self._request("GET", "/v1/workspaces")
        self.assertEqual(s_unauth, 401)

        _, ws_a = self._request(
            "POST", "/v1/workspaces", {"name": "Tenant A"}, headers={"Idempotency-Key": "pg-ws-k1"}, token=self.token_a
        )
        ws_a_id = ws_a["item"]["workspace_id"]
        _, ws_b = self._request(
            "POST", "/v1/workspaces", {"name": "Tenant B"}, headers={"Idempotency-Key": "pg-ws-k1"}, token=self.token_b
        )
        ws_b_id = ws_b["item"]["workspace_id"]
        self.assertNotEqual(ws_a_id, ws_b_id)

        _, list_a = self._request("GET", "/v1/workspaces", token=self.token_a)
        _, list_b = self._request("GET", "/v1/workspaces", token=self.token_b)
        self.assertEqual([w["workspace_id"] for w in list_a["items"]], [ws_a_id])
        self.assertEqual([w["workspace_id"] for w in list_b["items"]], [ws_b_id])

        _, off_a = self._request(
            "POST",
            f"/v1/workspaces/{ws_a_id}/offerings",
            {"name": "Produk A", "offering_type": "goods", "unit_price_idr": 10000},
            headers={"Idempotency-Key": "pg-off-a1"},
            token=self.token_a,
        )
        off_a_id = off_a["item"]["offering_id"]

        cross_routes = [
            ("GET", f"/v1/workspaces/{ws_a_id}/offerings", None),
            ("GET", f"/v1/workspaces/{ws_a_id}/offerings/{off_a_id}", None),
            ("POST", f"/v1/workspaces/{ws_a_id}/offerings", {"name": "X", "offering_type": "goods", "unit_price_idr": 1}),
            ("POST", f"/v1/workspaces/{ws_a_id}/purchases", {"offering_id": off_a_id, "qty": "1", "total_cost_idr": 100}),
            ("POST", f"/v1/workspaces/{ws_a_id}/sales", {"lines": [{"offering_id": off_a_id, "qty": "1"}]}),
            ("GET", f"/v1/workspaces/{ws_a_id}/reports/daily", None),
            ("POST", f"/v1/workspaces/{ws_a_id}/simulations", {"unit_cost_idr": 1000, "selling_price_idr": 2000}),
            ("GET", f"/v1/workspaces/{ws_a_id}/price-benchmarks/snapshots", None),
            ("POST", f"/v1/workspaces/{ws_a_id}/price-benchmarks/compare", {"source_kind": "invalid"}),
            ("GET", f"/v1/workspaces/{ws_a_id}/ai-review/config", None),
            ("POST", f"/v1/workspaces/{ws_a_id}/reports/daily/ai-review", {}),
        ]
        for method, path, body in cross_routes:
            code, err = self._request(method, path, body, token=self.token_b)
            self.assertEqual(code, 404, f"Expected 404 for actor_b on {method} {path}")
            self.assertEqual(err["code"], "workspace_not_found")

        # Cross-tenant offering reference inside actor_b's own workspace -> 404 offering_not_found
        s_cross_off, e_cross_off = self._request(
            "POST",
            f"/v1/workspaces/{ws_b_id}/purchases",
            {"offering_id": off_a_id, "qty": "1", "total_cost_idr": 100},
            token=self.token_b,
        )
        self.assertEqual(s_cross_off, 404)
        self.assertEqual(e_cross_off["code"], "offering_not_found")

        # Revoke actor_a membership -> workspace replay returns 403 and workspace routes return 404
        BaselineService(database_url=self.pg_url).revoke_membership(ws_a_id, "actor_a")
        s_rep_rev, _ = self._request(
            "POST",
            "/v1/workspaces",
            {"name": "Tenant A"},
            headers={"Idempotency-Key": "pg-ws-k1"},
            token=self.token_a,
        )
        self.assertEqual(s_rep_rev, 403)
        s_off_rev, _ = self._request("GET", f"/v1/workspaces/{ws_a_id}/offerings", token=self.token_a)
        self.assertEqual(s_off_rev, 404)

    def test_pg_fastapi_pool_reuses_connection_and_closes_on_shutdown(self) -> None:
        from fastapi.testclient import TestClient

        from app.v3 import app

        with tempfile.TemporaryDirectory() as directory:
            identities = Path(directory) / "identities.json"
            identities.write_text(json.dumps({"pool-fixture": "isolated-pool-check-1234567890"}))
            identities.chmod(0o600)
            with mock.patch.dict(os.environ, {
                "MARKETSTUDIO_ENV": "test",
                "MARKETSTUDIO_DB_BACKEND": "postgres",
                "DATABASE_URL": self.pg_url,
                "MARKETSTUDIO_V3_IDENTITIES": str(identities),
                "MARKETSTUDIO_DB_POOL_MIN": "1",
                "MARKETSTUDIO_DB_POOL_MAX": "1",
            }):
                with TestClient(app):
                    service = app.state.service
                    with service._tx() as conn:
                        first = conn.execute("SELECT pg_backend_pid() AS pid").fetchone()["pid"]
                    with service._tx() as conn:
                        second = conn.execute("SELECT pg_backend_pid() AS pid").fetchone()["pid"]
                    pool = service._pool
                    self.assertIsNotNone(pool)
                    self.assertEqual(first, second)
                self.assertIsNone(service._pool)
                self.assertTrue(pool._pool.closed)

    def test_pg_fefo_single_batch_and_cross_batch_sales(self) -> None:
        service = self.server.service
        _, workspace = service.create_workspace({"name": "FEFO stock"}, actor="actor_a")
        workspace_id = workspace["workspace_id"]
        _, offering = service.create_offering(workspace_id, "actor_a", {
            "name": "Beras", "offering_type": "goods", "unit_price_idr": 1000, "unit": "kg",
        })
        offering_id = offering["offering_id"]
        timestamp = "2026-11-01T00:00:00+00:00"
        batches = []
        for expiry in ("2027-01-01", "2026-12-01"):
            _, purchase = service.create_purchase(workspace_id, "actor_a", {
                "offering_id": offering_id, "qty": "2.5", "total_cost_idr": 2000, "occurred_at": timestamp,
            })
            batch_id = purchase["batch_id"]
            batches.append(batch_id)
            with db_transaction(database_url=self.pg_url) as conn:
                conn.execute(
                    "INSERT INTO v3_batch_expiry (batch_id, workspace_id, expires_at, updated_at) VALUES (?, ?, ?, ?)",
                    (batch_id, workspace_id, expiry, timestamp),
                )

        for qty, remaining, cost in (("1.5", ("2.5", "1"), 1200), ("2", ("1.5", "0"), 1600)):
            _, sale = service.create_sale(workspace_id, "actor_a", {
                "lines": [{"offering_id": offering_id, "qty": qty}], "occurred_at": timestamp,
            })
            self.assertEqual(sale["total_cogs_idr"], cost)
            with db_transaction(database_url=self.pg_url) as conn:
                for batch_id, expected in zip(batches, remaining, strict=True):
                    row = conn.execute("SELECT qty_remaining FROM inventory_batches WHERE batch_id = ?", (batch_id,)).fetchone()
                    self.assertEqual(Decimal(row["qty_remaining"]), Decimal(expected))

    def test_pg_range_cash_uses_workspace_days_and_exact_totals(self) -> None:
        from fastapi.testclient import TestClient

        from app.v3 import app

        cases = (
            (
                "Asia/Jakarta", "2026-11-01", 1,
                "2026-10-31T16:59:59+00:00", "2026-10-31T17:00:00+00:00",
                "2026-11-01T16:59:59+00:00", "2026-11-01T17:00:00+00:00",
            ),
            (
                "America/Havana", "2026-11-01", 1,
                "2026-11-01T03:59:59+00:00", "2026-11-01T04:00:00+00:00",
                "2026-11-01T05:30:00+00:00", "2026-11-02T05:00:00+00:00",
            ),
            (
                "America/St_Johns", "1988-10-30", 2,
                "1988-10-29T01:29:59+00:00", "1988-10-30T01:30:30+00:00",
                "1988-10-30T02:00:00+00:00", "1988-10-31T03:30:00+00:00",
            ),
        )
        for zone, day, days, before, first, last, after in cases:
            with self.subTest(zone=zone):
                service = self.server.service
                _, workspace = service.create_workspace({"name": "Range Cash", "timezone": zone}, actor="actor_a")
                workspace_id = workspace["workspace_id"]
                with db_transaction(database_url=self.pg_url) as conn:
                    for index, (ts, direction, amount) in enumerate((
                        (before, "in", 1), (first, "in", 10**15),
                        (last, "out", 987), (after, "in", 1),
                    )):
                        conn.execute(
                            """
                            INSERT INTO cash_movements (
                                cash_id, workspace_id, direction, amount_idr, reference_type,
                                reference_id, occurred_at, recorded_at
                            ) VALUES (?, ?, ?, ?, 'test', 'cash-range', ?, ?)
                            """,
                            (f"{zone}-{index}", workspace_id, direction, amount, ts, ts),
                        )
                with (
                    mock.patch.object(app.state, "service", service, create=True),
                    mock.patch.object(app.state, "identities", {"actor_a": ""}, create=True),
                ):
                    response = TestClient(app).get(
                        f"/v1/workspaces/{workspace_id}/reports/range",
                        params={"end_date": day, "days": days},
                        headers={"Authorization": f"Bearer {self.token_a}"},
                    )
                self.assertEqual(response.status_code, 200, response.text)
                series = response.json()["item"]["series"]
                self.assertEqual(series[-1]["date"], day)
                self.assertEqual([point["cash_in_idr"] for point in series], [0] * (days - 1) + [10**15])
                self.assertEqual([point["cash_out_idr"] for point in series], [987] + [0] * (days - 1))
                self.assertEqual(sum(point["net_cash_flow_idr"] for point in series), 10**15 - 987)

    def test_pg_concurrency_idempotency_and_atomic_rollback(self) -> None:
        _, ws_res = self._request("POST", "/v1/workspaces", {"name": "Atomic PG"}, token=self.token_a)
        ws_id = ws_res["item"]["workspace_id"]
        _, off = self._request(
            "POST",
            f"/v1/workspaces/{ws_id}/offerings",
            {"name": "Stok Ketat", "offering_type": "goods", "unit_price_idr": 10000},
            token=self.token_a,
        )
        off_id = off["item"]["offering_id"]
        self._request(
            "POST",
            f"/v1/workspaces/{ws_id}/purchases",
            {"offering_id": off_id, "qty": "2", "total_cost_idr": 8000},
            token=self.token_a,
        )

        # Sequential idempotency replay & conflict
        c1, b1 = self._request(
            "POST",
            f"/v1/workspaces/{ws_id}/sales",
            {"lines": [{"offering_id": off_id, "qty": "0.5", "total_price_idr": 5000}]},
            headers={"Idempotency-Key": "seq-1"},
            token=self.token_a,
        )
        c2, b2 = self._request(
            "POST",
            f"/v1/workspaces/{ws_id}/sales",
            {"lines": [{"offering_id": off_id, "qty": "0.5", "total_price_idr": 5000}]},
            headers={"Idempotency-Key": "seq-1"},
            token=self.token_a,
        )
        self.assertEqual((c1, c2), (201, 201))
        self.assertEqual(b1["item"]["sale_id"], b2["item"]["sale_id"])

        c_conf, e_conf = self._request(
            "POST",
            f"/v1/workspaces/{ws_id}/sales",
            {"lines": [{"offering_id": off_id, "qty": "1", "total_price_idr": 10000}]},
            headers={"Idempotency-Key": "seq-1"},
            token=self.token_a,
        )
        self.assertEqual(c_conf, 409)
        self.assertEqual(e_conf["code"], "idempotency_conflict")

        # Concurrent identical idempotency key -> single sale created, both receive 201 with same sale_id
        same_res: list[tuple[int, str]] = []
        lock = threading.Lock()

        def same_call() -> None:
            c, b = self._request(
                "POST",
                f"/v1/workspaces/{ws_id}/sales",
                {"lines": [{"offering_id": off_id, "qty": "0.5", "total_price_idr": 5000}]},
                headers={"Idempotency-Key": "pg-conc-1"},
                token=self.token_a,
            )
            with lock:
                same_res.append((c, b.get("item", {}).get("sale_id", "")))

        t1, t2 = threading.Thread(target=same_call), threading.Thread(target=same_call)
        t1.start()
        t2.start()
        t1.join()
        t2.join()
        self.assertEqual([r[0] for r in same_res], [201, 201])
        self.assertEqual(same_res[0][1], same_res[1][1])

        # Concurrent last-unit race (1.0 remaining) -> one 201, one 409 insufficient_stock
        race_codes: list[int] = []

        def race_call(idx: int) -> None:
            c, _ = self._request(
                "POST",
                f"/v1/workspaces/{ws_id}/sales",
                {"lines": [{"offering_id": off_id, "qty": "1", "total_price_idr": 10000}]},
                headers={"Idempotency-Key": f"pg-race-{idx}"},
                token=self.token_a,
            )
            with lock:
                race_codes.append(c)

        t3, t4 = threading.Thread(target=race_call, args=(1,)), threading.Thread(target=race_call, args=(2,))
        t3.start()
        t4.start()
        t3.join()
        t4.join()
        self.assertEqual(sorted(race_codes), [201, 409])

        # Atomic transaction rollback via fault injection at both stages
        self._request(
            "POST",
            f"/v1/workspaces/{ws_id}/purchases",
            {"offering_id": off_id, "qty": "2", "total_cost_idr": 8000},
            token=self.token_a,
        )
        before_counts = self._table_counts()
        svc = BaselineService(database_url=self.pg_url)

        def boom(_conn: object) -> None:
            raise RuntimeError("Injected PG crash")

        for stage in ("stock_movements", "pre_commit"):
            with self.assertRaises(RuntimeError):
                svc.create_sale(
                    ws_id,
                    "actor_a",
                    {"lines": [{"offering_id": off_id, "qty": "1", "total_price_idr": 10000}]},
                    idempotency_key=f"pg-fault-{stage}",
                    actor="actor_a",
                    fault_injector=boom,
                    fault_stage=stage,
                )

        self.assertEqual(self._table_counts(), before_counts)
        with db_transaction(database_url=self.pg_url) as conn:
            pool_row = conn.execute(
                "SELECT qty_on_hand, total_value_idr FROM inventory_pools WHERE workspace_id = ? AND offering_id = ?",
                (ws_id, off_id),
            ).fetchone()
            batch_sum = conn.execute(
                "SELECT SUM(qty_remaining) AS rem FROM inventory_batches WHERE workspace_id = ? AND offering_id = ?",
                (ws_id, off_id),
            ).fetchone()["rem"]
            self.assertEqual((pool_row["qty_on_hand"], pool_row["total_value_idr"]), ("2", 8000))
            self.assertEqual(Decimal(batch_sum), Decimal("2"))

    def test_pg_decimal_boundaries_wib_cutoff_audit_and_readonly(self) -> None:
        _, ws_res = self._request(
            "POST", "/v1/workspaces", {"name": "Boundary & Cutoff PG", "timezone": "Asia/Jakarta"}, token=self.token_a
        )
        ws_id = ws_res["item"]["workspace_id"]

        # Valid 10^15 BIGINT price boundary & overflow guard
        s_off_max, d_off_max = self._request(
            "POST",
            f"/v1/workspaces/{ws_id}/offerings",
            {"name": "Jasa Skala Besar", "offering_type": "service", "unit_price_idr": 10**15, "unit": "paket"},
            token=self.token_a,
        )
        self.assertEqual(s_off_max, 201)
        s_ov, d_ov = self._request(
            "POST",
            f"/v1/workspaces/{ws_id}/sales",
            {"lines": [{"offering_id": d_off_max["item"]["offering_id"], "qty": "10000"}]},
            token=self.token_a,
        )
        self.assertEqual(s_ov, 422)
        self.assertEqual(d_ov["code"], "value_overflow")

        # Micro qty 1e-16 preserved in PostgreSQL NUMERIC + simulation overflow 422
        _, off_micro = self._request(
            "POST",
            f"/v1/workspaces/{ws_id}/offerings",
            {"name": "Barang Mikro", "offering_type": "goods", "unit_price_idr": 1000},
            token=self.token_a,
        )
        micro_id = off_micro["item"]["offering_id"]
        s_pm, _ = self._request(
            "POST",
            f"/v1/workspaces/{ws_id}/purchases",
            {"offering_id": micro_id, "qty": "0.0000000000000001", "total_cost_idr": 10**15},
            token=self.token_a,
        )
        self.assertEqual(s_pm, 201)
        s_sim_ov, d_sim_ov = self._request(
            "POST",
            f"/v1/workspaces/{ws_id}/simulations",
            {"offering_id": micro_id},
            token=self.token_a,
        )
        self.assertEqual(s_sim_ov, 422)
        self.assertEqual(d_sim_ov["code"], "value_overflow")

        # WIB (Asia/Jakarta) midnight cutoff: 23:59:59+07:00 vs 00:00:00+07:00
        _, off_wib = self._request(
            "POST",
            f"/v1/workspaces/{ws_id}/offerings",
            {"name": "Beras Cutoff", "offering_type": "goods", "unit_price_idr": 15000, "unit": "kg"},
            token=self.token_a,
        )
        wib_id = off_wib["item"]["offering_id"]
        self._request(
            "POST",
            f"/v1/workspaces/{ws_id}/purchases",
            {"offering_id": wib_id, "qty": "10", "total_cost_idr": 100000, "occurred_at": "2026-11-26T23:59:58+07:00"},
            token=self.token_a,
        )
        self._request(
            "POST",
            f"/v1/workspaces/{ws_id}/sales",
            {"lines": [{"offering_id": wib_id, "qty": "2", "total_price_idr": 30000}], "occurred_at": "2026-11-26T23:59:59+07:00"},
            token=self.token_a,
        )
        self._request(
            "POST",
            f"/v1/workspaces/{ws_id}/sales",
            {"lines": [{"offering_id": wib_id, "qty": "3", "total_price_idr": 45000}], "occurred_at": "2026-11-27T00:00:00+07:00"},
            token=self.token_a,
        )
        # Out-of-order purchase timestamp rejected
        s_ooo, e_ooo = self._request(
            "POST",
            f"/v1/workspaces/{ws_id}/purchases",
            {"offering_id": wib_id, "qty": "1", "total_cost_idr": 10000, "occurred_at": "2026-11-26T23:00:00+07:00"},
            token=self.token_a,
        )
        self.assertEqual(s_ooo, 422)
        self.assertEqual(e_ooo["code"], "out_of_order_timestamp")

        _, rep_d1 = self._request("GET", f"/v1/workspaces/{ws_id}/reports/daily?date=2026-11-26", token=self.token_a)
        _, rep_d2 = self._request("GET", f"/v1/workspaces/{ws_id}/reports/daily?date=2026-11-27", token=self.token_a)
        self.assertEqual(rep_d1["report"]["revenue_idr"], 30000)
        self.assertEqual(rep_d1["report"]["cogs_idr"], 20000)
        self.assertEqual(rep_d1["report"]["cash_in_idr"], 30000)
        self.assertEqual(rep_d1["report"]["cash_out_idr"], 100000)
        d1_wib_inv = next(i for i in rep_d1["report"]["ending_inventory"]["items"] if i["offering_id"] == wib_id)
        self.assertEqual((d1_wib_inv["qty_remaining"], d1_wib_inv["value_idr"]), ("8", 80000))

        self.assertEqual(rep_d2["report"]["revenue_idr"], 45000)
        self.assertEqual(rep_d2["report"]["cogs_idr"], 30000)
        d2_wib_inv = next(i for i in rep_d2["report"]["ending_inventory"]["items"] if i["offering_id"] == wib_id)
        self.assertEqual((d2_wib_inv["qty_remaining"], d2_wib_inv["value_idr"]), ("5", 50000))

        # Audit trail parity
        with db_transaction(database_url=self.pg_url) as conn:
            actions = [
                r["action"]
                for r in conn.execute(
                    "SELECT action FROM audit_events WHERE workspace_id = ? ORDER BY created_at ASC",
                    (ws_id,),
                ).fetchall()
            ]
        for expected in ("workspace.created", "offering.created", "purchase.created", "sale.created"):
            self.assertIn(expected, actions)

        # Read-only endpoints never mutate ledger tables
        counts_before = self._table_counts()
        s_sim, d_sim = self._request(
            "POST",
            f"/v1/workspaces/{ws_id}/simulations",
            {"offering_id": wib_id, "discount_percent": "10"},
            token=self.token_a,
        )
        self.assertEqual(s_sim, 200)
        self.assertEqual(d_sim["item"]["net_price_idr"], 13500)
        s_bench, d_bench = self._request(
            "POST",
            f"/v1/workspaces/{ws_id}/price-benchmarks/compare",
            {"offering_id": wib_id, "source_kind": "transcribed_official", "snapshot_id": "bapanas_beras_medium_maret_2026"},
            token=self.token_a,
        )
        self.assertEqual(s_bench, 200)
        self.assertEqual(d_bench["item"]["normalized_benchmark_price_idr"], 13378)
        s_ai, d_ai = self._request(
            "POST",
            f"/v1/workspaces/{ws_id}/reports/daily/ai-review",
            {"date": "2026-11-27", "stub_mode": "stub_valid"},
            token=self.token_a,
        )
        self.assertEqual(s_ai, 200)
        self.assertTrue(d_ai["item"]["ledger_unchanged"])
        self.assertEqual(self._table_counts(), counts_before)

    def test_pg_demo_workspace_bootstrap_replay_and_enriched_drilldown(self) -> None:
        s1, d1 = self._request("POST", "/v1/workspaces/demo", {}, token=self.token_a)
        self.assertEqual(s1, 201)
        item1 = d1["item"]
        self.assertTrue(item1["created"])
        self.assertFalse(item1["idempotent_replay"])
        self.assertEqual(item1["scenario_slug"], "warung_bakso_sembako_v1")
        ws_a_demo = item1["workspace"]
        ws_id = ws_a_demo["workspace_id"]
        self.assertTrue(ws_a_demo["is_demo"])
        self.assertEqual(ws_a_demo["demo_slug"], "warung_bakso_sembako_v1")

        # Idempotent replay for actor_a returns 200 and same workspace
        s2, d2 = self._request("POST", "/v1/workspaces/demo", {}, token=self.token_a)
        self.assertEqual(s2, 200)
        self.assertFalse(d2["item"]["created"])
        self.assertTrue(d2["item"]["idempotent_replay"])
        self.assertEqual(d2["item"]["workspace"]["workspace_id"], ws_id)

        # Actor B receives an isolated demo workspace and gets 404 accessing Actor A's demo workspace
        sb_demo, db_demo = self._request("POST", "/v1/workspaces/demo", {}, token=self.token_b)
        self.assertEqual(sb_demo, 201)
        self.assertNotEqual(db_demo["item"]["workspace"]["workspace_id"], ws_id)
        s_cross, e_cross = self._request("GET", f"/v1/workspaces/{ws_id}/offerings", token=self.token_b)
        self.assertEqual(s_cross, 404)
        self.assertEqual(e_cross["code"], "workspace_not_found")

        # Offerings include joined inventory_pools metrics on PostgreSQL
        s_offs, d_offs = self._request("GET", f"/v1/workspaces/{ws_id}/offerings", token=self.token_a)
        self.assertEqual(s_offs, 200)
        by_name = {o["name"]: o for o in d_offs["items"]}
        self.assertEqual(by_name["Bakso Urat"]["qty_on_hand"], "6")
        self.assertEqual(by_name["Bakso Urat"]["inventory_value_idr"], 54000)
        self.assertEqual(by_name["Bakso Urat"]["wa_unit_cost_idr"], 9000)
        self.assertEqual(by_name["Beras Medium"]["qty_on_hand"], "10")
        self.assertEqual(by_name["Beras Medium"]["inventory_value_idr"], 120000)
        self.assertEqual(by_name["Beras Medium"]["wa_unit_cost_idr"], 12000)
        self.assertIsNone(by_name["Jasa Katering Acara"]["qty_on_hand"])
        self.assertIsNone(by_name["Jasa Katering Acara"]["inventory_value_idr"])
        self.assertIsNone(by_name["Jasa Katering Acara"]["wa_unit_cost_idr"])

        # Daily report oracle figures & enriched drill-down (offering_name, unit, sale lines)
        demo_date = item1["demo_date"]
        s_rep, d_rep = self._request(
            "GET", f"/v1/workspaces/{ws_id}/reports/daily?date={demo_date}", token=self.token_a
        )
        self.assertEqual(s_rep, 200)
        rep = d_rep["report"]
        self.assertEqual(rep["revenue_idr"], 60000)
        self.assertEqual(rep["cogs_idr"], 36000)
        self.assertEqual(rep["gross_profit_idr"], 24000)
        self.assertEqual(rep["net_cash_flow_idr"], -150000)
        self.assertEqual(rep["ending_inventory"]["total_value_idr"], 174000)
        self.assertEqual(rep["drill_down"]["purchases"][0]["offering_name"], "Bakso Urat")
        self.assertEqual(rep["drill_down"]["sales"][0]["lines"][0]["offering_name"], "Bakso Urat")
        self.assertEqual(rep["drill_down"]["stock_movements"][0]["offering_name"], "Bakso Urat")

        # Cross-midnight determinism on PostgreSQL TIMESTAMPTZ
        past_utc = "2026-11-25T03:00:00+00:00"
        with db_transaction(database_url=self.pg_url) as conn:
            conn.execute("UPDATE workspaces SET created_at = ? WHERE workspace_id = ?", (past_utc, ws_id))
            conn.execute("UPDATE purchases SET occurred_at = ? WHERE workspace_id = ?", (past_utc, ws_id))
            conn.execute("UPDATE sales SET occurred_at = ? WHERE workspace_id = ?", (past_utc, ws_id))
            conn.execute("UPDATE stock_movements SET occurred_at = ? WHERE workspace_id = ?", (past_utc, ws_id))
            conn.execute("UPDATE cash_movements SET occurred_at = ? WHERE workspace_id = ?", (past_utc, ws_id))

        s3, d3 = self._request("POST", "/v1/workspaces/demo", {}, token=self.token_a)
        self.assertEqual(s3, 200)
        self.assertTrue(d3["item"]["idempotent_replay"])
        self.assertEqual(d3["item"]["demo_date"], "2026-11-25")
        s_past_rep, d_past_rep = self._request(
            "GET", f"/v1/workspaces/{ws_id}/reports/daily?date=2026-11-25", token=self.token_a
        )
        self.assertEqual(s_past_rep, 200)
        self.assertEqual(d_past_rep["report"]["net_cash_flow_idr"], -150000)
        self.assertEqual(d_past_rep["report"]["ending_inventory"]["total_value_idr"], 174000)

    def test_auth_tokens_consumed_once_and_reset_revokes_sessions(self) -> None:
        from concurrent.futures import ThreadPoolExecutor

        service = BaselineService(database_url=self.pg_url, registration_mode="open")
        self.addCleanup(service.close)
        email = "concurrent-auth@example.test"
        account = service.provision_admin_user(full_name="Test User", email=email, password="Original123")
        with service._tx() as conn:
            conn.execute("UPDATE users SET is_email_verified = 0 WHERE user_id = ?", (account["user_id"],))
            expires = (datetime.now(timezone.utc) + timedelta(minutes=5)).isoformat()
            conn.execute(
                "INSERT INTO email_verification_tokens (token, user_id, email, expires_at, created_at) VALUES (?, ?, ?, ?, ?)",
                ("verification", account["user_id"], email, expires, expires),
            )
            conn.execute(
                "INSERT INTO password_reset_tokens (token, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
                ("reset", account["user_id"], expires, expires),
            )

        def submit_concurrently(operation):
            start = threading.Barrier(8)

            def run(_):
                start.wait()
                try:
                    return operation()
                except DomainError as exc:
                    return exc.code

            with ThreadPoolExecutor(max_workers=8) as pool:
                results = list(pool.map(run, range(8)))
            self.assertEqual(results.count("token_consumed"), 7)
            return next(result for result in results if result != "token_consumed")

        verified = submit_concurrently(lambda: service.verify_email("verification"))
        extra = service.login_user({"email": email, "password": "Original123"})
        submit_concurrently(lambda: service.reset_password({"token": "reset", "password": "Replacement123"}))
        for token in (verified["session_token"], extra["token"]):
            with self.assertRaises(DomainError):
                service.resolve_session(token)
        with service._tx() as conn:
            self.assertEqual(conn.execute("SELECT COUNT(*) AS n FROM sessions WHERE actor_id = ?", (account["user_id"],)).fetchone()["n"], 2)

    def test_shared_rate_limits_persist_under_concurrency(self) -> None:
        from concurrent.futures import ThreadPoolExecutor

        start = threading.Barrier(8)

        def run(index):
            service = BaselineService(database_url=self.pg_url)
            start.wait()
            try:
                service._enforce_rate_limits((f"test:account:{index}", 3, 60, 60), ("test:global", 5, 60, 90))
                return "accepted"
            except DomainError as error:
                return error.code
            finally:
                service.close()

        with ThreadPoolExecutor(max_workers=8) as pool:
            outcomes = list(pool.map(run, range(8)))
        self.assertEqual(outcomes.count("accepted"), 4)
        self.assertEqual(outcomes.count("rate_limited"), 4)
        with db_transaction(database_url=self.pg_url) as conn:
            row = conn.execute("SELECT * FROM auth_rate_limits WHERE key = ?", ("test:global",)).fetchone()
            self.assertEqual(row["attempt_count"], 5)
            self.assertEqual(datetime.fromisoformat(row["blocked_until"]) - datetime.fromisoformat(row["last_attempt_at"]), timedelta(seconds=90))

    def test_trial_rate_limit_is_atomic_under_concurrency(self) -> None:
        from concurrent.futures import ThreadPoolExecutor

        def register(i: int) -> str:
            svc = BaselineService(database_url=self.pg_url, backend="postgres", registration_mode="trial")
            try:
                svc.register_user({"full_name": "Concurrent Trial", "email": f"parallel-{i}@example.id", "password": "TrialPass123"}, trial_client="192.0.2.10")
                return "ok"
            except DomainError as exc:
                return exc.code
            finally:
                svc.close()

        with ThreadPoolExecutor(max_workers=8) as pool:
            results = list(pool.map(register, range(8)))
        self.assertEqual(results.count("ok"), 5, results)
        self.assertEqual(results.count("rate_limited"), 3, results)

    @staticmethod
    def _annual_demo_counts(conn):
        return {
            table: conn.execute(f"SELECT COUNT(*) AS count FROM {table}").fetchone()["count"]
            for table in ("sales", "purchases", "stock_movements", "cash_movements",
                          "creative_assets", "poster_drafts", "v3_workbooks", "audit_events")
        }

    def _assert_annual_demo(self, workbook, workspace, model):
        sheets = workbook["workbook"]["sheets"]
        rekap = sheets["annual-snapshot"]["cellData"]
        bep = sheets["break-even-scenario"]["cellData"]

        def by_month(conn, table, values):
            return conn.execute(f"""
                SELECT to_char(occurred_at::timestamptz AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM') AS month,
                       {values}
                FROM {table} WHERE workspace_id = ? GROUP BY 1 ORDER BY 1
            """, (workspace,)).fetchall()

        with db_transaction(database_url=self.pg_url) as conn:
            sales = by_month(conn, "sales", "SUM(total_revenue_idr)::bigint AS revenue, SUM(total_cogs_idr)::bigint AS cogs")
            cash = by_month(conn, "cash_movements", """
                SUM(CASE WHEN direction = 'in' THEN amount_idr ELSE 0 END)::bigint AS incoming,
                SUM(CASE WHEN direction = 'out' THEN amount_idr ELSE 0 END)::bigint AS outgoing
            """)
            self.assertEqual(len(sales), 12)
            self.assertEqual(len(cash), 12)
            per_type = conn.execute("""
                SELECT o.offering_type, COUNT(*) AS n, COUNT(DISTINCT l.revenue_idr) AS prices,
                       COUNT(DISTINCT l.cogs_idr) AS costs
                FROM sale_lines l JOIN offerings o ON o.offering_id = l.offering_id
                WHERE l.workspace_id = ? GROUP BY o.offering_type
            """, (workspace,)).fetchall()
            purchase_months = by_month(conn, "purchases", "COUNT(*) AS count")
            self.assertEqual(len(purchase_months), 0 if model == "service" else 12)
            pools = conn.execute("SELECT count(*) AS n FROM inventory_pools WHERE workspace_id = ?", (workspace,)).fetchone()["n"]
            if model == "service":
                self.assertEqual(pools, 0)
            else:
                mismatches = conn.execute("""
                    SELECT p.offering_id
                    FROM inventory_pools p JOIN stock_movements m ON m.offering_id = p.offering_id
                    WHERE p.workspace_id = ?
                    GROUP BY p.offering_id, p.qty_on_hand
                    HAVING SUM(m.qty_delta::numeric) <> p.qty_on_hand::numeric OR p.qty_on_hand::numeric <= 0
                """, (workspace,)).fetchall()
                self.assertGreater(pools, 0)
                self.assertFalse(mismatches)
        self.assertEqual(len(per_type), 2 if model == "hybrid" else 1)
        for kind in per_type:
            self.assertGreater(kind["prices"], 2)
            self.assertGreater(kind["costs"], 2)
        for index, (sale, flow) in enumerate(zip(sales, cash), 1):
            row = rekap[str(index)]
            self.assertEqual(row["0"]["v"], sale["month"])
            self.assertEqual(sale["month"], flow["month"])
            self.assertEqual(sale["revenue"], flow["incoming"])
            self.assertEqual([row[str(col)]["v"] for col in range(1, 7)], [
                sale["revenue"], sale["cogs"], sale["revenue"] - sale["cogs"],
                flow["incoming"], flow["outgoing"], flow["incoming"] - flow["outgoing"],
            ])
            self.assertEqual(row["3"]["f"], f"=B{index + 1}-C{index + 1}")
        self.assertEqual(rekap["13"]["1"]["f"], "=SUM(B2:B13)")
        self.assertEqual(rekap["13"]["1"]["v"], sum(sale["revenue"] for sale in sales))
        first_bep = bep["1"]
        contribution = first_bep["1"]["v"] - first_bep["2"]["v"]
        units = first_bep["5"]["v"]
        fixed = first_bep["3"]["v"]
        self.assertLess((units - 1) * contribution, fixed)
        self.assertGreaterEqual(units * contribution, fixed)
        self.assertEqual(first_bep["5"]["f"], "=ROUNDUP(D2/E2,0)")

    def test_private_demo_production_lifecycle_and_retention(self):
        from base64 import b32encode
        import secrets
        import time

        import psycopg
        from fastapi.testclient import TestClient
        from app.admin_auth import _totp
        from app.private_demo import reset_token_key, session_digest
        from app.v3 import app
        from scripts.provision_private_demos import SCENARIOS, _seed_account

        operator = self.server.service
        password = "FixtureReviewer123!"
        admin = operator.provision_admin_user(full_name="Admin fixture", email="admin@fixture.example", password=password)
        operator.provision_super_admin(admin["user_id"])
        with mock.patch("scripts.private_demo_dataset.save_custom_workbook", side_effect=RuntimeError("fixture interruption")):
            with self.assertRaisesRegex(RuntimeError, "fixture interruption"):
                _seed_account(operator, 1, SCENARIOS[0])
        with db_transaction(database_url=self.pg_url) as conn:
            self.assertIsNone(conn.execute("SELECT seeded_at FROM private_demo_accounts WHERE slot = 1").fetchone()["seeded_at"])
            interrupted = self._annual_demo_counts(conn)
        _seed_account(operator, 1, SCENARIOS[0])
        with db_transaction(database_url=self.pg_url) as conn:
            resumed = self._annual_demo_counts(conn)
            for key in ("sales", "purchases", "cash_movements", "stock_movements", "creative_assets", "poster_drafts"):
                self.assertEqual(interrupted[key], resumed[key], key)
        for slot, scenario in enumerate(SCENARIOS[1:], 2):
            _seed_account(operator, slot, scenario)
        with db_transaction(database_url=self.pg_url) as conn:
            before = self._annual_demo_counts(conn)
        for slot, scenario in enumerate(SCENARIOS, 1):
            _seed_account(operator, slot, scenario)

        role = f"demo_runtime_{secrets.token_hex(4)}"
        role_password = secrets.token_hex(20)
        runtime_dsn = _replace_dsn_credentials(self.pg_url, role, role_password)
        with db_transaction(database_url=self.pg_url) as conn:
            conn.execute(f"CREATE ROLE {role} LOGIN PASSWORD '{role_password}' NOSUPERUSER NOBYPASSRLS")
            self.assertEqual(self._annual_demo_counts(conn), before)
            self.assertGreater(before["sales"], 300)
            self.assertEqual(before["creative_assets"], 6)
            self.assertEqual(before["poster_drafts"], 12)
            self.assertEqual(before["v3_workbooks"], 6)

        def drop_role():
            with db_transaction(database_url=self.pg_url) as conn:
                conn.execute(f"DROP OWNED BY {role}")
                conn.execute(f"DROP ROLE {role}")

        self.addCleanup(drop_role)
        self.assertIn("private_demo_accounts", grant_runtime_privileges(self.pg_url, role_name=role))
        with self.assertRaises(psycopg.errors.InsufficientPrivilege):
            with db_transaction(database_url=runtime_dsn) as conn:
                conn.execute("UPDATE private_demo_accounts SET workspace_id = NULL")

        # Backdate a demo metadata row to exercise the startup purge. The clock
        # is also advanced below by moving a fresh row across the cutoff.
        with db_transaction(database_url=self.pg_url) as conn:
            uid = conn.execute("SELECT user_id FROM private_demo_accounts WHERE slot = 1").fetchone()["user_id"]
            stale = (datetime.now(timezone.utc) - timedelta(days=31)).isoformat()
            conn.execute("""
                INSERT INTO sessions (token, actor_id, created_at, demo_session_id, demo_ip,
                                      demo_user_agent, demo_last_activity)
                VALUES ('fixture_stale', ?, ?, 'fixture_stale_id', '203.0.113.8', 'Fixture', ?)
            """, (uid, stale, stale))
            conn.execute("INSERT INTO sessions (token, actor_id, created_at) VALUES ('fixture_regular_stale', ?, ?)",
                         (admin["user_id"], stale))

        secret = secrets.token_bytes(20)
        proxy_secret = secrets.token_hex(32)
        via_proxy = {"x-marketstudio-proxy-secret": proxy_secret, "x-forwarded-proto": "https"}
        production = {
            "DATABASE_URL": runtime_dsn, "MARKETSTUDIO_DB_BACKEND": "postgres",
            "MARKETSTUDIO_TAX_IDENTITY_KEY": "MDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDA=",
            "MARKETSTUDIO_ENV": "production", "MARKETSTUDIO_PUBLIC_MODE": "1",
            "MARKETSTUDIO_AUTO_MIGRATE": "0", "MARKETSTUDIO_REGISTRATION_MODE": "open",
            "MARKETSTUDIO_ALLOWED_ORIGINS": "https://marketstudio.example",
            "MARKETSTUDIO_APP_BASE_URL": "https://marketstudio.example",
            "MARKETSTUDIO_SMTP_HOST": "127.0.0.1", "MARKETSTUDIO_SMTP_FROM": "auth@fixture.example",
            "MARKETSTUDIO_PROXY_SECRET": proxy_secret,
            "MARKETSTUDIO_ADMIN_TOTP_SECRET": b32encode(secret).decode(),
        }
        with mock.patch.dict(os.environ, production, clear=True),                 mock.patch("app.service.send_auth_email") as mail,                 mock.patch("app.private_demo.PURGE_INTERVAL_SECONDS", 0.05):
            def session_exists(stored_token):
                with db_transaction(database_url=self.pg_url) as conn:
                    return conn.execute("SELECT 1 FROM sessions WHERE token = ?", (stored_token,)).fetchone() is not None

            with TestClient(app, base_url="https://marketstudio.example") as client:
                def post(path, body, headers=via_proxy, status=200):
                    result = client.post(path, json=body, headers=headers)
                    self.assertEqual(result.status_code, status, result.json().get("code"))
                    return result.json()

                def headers(token):
                    return {**via_proxy, "Authorization": f"Bearer {token}"}

                def get(path, auth, status=200):
                    response = client.get(path, headers=auth)
                    self.assertEqual(response.status_code, status, response.json().get("code"))
                    return response.json()

                self.assertFalse(session_exists("fixture_stale"))
                self.assertTrue(session_exists("fixture_regular_stale"))
                logins = "/v1/auth/login"
                admin_credentials = {"email": admin["email"], "password": password}
                post(logins, admin_credentials, status=403)
                credentials = {**admin_credentials, "totp_code": _totp(secret, int(time.time()) // 30)}
                admin_auth = headers(post(logins, credentials)["item"]["token"])
                post(logins, credentials, status=403)

                # Public reviewer goes through email verification and normal onboarding.
                registered = post("/v1/auth/register", {
                    "full_name": "Reviewer Real", "email": "reviewer@fixture.example",
                    "password": password, "npwp": "01.234.567.4-901.000",
                }, status=201)["item"]
                self.assertNotIn("verification_token", registered)
                code = mail.call_args.kwargs["text_body"].split("\n\n")[2].strip()
                verified = post("/v1/auth/verify-email", {"token": code})["item"]
                reviewer = headers(verified["session_token"])
                real = post("/v1/auth/onboarding", {"business_name": "Usaha Baru", "business_type": "goods"},
                            reviewer, 201)["item"]["workspace_id"]
                self.assertEqual(get(f"/v1/workspaces/{real}/offerings", reviewer)["items"], [])
                self.assertEqual(get(f"/v1/workspaces/{real}/reports/daily", reviewer)["report"]["revenue_idr"], 0)
                accounts_path = "/v1/admin/demo-accounts"
                get(accounts_path, reviewer, 403)
                accounts = get(accounts_path, admin_auth)["item"]["accounts"]
                self.assertEqual([a["assignment_status"] for a in accounts], ["unassigned"] * 6)
                self.assertEqual(len({a["workspace_id"] for a in accounts}), 6)
                expires = (datetime.now(timezone.utc) + timedelta(days=1)).isoformat()

                for account, scenario in zip(accounts, SCENARIOS):
                    with self.subTest(slot=account["slot"]):
                        uid, wid = account["user_id"], account["workspace_id"]
                        path = f"{accounts_path}/{uid}"
                        login_headers = {**via_proxy, "x-marketstudio-demo-ip": "2001:db8:abcd:1234::1",
                                         "x-marketstudio-demo-user-agent": "Firefox/126.0 Linux",
                                         "x-forwarded-for": "192.0.2.66"}
                        post(path, {"action": "reset"}, admin_auth, 403)
                        post(path, {"action": "assign", "reviewer": "Reviewer Real", "expires_at": expires}, admin_auth)
                        invitation = post(path, {"action": "reset"}, admin_auth)["item"]
                        token = invitation["invitation"]
                        accept = "/v1/auth/accept-demo"
                        post(accept, {"token": reset_token_key(token), "new_password": password}, status=404)
                        post(accept, {"token": token, "new_password": password})
                        post(accept, {"token": token, "new_password": password}, status=409)
                        demo_credentials = {"email": invitation["email"], "password": password}
                        post(logins, demo_credentials, {"x-marketstudio-demo-ip": "192.0.2.67"}, 403)
                        first = post(logins, demo_credentials, login_headers)["item"]
                        second = post(logins, demo_credentials)["item"]
                        self.assertEqual(first["workspace"]["workspace_id"], wid)
                        demo_auth = headers(first["token"])
                        get(accounts_path, demo_auth, 403)
                        get(f"/v1/workspaces/{real}/offerings", demo_auth, 404)
                        get(f"/v1/workspaces/{wid}/offerings", reviewer, 404)
                        base = f"/v1/workspaces/{wid}"
                        workbook = get(f"{base}/workbook", demo_auth)["item"]
                        self.assertEqual(workbook["linked_projections_status"], "complete")
                        self._assert_annual_demo(workbook, wid, scenario[2])

                        posters = get(f"{base}/creative-drafts", demo_auth)["items"]
                        self.assertEqual(len(posters), 2)
                        self.assertTrue(all(draft["copy_source"] == "manual" and not draft["published"] for draft in posters))
                        promo = next(draft for draft in posters if draft["offering_id"])
                        self.assertEqual(promo["asset_source"], "marketstudio_private_demo_synthetic")
                        get(f"/v1/workspaces/{real}/creative-assets", demo_auth, 404)
                        if account["slot"] == 1:
                            preview = client.post(f"{base}/creative-drafts/{promo['draft_id']}/preview",
                                                  headers=demo_auth, json={"format": "svg"})
                            self.assertEqual(preview.status_code, 200)
                            artifact = preview.json()["item"]
                            self.assertTrue(artifact["preview_data_url"].startswith("data:image/svg+xml; charset=utf-8;base64,"))
                            self.assertEqual(artifact["asset"]["asset_source"], "marketstudio_private_demo_synthetic")
                            self.assertFalse(artifact["publish_mutated"])
                            self.assertTrue(artifact["ledger_unchanged"])

                        activity = get(path, admin_auth)
                        self.assertNotIn(first["token"], json.dumps(activity))
                        sessions = activity["item"]["sessions"]
                        collected = next(s for s in sessions if s["masked_ip"])
                        self.assertEqual(collected["masked_ip"], "2001:db8:abcd::/48")
                        self.assertEqual(collected["user_agent"], "Firefox · Linux")
                        self.assertEqual(len(sessions), 2)
                        with db_transaction(database_url=self.pg_url) as conn:
                            row = conn.execute("SELECT token FROM sessions WHERE demo_session_id = ?", (collected["id"],)).fetchone()
                            self.assertEqual(row["token"], session_digest(first["token"]))
                        get("/v1/auth/me", headers(session_digest(first["token"])), 401)
                        revealed = post(f"{path}/ip", {"session_id": collected["id"]}, admin_auth)
                        self.assertEqual(revealed["item"]["ip"], "2001:db8:abcd:1234::1")
                        with db_transaction(database_url=self.pg_url) as conn:
                            event = conn.execute("""
                                SELECT payload_json FROM audit_events
                                WHERE action = 'security.demo_ip_revealed' AND entity_id = ?
                            """, (uid,)).fetchone()
                            self.assertIn(revealed["request_id"], str(event["payload_json"]))
                            self.assertNotIn(revealed["item"]["ip"], str(event["payload_json"]))

                        post(path, {"action": "revoke_session", "session_id": collected["id"]}, admin_auth)
                        get("/v1/auth/me", demo_auth, 401)
                        second_auth = headers(second["token"])
                        get("/v1/auth/me", second_auth)
                        post(path, {"action": "revoke_all"}, admin_auth)
                        get("/v1/auth/me", second_auth, 401)
                        fresh = post(logins, demo_credentials, login_headers)["item"]["token"]
                        with db_transaction(database_url=self.pg_url) as conn:
                            conn.execute("UPDATE sessions SET demo_last_activity = ? WHERE token = ?",
                                         ((datetime.now(timezone.utc) - timedelta(minutes=3)).isoformat(), session_digest(fresh)))
                        get("/v1/auth/me", headers(fresh))
                        active_session = get(path, admin_auth)["item"]["sessions"][0]
                        self.assertGreater(datetime.fromisoformat(active_session["last_activity"]),
                                           datetime.now(timezone.utc) - timedelta(minutes=1))
                        if account["slot"] == 1:
                            with db_transaction(database_url=self.pg_url) as conn:
                                conn.execute("UPDATE sessions SET created_at = ? WHERE token = ?", (stale, session_digest(fresh)))
                            deadline = time.monotonic() + 3
                            while session_exists(session_digest(fresh)) and time.monotonic() < deadline:
                                time.sleep(0.05)
                            self.assertFalse(session_exists(session_digest(fresh)))
                            fresh = post(logins, demo_credentials, login_headers)["item"]["token"]
                        with db_transaction(database_url=self.pg_url) as conn:
                            conn.execute("UPDATE private_demo_accounts SET expires_at = ? WHERE slot = ?", (stale, account["slot"]))
                        get("/v1/auth/me", headers(fresh), 401)
                        post(path, {"action": "disable"}, admin_auth)
                        post(logins, demo_credentials, status=401)
                        post(path, {"action": "enable"}, admin_auth)
                        post(path, {"action": "end"}, admin_auth)
                        self.assertFalse(get(path, admin_auth)["item"]["sessions"])

                self.assertEqual(mail.call_count, 1)
                get(f"/v1/workspaces/{real}/offerings", admin_auth, 404)
                self.assertEqual(get(f"/v1/workspaces/{real}/offerings", reviewer)["items"], [])

    def test_pg_tax_identity_legacy_migration(self) -> None:
        import base64
        import hashlib
        import secrets
        from concurrent.futures import ThreadPoolExecutor
        from app.tax_identity import migrate

        digits = b"012345674901000"
        user = self.server.service.provision_admin_user(full_name="Tax fixture", email="tax@example.test",
                                                        password="SandiAman123!", npwp=digits.decode())
        with db_transaction(database_url=self.pg_url) as conn:
            conn.execute("UPDATE tax_identities SET npwp_encrypted = ?, npwp_digest = ? WHERE user_id = ?",
                         (base64.b64encode(digits).decode(), hashlib.sha256(digits).hexdigest(), user["user_id"]))
        with db_transaction(database_url=self.pg_url) as conn:
            self.assertEqual(migrate(conn), 1)
        with db_transaction(database_url=self.pg_url) as conn:
            self.assertEqual(migrate(conn), 0)
            row = conn.execute("SELECT npwp_encrypted, npwp_digest FROM tax_identities WHERE user_id = ?", (user["user_id"],)).fetchone()
            self.assertTrue(row["npwp_encrypted"].startswith("fernet:v1:"))
            self.assertNotEqual(row["npwp_digest"], hashlib.sha256(digits).hexdigest())
        def create(index):
            try:
                self.server.service.provision_admin_user(full_name="Tax race", email=f"tax-{index}@example.test",
                                                         password="SandiAman123!", npwp="012345674901001")
                return "created"
            except DomainError as exc:
                return exc.code
        with ThreadPoolExecutor(max_workers=2) as pool:
            self.assertCountEqual(pool.map(create, (1, 2)), ("created", "npwp_already_registered"))
        role = "tax_migrate_test_" + secrets.token_hex(6)
        try:
            with db_transaction(database_url=self.pg_url) as conn:
                conn.execute(f"CREATE ROLE {role} NOLOGIN")
            with self.assertRaises(DomainError) as denied:
                with db_transaction(database_url=self.pg_url) as conn:
                    conn.execute(f"SET LOCAL ROLE {role}")
                    migrate(conn)
            self.assertEqual(denied.exception.code, "tax_identity_migrator_required")
        finally:
            with db_transaction(database_url=self.pg_url) as conn:
                conn.execute(f"DROP ROLE IF EXISTS {role}")

    def test_pg_native_separated_runtime_role_nobypassrls_auth_and_backup_restore(self) -> None:
        import psycopg
        from scripts.backup_restore import backup_postgres, restore_postgres

        runtime_role = "marketstudio_runtime_test"
        test_pw = "native_runtime_pw_only"
        with db_transaction(database_url=self.pg_url) as conn:
            exists = conn.execute("SELECT 1 FROM pg_roles WHERE rolname = ?", (runtime_role,)).fetchone()
            if exists:
                conn.execute(f"DROP OWNED BY {runtime_role}")
                conn.execute(f"DROP ROLE {runtime_role}")
            conn.execute(
                f"CREATE ROLE {runtime_role} LOGIN PASSWORD '{test_pw}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS"
            )

        runtime_dsn = _replace_dsn_credentials(self.pg_url, runtime_role, test_pw)
        try:
            granted = grant_runtime_privileges(self.pg_url, role_name=runtime_role)
            self.assertIn("users", granted)
            self.assertIn("pricing_decisions", granted)
            self.assertIn("v3_workbooks", granted)
            self.assertIn("user_security_roles", granted)
            self.assertIn("user_feature_entitlements", granted)
            for table in ("jobs", "job_schedules", "ai_provider_configs", "ai_daily_usage", "ai_quota_reservations", "ai_quota_overrides", "poster_dispatches"):
                self.assertIn(table, granted)
            with self.assertRaises(MigrationError):
                grant_runtime_privileges(self.pg_url, role_name="postgres")
            inherited_role = "marketstudio_ledger_unsafe_test"
            with db_transaction(database_url=self.pg_url) as conn:
                conn.execute(f"CREATE ROLE {inherited_role} NOLOGIN")
                conn.execute(f"GRANT UPDATE ON sales TO {inherited_role}")
                conn.execute(f"GRANT {inherited_role} TO {runtime_role}")
            try:
                with self.assertRaises(MigrationError):
                    grant_runtime_privileges(self.pg_url, role_name=runtime_role)
                with db_transaction(database_url=self.pg_url) as conn:
                    conn.execute(f"REVOKE UPDATE ON sales FROM {inherited_role}")
                    conn.execute(f"GRANT UPDATE ON transaction_reversals TO {inherited_role}")
                with self.assertRaises(MigrationError):
                    grant_runtime_privileges(self.pg_url, role_name=runtime_role)
                with db_transaction(database_url=self.pg_url) as conn:
                    conn.execute(f"REVOKE UPDATE ON transaction_reversals FROM {inherited_role}")
                    conn.execute(f"GRANT UPDATE (total_revenue_idr) ON sales TO {inherited_role}")
                with self.assertRaises(MigrationError):
                    grant_runtime_privileges(self.pg_url, role_name=runtime_role)
                with db_transaction(database_url=self.pg_url) as conn:
                    conn.execute(f"REVOKE UPDATE (total_revenue_idr) ON sales FROM {inherited_role}")
                    conn.execute(f"GRANT TRUNCATE ON workspaces TO {inherited_role}")
                with self.assertRaises(MigrationError):
                    grant_runtime_privileges(self.pg_url, role_name=runtime_role)
            finally:
                with db_transaction(database_url=self.pg_url) as conn:
                    conn.execute(f"REVOKE {inherited_role} FROM {runtime_role}")
                    conn.execute(f"DROP OWNED BY {inherited_role}")
                    conn.execute(f"DROP ROLE {inherited_role}")
            with db_transaction(database_url=self.pg_url) as conn:
                for table in ("purchases", "sales", "sale_lines", "stock_movements", "cash_movements", "transaction_reversals"):
                    allowed = conn.execute("SELECT has_table_privilege(?, ?, 'SELECT') AS readable, has_table_privilege(?, ?, 'INSERT') AS insertable, has_table_privilege(?, ?, 'UPDATE') AS updatable, has_table_privilege(?, ?, 'DELETE') AS deletable", (runtime_role, table, runtime_role, table, runtime_role, table, runtime_role, table)).fetchone()
                    self.assertTrue(allowed["readable"] and allowed["insertable"])
                    self.assertFalse(allowed["updatable"] or allowed["deletable"])
                for table in ("user_security_roles", "user_feature_entitlements"):
                    permissions = conn.execute("SELECT has_table_privilege(?, ?, 'SELECT') AS readable, has_table_privilege(?, ?, 'INSERT') AS writable", (runtime_role, table, runtime_role, table)).fetchone()
                    self.assertTrue(permissions["readable"])
                    self.assertEqual(bool(permissions["writable"]), table == "user_feature_entitlements")

            init_db(database_url=runtime_dsn, auto_migrate=False)
            svc = BaselineService(database_url=runtime_dsn, backend="postgres")
            try:
                reg = svc.register_user(
                    {
                        "full_name": "Siti Native",
                        "npwp": "01.234.567.4-901.000",
                        "email": "siti@nativepg.id",
                        "password": "SandiNative123!",
                    }
                )
                self.assertIn("verification_token", reg)
                with self.assertRaises(DomainError) as pre_ver:
                    svc.login_user({"email": "siti@nativepg.id", "password": "SandiNative123!"})
                self.assertEqual(pre_ver.exception.code, "email_not_verified")

                ver = svc.verify_email(reg["verification_token"])
                self.assertTrue(ver["verified"])
                self.assertEqual(svc.resolve_session(ver["session_token"]), reg["user_id"])

                ws_status, ws = svc.create_workspace({"name": "Warung Native PG", "business_type": "goods"}, actor=reg["user_id"])
                self.assertEqual(ws_status, 201)
                ws_id = ws["workspace_id"]
                self.server.service.provision_super_admin(reg["user_id"])
                svc.set_user_entitlement(reg["user_id"], reg["user_id"], "ai.chat", False, "Uji akses runtime")
                with db_transaction(database_url=self.pg_url) as privileged:
                    event = privileged.execute("SELECT payload_json FROM audit_events WHERE action = ? AND entity_id = ?", ("security.entitlement_updated", reg["user_id"])).fetchone()
                    self.assertIn("Uji akses runtime", str(event["payload_json"]))
                with self.assertRaises(DomainError) as disabled:
                    svc.require_workspace_capability(ws_id, reg["user_id"], "ai.chat")
                self.assertEqual(disabled.exception.code, "feature_forbidden")
                off_status, off = svc.create_offering(
                    ws_id,
                    reg["user_id"],
                    {"name": "Teh Manis", "offering_type": "goods", "unit": "gelas", "unit_price_idr": 5000},
                )
                self.assertEqual(off_status, 201)
                pd_status, pd = svc.save_pricing_decision(
                    ws_id,
                    off["offering_id"],
                    reg["user_id"],
                    {"new_price_idr": 6000, "strategy_notes": "Margin sehat"},
                )
                self.assertEqual(pd_status, 200)
                self.assertEqual(pd["offering"]["unit_price_idr"], 6000)
                reservation = svc.reserve_ai_quota(ws_id, reg["user_id"], "chat")
                self.assertTrue(svc.settle_ai_quota(reservation, "committed", 7))
                queued = svc.enqueue_job("runtime.fixture", {"value": 1}, workspace_id=ws_id, created_by=reg["user_id"])
                claimed = svc.claim_job("runtime_worker")
                self.assertEqual(claimed["job_id"], queued["job_id"])
                self.assertTrue(svc.complete_job(queued["job_id"], "runtime_worker", {"ok": True}))
                self.assertTrue(svc.register_schedule("runtime.fixture", "runtime.fixture", 3600))
                with svc._tx() as conn:
                    self.assertEqual(conn.execute("SELECT COUNT(*) AS n FROM ai_provider_configs").fetchone()["n"], 0)
                    conn.execute("INSERT INTO poster_dispatches (job_id, workspace_id, asset_id, reservation_id) VALUES (?, ?, ?, ?)",
                                 (queued["job_id"], ws_id, "img_fixture", reservation))
                    conn.execute("DELETE FROM poster_dispatches WHERE job_id = ?", (queued["job_id"],))

                _, purchase = svc.create_purchase(ws_id, reg["user_id"], {
                    "offering_id": off["offering_id"], "qty": "2", "total_cost_idr": 4000,
                })
                _, sale = svc.create_sale(ws_id, reg["user_id"], {"lines": [{"offering_id": off["offering_id"], "qty": "1"}]})
                _, reversal = svc.reverse_transaction(ws_id, reg["user_id"], "sale", sale["sale_id"], "Koreksi uji", "ledger-reverse")
                self.assertEqual(reversal["original_id"], sale["sale_id"])
                for table in ("purchases", "sales", "sale_lines", "stock_movements", "cash_movements", "transaction_reversals"):
                    with self.assertRaises(psycopg.errors.InsufficientPrivilege):
                        with db_transaction(database_url=runtime_dsn) as conn:
                            conn.execute(f"DELETE FROM {table} WHERE 1 = 0")
                    with self.assertRaises(psycopg.errors.InsufficientPrivilege):
                        with db_transaction(database_url=runtime_dsn) as conn:
                            conn.execute(f"UPDATE {table} SET workspace_id = workspace_id WHERE 1 = 0")
                for table in ("workspaces", "offerings", "inventory_batches", "inventory_pools"):
                    with self.assertRaises(psycopg.errors.InsufficientPrivilege):
                        with db_transaction(database_url=runtime_dsn) as conn:
                            conn.execute(f"DELETE FROM {table} WHERE 1 = 0")

                # Separated NOBYPASSRLS runtime role cannot execute DDL or TRUNCATE
                for forbidden in ("DROP TABLE users", "TRUNCATE TABLE sales"):
                    with self.assertRaises(psycopg.errors.InsufficientPrivilege):
                        with db_transaction(database_url=runtime_dsn) as conn:
                            conn.execute(forbidden)

                # Backup & restore verification on live PG 17 (if pg_dump/pg_restore available)
                if shutil.which("pg_dump") and shutil.which("pg_restore"):
                    with tempfile.TemporaryDirectory() as tmpdir:
                        dump_file = Path(tmpdir) / "pg_native.dump"
                        meta = backup_postgres(self.pg_url, dump_file)
                        self.assertGreater(meta.artifact_size_bytes, 0)
                        with db_transaction(database_url=self.pg_url) as conn:
                            conn.execute("TRUNCATE TABLE offerings, workspaces, users CASCADE")
                        res = restore_postgres(dump_file, self.pg_url, expected_checksum=meta.sha256)
                        self.assertTrue(res.sha256_verified)
                        from app.tax_identity import assert_ready
                        with db_transaction(database_url=self.pg_url) as conn:
                            assert_ready(conn)
                        with mock.patch.dict(os.environ, {"MARKETSTUDIO_TAX_IDENTITY_KEY": ""}):
                            with self.assertRaises(DomainError):
                                with db_transaction(database_url=self.pg_url) as conn:
                                    assert_ready(conn)
                        from cryptography.fernet import Fernet
                        with mock.patch.dict(os.environ, {"MARKETSTUDIO_TAX_IDENTITY_KEY": Fernet.generate_key().decode()}):
                            with self.assertRaises(DomainError):
                                with db_transaction(database_url=self.pg_url) as conn:
                                    assert_ready(conn)
                        grant_runtime_privileges(self.pg_url, role_name=runtime_role)
                        restored = svc.list_offerings(ws_id, reg["user_id"])
                        self.assertEqual(len(restored), 1)
                        self.assertEqual(restored[0]["unit_price_idr"], 6000)

                # Closed-registration mode + CLI admin provisioning without SMTP on separated PG runtime role
                import subprocess
                import sys

                admin_pw = "NativeAdminPg123!"
                prov = subprocess.run(
                    [
                        sys.executable,
                        "-m",
                        "app.admin_cli",
                        "--backend",
                        "postgres",
                        "--database-url",
                        runtime_dsn,
                        "provision-admin",
                        "--email",
                        "pg-admin@native.id",
                        "--full-name",
                        "Admin PG Native",
                        "--workspace-name",
                        "Warung Admin PG",
                        "--password-stdin",
                    ],
                    input=f"{admin_pw}\n",
                    capture_output=True,
                    text=True,
                    check=False,
                )
                self.assertEqual(prov.returncode, 0, prov.stderr)
                self.assertNotIn(admin_pw, prov.stdout)
                self.assertNotIn(test_pw, prov.stdout)

                closed_svc = BaselineService(database_url=runtime_dsn, backend="postgres", registration_mode="closed")
                try:
                    with self.assertRaises(DomainError) as closed_reg:
                        closed_svc.register_user(
                            {
                                "full_name": "Blocked User",
                                "npwp": "3171010101010004",
                                "email": "blocked@native.id",
                                "password": "BlockedUser123!",
                            }
                        )
                    self.assertEqual(closed_reg.exception.code, "registration_closed")

                    with db_transaction(database_url=self.pg_url) as conn:
                        self.assertIsNone(conn.execute(
                            "SELECT t.tax_identity_id FROM tax_identities t JOIN users u ON u.user_id = t.user_id WHERE u.email = ?",
                            ("pg-admin@native.id",),
                        ).fetchone())

                    login_res = closed_svc.login_user({"email": "pg-admin@native.id", "password": admin_pw})
                    self.assertTrue(login_res["is_email_verified"])
                    self.assertEqual(login_res["workspace"]["name"], "Warung Admin PG")
                    self.assertEqual(closed_svc.resolve_session(login_res["token"]), login_res["user_id"])
                    closed_svc.revoke_session(login_res["token"])
                    closed_svc._registration_mode = "trial"
                    trial = closed_svc.register_user({"full_name": "Trial PG", "email": "trial-pg@native.id", "password": "TrialPassword123"})
                    self.assertFalse(trial["is_email_verified"])
                    self.assertTrue(trial["login_allowed_without_verification"])
                    trial_login = closed_svc.login_user({"email": "trial-pg@native.id", "password": "TrialPassword123"})
                    self.assertEqual(closed_svc.resolve_session(trial_login["token"]), trial["user_id"])
                    closed_svc.complete_business_onboarding(trial["user_id"], {"business_name": "Trial PG"})
                    with db_transaction(database_url=self.pg_url) as conn:
                        self.assertIsNone(conn.execute("SELECT tax_identity_id FROM tax_identities WHERE user_id = ?", (trial["user_id"],)).fetchone())
                finally:
                    closed_svc.close()
            finally:
                svc.close()
        finally:
            with db_transaction(database_url=self.pg_url) as conn:
                exists = conn.execute("SELECT 1 FROM pg_roles WHERE rolname = ?", (runtime_role,)).fetchone()
                if exists:
                    conn.execute(f"DROP OWNED BY {runtime_role}")
                    conn.execute(f"DROP ROLE {runtime_role}")


if __name__ == "__main__":
    unittest.main()

"""Tests for Issue #80: Toko Bahan Pangan realistic business verification & demo fixture.

Acceptance Criteria:
1. Pembelian persediaan: Beli 10 kg beras dengan total Rp120.000 (biaya per unit Rp12.000/kg).
2. Pencatatan penjualan: Jual 2 kg beras dengan harga satuan Rp14.500 (total penjualan Rp29.000).
3. Verifikasi Expected Independen:
   - Omzet penjualan: Rp29.000
   - HPP (Cost of Goods Sold): Rp24.000 (2 kg x Rp12.000/kg)
   - Laba kotor: Rp5.000 (Rp29.000 - Rp24.000)
   - Arus kas bersih: -Rp91.000 (+Rp29.000 penerimaan penjualan - Rp120.000 pengeluaran kulakan)
   - Sisa persediaan: 8 kg dengan nilai aset persediaan Rp96.000 (8 kg x Rp12.000/kg)
4. Komparasi Benchmark Harga Pasar:
   - Bandingkan harga jual Rp14.500/kg dengan benchmark nasional historis Bapanas Rp13.378/kg (selisih Rp1.122/kg lebih tinggi).
5. Pengujian Invariansi Kontrak Non-Mutasi:
   - Simulasi diskon 10% menjadi Rp13.050/kg terbukti zero ledger mutation.
"""

from __future__ import annotations

import json
import os
import sqlite3
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from contextlib import closing
from pathlib import Path

os.environ["MARKETSTUDIO_QUIET_LOGS"] = "1"

from app.server import create_server
from app.service import TOKO_BAHAN_PANGAN_SCENARIO_SLUG


class TokoBahanPanganTest(unittest.TestCase):
    def setUp(self) -> None:
        self.tmpdir = tempfile.TemporaryDirectory()
        self.db_path = str(Path(self.tmpdir.name) / "test_toko_bahan_pangan.sqlite3")
        self.server = create_server(host="127.0.0.1", port=0, db_path=self.db_path)
        self.port = self.server.server_address[1]
        self.base_url = f"http://127.0.0.1:{self.port}"
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.token_a = self._login("actor_a", "dev-a-pass")
        self.token_b = self._login("actor_b", "dev-b-pass")

    def tearDown(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)
        self.tmpdir.cleanup()

    def _login(self, actor_id: str, passcode: str) -> str:
        status, res = self._request("POST", "/v1/sessions", {"actor_id": actor_id, "passcode": passcode})
        self.assertEqual(status, 201)
        return res["item"]["token"]

    def _request(
        self,
        method: str,
        path: str,
        body: dict | None = None,
        headers: dict[str, str] | None = None,
        token: str | None = None,
    ) -> tuple[int, dict]:
        req_headers = dict(headers or {})
        if token:
            req_headers["Authorization"] = f"Bearer {token}"
        data = None
        if body is not None:
            data = json.dumps(body).encode("utf-8")
            req_headers["Content-Type"] = "application/json"
        req = urllib.request.Request(
            f"{self.base_url}{path}", data=data, headers=req_headers, method=method
        )
        try:
            with urllib.request.urlopen(req) as resp:
                return resp.status, json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            body_bytes = exc.read()
            exc.close()
            return exc.code, json.loads(body_bytes.decode("utf-8"))

    def _table_counts(self) -> dict[str, int]:
        tables = (
            "workspaces",
            "offerings",
            "purchases",
            "sales",
            "sale_lines",
            "inventory_batches",
            "inventory_pools",
            "stock_movements",
            "cash_movements",
            "audit_events",
        )
        with closing(sqlite3.connect(self.db_path)) as conn:
            return {t: conn.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0] for t in tables}

    def test_toko_bahan_pangan_business_scenario_and_financial_integrity(self) -> None:
        """Verifikasi menyeluruh skenario Toko Bahan Pangan:

        Beli 10 kg beras Rp120.000, jual 2 kg @Rp14.500:
        - Omzet: Rp29.000
        - HPP: Rp24.000
        - Laba kotor: Rp5.000
        - Arus kas bersih: -Rp91.000
        - Stok tersisa: 8 kg bernilai Rp96.000
        - Benchmark Bapanas: Rp13.378/kg, selisih Rp1.122/kg (+8.39%)
        - Simulasi diskon 10% menjadi Rp13.050/kg terbukti zero ledger mutation.
        """
        # 1. Bootstrap demo fixture Toko Bahan Pangan
        status, res = self._request(
            "POST",
            "/v1/workspaces/demo",
            {"scenario_slug": TOKO_BAHAN_PANGAN_SCENARIO_SLUG},
            token=self.token_a,
        )
        self.assertEqual(status, 201)
        item = res["item"]
        self.assertTrue(item["created"])
        self.assertFalse(item["idempotent_replay"])
        ws_id = item["workspace"]["workspace_id"]
        self.assertEqual(item["workspace"]["name"], "Toko Bahan Pangan")
        self.assertEqual(item["workspace"]["business_type"], "goods_retail")
        demo_date = item["demo_date"]

        # 2. Replay idempotency check
        status_replay, res_replay = self._request(
            "POST",
            "/v1/workspaces/demo",
            {"scenario_slug": TOKO_BAHAN_PANGAN_SCENARIO_SLUG},
            token=self.token_a,
        )
        self.assertEqual(status_replay, 200)
        self.assertFalse(res_replay["item"]["created"])
        self.assertTrue(res_replay["item"]["idempotent_replay"])
        self.assertEqual(res_replay["item"]["workspace"]["workspace_id"], ws_id)

        # 3. Verify offerings & inventory pool
        status_off, res_off = self._request("GET", f"/v1/workspaces/{ws_id}/offerings", token=self.token_a)
        self.assertEqual(status_off, 200)
        self.assertEqual(len(res_off["items"]), 1)
        beras = res_off["items"][0]
        self.assertEqual(beras["name"], "Beras Medium")
        self.assertEqual(beras["unit"], "kg")
        self.assertEqual(beras["unit_price_idr"], 14500)
        self.assertEqual(beras["qty_on_hand"], "8")
        self.assertEqual(beras["inventory_value_idr"], 96000)
        self.assertEqual(beras["wa_unit_cost_idr"], 12000)

        # 4. Verify daily report numbers match exact independent calculations
        status_rep, res_rep = self._request(
            "GET",
            f"/v1/workspaces/{ws_id}/reports/daily?date={demo_date}",
            token=self.token_a,
        )
        self.assertEqual(status_rep, 200)
        report = res_rep["report"]

        # Expected verifications:
        # Omzet: Rp29.000
        self.assertEqual(report["revenue_idr"], 29000)
        # HPP: Rp24.000 (2 kg x Rp12.000/kg)
        self.assertEqual(report["cogs_idr"], 24000)
        # Laba kotor: Rp5.000 (Rp29.000 - Rp24.000)
        self.assertEqual(report["gross_profit_idr"], 5000)
        # Kas masuk: Rp29.000
        self.assertEqual(report["cash_in_idr"], 29000)
        # Kas keluar: Rp120.000
        self.assertEqual(report["cash_out_idr"], 120000)
        # Arus kas bersih: -Rp91.000 (Rp29.000 - Rp120.000)
        self.assertEqual(report["net_cash_flow_idr"], -91000)
        # Sisa persediaan: 8 kg bernilai Rp96.000
        self.assertEqual(report["ending_inventory"]["total_value_idr"], 96000)
        inv_item = report["ending_inventory"]["items"][0]
        self.assertEqual(inv_item["name"], "Beras Medium")
        self.assertEqual(inv_item["qty_remaining"], "8")
        self.assertEqual(inv_item["value_idr"], 96000)

        # 5. Market price benchmark comparison against Bapanas March 2026 (Rp13.378/kg)
        status_bench, res_bench = self._request(
            "POST",
            f"/v1/workspaces/{ws_id}/price-benchmarks/compare",
            {
                "offering_id": beras["offering_id"],
                "source_kind": "transcribed_official",
                "snapshot_id": "bapanas_beras_medium_maret_2026",
            },
            token=self.token_a,
        )
        self.assertEqual(status_bench, 200)
        bench = res_bench["item"]
        self.assertEqual(bench["offering_unit_price_idr"], 14500)
        self.assertEqual(bench["normalized_benchmark_price_idr"], 13378)
        # Selisih Rp1.122/kg lebih tinggi dari benchmark
        self.assertEqual(bench["price_delta_idr"], 1122)
        self.assertEqual(bench["price_delta_percent"], "8.39")
        self.assertEqual(bench["observation"]["source_name"], "Badan Pangan Nasional (Bapanas) — Publikasi Resmi")

        # 6. Read-only price simulation with 10% discount:
        # Selling price Rp14.500 discounted 10% -> Rp13.050/kg
        before_counts = self._table_counts()

        status_sim, res_sim = self._request(
            "POST",
            f"/v1/workspaces/{ws_id}/simulations",
            {
                "offering_id": beras["offering_id"],
                "unit_cost_idr": 12000,
                "selling_price_idr": 14500,
                "discount_percent": "10",
            },
            token=self.token_a,
        )
        self.assertEqual(status_sim, 200)
        sim = res_sim["item"]
        # Net price after 10% discount: 14500 - 1450 = 13050
        self.assertEqual(sim["net_price_idr"], 13050)
        self.assertEqual(sim["discount_percent"], "10")
        self.assertEqual(sim["gross_delta_idr"], 1050)  # 13050 - 12000
        self.assertEqual(sim["margin_percent"], "8.05")
        self.assertTrue(sim["read_only"])

        # Invariance: Simulation must never mutate any database tables
        after_counts = self._table_counts()
        self.assertEqual(before_counts, after_counts, "Simulation must cause zero database mutations")

        # 7. Tenant isolation: actor_b cannot access Toko Bahan Pangan workspace
        status_b, _ = self._request("GET", f"/v1/workspaces/{ws_id}/offerings", token=self.token_b)
        self.assertEqual(status_b, 404, "Tenant isolation: other actor must receive 404")

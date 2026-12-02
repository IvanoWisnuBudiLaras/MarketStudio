"""Unit and contract tests for optional actual direct cost on service sales (Issue #92)."""

from __future__ import annotations

import contextlib
import sqlite3
import tempfile
import unittest
from pathlib import Path

from app.db import init_db
from app.domain import DomainError
from app.service import BaselineService


class ServiceDirectCostTest(unittest.TestCase):
    def setUp(self) -> None:
        self.temp_dir = tempfile.TemporaryDirectory()
        self.db_path = Path(self.temp_dir.name) / "test_service_direct_cost.sqlite"
        init_db(self.db_path)
        self.service = BaselineService(self.db_path)
        self.actor = "synthetic_owner"
        _, ws = self.service.create_workspace(
            {"name": "Studio Jasa Uji", "business_type": "service", "timezone": "Asia/Jakarta"},
            actor=self.actor,
        )
        self.ws_id = ws["workspace_id"]

    def tearDown(self) -> None:
        self.temp_dir.cleanup()

    def test_service_sale_actual_cost_zero_empty_qty_gt_1_and_snapshot_immutability(self) -> None:
        _, svc = self.service.create_offering(
            self.ws_id,
            actor_id=self.actor,
            payload={
                "name": "Konsultasi Brand",
                "offering_type": "service",
                "unit": "sesi",
                "unit_price_idr": 500000,
                "service_cost_idr": 200000,
            },
            actor=self.actor,
        )
        off_id = svc["offering_id"]

        # 1. 1 sesi tunai Rp500.000, biaya langsung aktual Rp150.000
        _, sale1 = self.service.create_sale(
            self.ws_id,
            actor_id=self.actor,
            payload={
                "lines": [{"offering_id": off_id, "qty": "1", "total_price_idr": 500000, "direct_cost_idr": 150000}],
                "payment_method": "cash",
            },
            idempotency_key="svc-actual-1",
            actor=self.actor,
        )
        self.assertEqual(sale1["total_revenue_idr"], 500000)
        self.assertEqual(sale1["total_cogs_idr"], 150000)
        self.assertEqual(sale1["gross_profit_idr"], 350000)
        self.assertEqual(sale1["cogs_status"], "assessed")

        # Replay idempotensi tidak menggandakan
        _, sale1_replay = self.service.create_sale(
            self.ws_id,
            actor_id=self.actor,
            payload={
                "lines": [{"offering_id": off_id, "qty": "1", "total_price_idr": 500000, "direct_cost_idr": 150000}],
                "payment_method": "cash",
            },
            idempotency_key="svc-actual-1",
            actor=self.actor,
        )
        self.assertEqual(sale1_replay["sale_id"], sale1["sale_id"])

        # Ubah estimasi katalog service_cost_idr -> snapshot sale1 tidak boleh berubah
        with contextlib.closing(sqlite3.connect(self.db_path)) as raw_conn:
            raw_conn.row_factory = sqlite3.Row
            raw_conn.execute(
                "UPDATE offerings SET service_cost_idr = ? WHERE offering_id = ?",
                (350000, off_id),
            )
            raw_conn.commit()
            sale1_row = raw_conn.execute(
                "SELECT total_revenue_idr, total_cogs_idr, cogs_status FROM sales WHERE sale_id = ?",
                (sale1["sale_id"],),
            ).fetchone()
        self.assertEqual(sale1_row["total_cogs_idr"], 150000)
        self.assertEqual(sale1_row["total_revenue_idr"] - sale1_row["total_cogs_idr"], 350000)
        self.assertEqual(sale1_row["cogs_status"], "assessed")

        # 2. qty > 1 dengan biaya eksplisit total per baris (bukan per unit)
        _, sale_qty3 = self.service.create_sale(
            self.ws_id,
            actor_id=self.actor,
            payload={
                "lines": [{"offering_id": off_id, "qty": "3", "total_price_idr": 1500000, "direct_cost_idr": 400000}],
                "payment_method": "cash",
            },
            actor=self.actor,
        )
        self.assertEqual(sale_qty3["total_cogs_idr"], 400000)
        self.assertEqual(sale_qty3["gross_profit_idr"], 1100000)
        self.assertEqual(sale_qty3["cogs_status"], "assessed")

        # 3. Nol (0) adalah assessed, berbeda dengan kosong
        _, sale_zero = self.service.create_sale(
            self.ws_id,
            actor_id=self.actor,
            payload={
                "lines": [{"offering_id": off_id, "qty": "1", "total_price_idr": 500000, "direct_cost_idr": 0}],
                "payment_method": "cash",
            },
            actor=self.actor,
        )
        self.assertEqual(sale_zero["cogs_status"], "assessed")
        self.assertEqual(sale_zero["total_cogs_idr"], 0)
        self.assertEqual(sale_zero["gross_profit_idr"], 500000)

        # 4. Kosong -> tetap open, tidak pakai estimasi katalog otomatis
        _, sale_open = self.service.create_sale(
            self.ws_id,
            actor_id=self.actor,
            payload={
                "lines": [{"offering_id": off_id, "qty": "1", "total_price_idr": 500000}],
                "payment_method": "cash",
            },
            actor=self.actor,
        )
        self.assertEqual(sale_open["cogs_status"], "open")
        self.assertIsNone(sale_open["total_cogs_idr"])
        self.assertIsNone(sale_open["gross_profit_idr"])

        # Verifikasi 0 stock movement & tidak ada cash-out fiktif
        with contextlib.closing(sqlite3.connect(self.db_path)) as raw_conn:
            raw_conn.row_factory = sqlite3.Row
            cash = raw_conn.execute(
                "SELECT direction FROM cash_movements WHERE workspace_id = ?",
                (self.ws_id,),
            ).fetchall()
            movs = raw_conn.execute(
                "SELECT movement_id FROM stock_movements WHERE workspace_id = ?",
                (self.ws_id,),
            ).fetchall()
        self.assertTrue(all(c["direction"] == "in" for c in cash))
        self.assertEqual(len(movs), 0)

    def test_invalid_direct_cost_and_goods_rejection(self) -> None:
        _, goods = self.service.create_offering(
            self.ws_id,
            actor_id=self.actor,
            payload={"name": "Kertas A4", "offering_type": "goods", "unit": "rim", "unit_price_idr": 60000},
            actor=self.actor,
        )
        self.service.create_purchase(
            self.ws_id,
            actor_id=self.actor,
            payload={"offering_id": goods["offering_id"], "qty": "5", "total_cost_idr": 200000, "payment_method": "cash"},
            actor=self.actor,
        )

        with self.assertRaises(DomainError) as ctx_neg:
            self.service.create_sale(
                self.ws_id,
                actor_id=self.actor,
                payload={"lines": [{"offering_id": goods["offering_id"], "qty": "1", "direct_cost_idr": -10}], "payment_method": "cash"},
                actor=self.actor,
            )
        self.assertEqual(ctx_neg.exception.status_code, 422)

        with self.assertRaises(DomainError) as ctx_goods:
            self.service.create_sale(
                self.ws_id,
                actor_id=self.actor,
                payload={"lines": [{"offering_id": goods["offering_id"], "qty": "1", "direct_cost_idr": 10000}], "payment_method": "cash"},
                actor=self.actor,
            )
        self.assertEqual(ctx_goods.exception.status_code, 422)

    def test_mixed_sale_does_not_report_partial_profit_when_service_open(self) -> None:
        _, goods = self.service.create_offering(
            self.ws_id,
            actor_id=self.actor,
            payload={"name": "Kabel LAN", "offering_type": "goods", "unit": "pcs", "unit_price_idr": 50000},
            actor=self.actor,
        )
        _, svc = self.service.create_offering(
            self.ws_id,
            actor_id=self.actor,
            payload={"name": "Instalasi", "offering_type": "service", "unit": "sesi", "unit_price_idr": 200000},
            actor=self.actor,
        )
        self.service.create_purchase(
            self.ws_id,
            actor_id=self.actor,
            payload={"offering_id": goods["offering_id"], "qty": "2", "total_cost_idr": 60000, "payment_method": "cash"},
            actor=self.actor,
        )

        _, mixed_open = self.service.create_sale(
            self.ws_id,
            actor_id=self.actor,
            payload={
                "lines": [
                    {"offering_id": goods["offering_id"], "qty": "1", "total_price_idr": 50000},
                    {"offering_id": svc["offering_id"], "qty": "1", "total_price_idr": 200000},
                ],
                "payment_method": "cash",
            },
            actor=self.actor,
        )
        self.assertEqual(mixed_open["cogs_status"], "open")
        self.assertIsNone(mixed_open["total_cogs_idr"])
        self.assertIsNone(mixed_open["gross_profit_idr"])

        rep = self.service.get_daily_report(self.ws_id, actor_id=self.actor)
        self.assertIsNone(rep["cogs_idr"])
        self.assertIsNone(rep["gross_profit_idr"])

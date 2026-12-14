"""Verify report drill-down with more sales than SQLite bind parameters."""

import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path

from app.db import init_db
from app.service import BaselineService


class DailyReportTest(unittest.TestCase):
    def test_drill_down_uses_fixed_number_of_parameters(self):
        directory = self.enterContext(tempfile.TemporaryDirectory())
        db_path = str(Path(directory) / "report.sqlite")
        init_db(db_path)
        service = BaselineService(db_path)
        _, workspace = service.create_workspace({"name": "Daily report"}, actor="owner")
        workspace_id = workspace["workspace_id"]
        timestamp = "2026-11-25T02:00:00+00:00"
        sale_ids = [f"sale-{index}" for index in range(40)]
        with closing(sqlite3.connect(db_path)) as conn:
            conn.row_factory = sqlite3.Row
            with conn:
                conn.executemany(
                    "INSERT INTO sales VALUES (?, ?, 100, 30, 'assessed', 'v', 'not_assessed', 'fixture', ?, ?)",
                    ((sale_id, workspace_id, timestamp, timestamp) for sale_id in sale_ids),
                )
                conn.executemany(
                    "INSERT INTO sale_lines VALUES (?, ?, ?, 'fixture', 'service', '1', 100, 30, 'assessed')",
                    ((f"line-{sale_id}", sale_id, workspace_id) for sale_id in sale_ids),
                )

            conn.setlimit(sqlite3.SQLITE_LIMIT_VARIABLE_NUMBER, 3)
            with self.assertRaisesRegex(sqlite3.OperationalError, "too many SQL variables"):
                service.get_daily_report(workspace_id, "owner", "2026-11-25", connection=conn)

            conn.setlimit(sqlite3.SQLITE_LIMIT_VARIABLE_NUMBER, 32)
            report = service.get_daily_report(workspace_id, "owner", "2026-11-25", connection=conn)

        self.assertEqual(report["revenue_idr"], 4000)
        self.assertEqual(report["gross_profit_idr"], 2800)
        sales = report["drill_down"]["sales"]
        self.assertCountEqual((sale["sale_id"] for sale in sales), sale_ids)
        for sale in sales:
            self.assertEqual([line["line_id"] for line in sale["lines"]], [f"line-{sale['sale_id']}"])

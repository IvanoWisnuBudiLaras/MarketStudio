import sqlite3
import tempfile
import unittest
from pathlib import Path

from app.db import init_db


HOT_QUERIES = {
    "sales": "SELECT sale_id FROM sales WHERE workspace_id = ? AND occurred_at >= ? AND occurred_at < ? ORDER BY occurred_at",
    "sale_lines": "SELECT l.sale_id FROM sale_lines l JOIN sales s ON s.sale_id = l.sale_id WHERE l.workspace_id = ? AND s.occurred_at >= ? AND s.occurred_at < ?",
    "purchases": "SELECT purchase_id FROM purchases WHERE workspace_id = ? AND occurred_at >= ? AND occurred_at < ? ORDER BY occurred_at",
    "cash_movements": "SELECT cash_id FROM cash_movements WHERE workspace_id = ? AND occurred_at >= ? AND occurred_at < ?",
    "stock_movements": "SELECT movement_id FROM stock_movements WHERE workspace_id = ? AND offering_id = ? ORDER BY occurred_at",
    "audit_events": "SELECT event_id FROM audit_events WHERE action = ? AND entity_type = ? AND entity_id = ? LIMIT 1",
}
EXPECTED_INDEX = {
    "sales": "idx_sales_ws_occurred",
    "sale_lines": "idx_sale_lines_ws_sale",
    "purchases": "idx_purchases_ws_occurred",
    "cash_movements": "idx_cash_movements_ws_occurred",
    "stock_movements": "idx_stock_movements_ws_offering",
    "audit_events": "idx_audit_events_action",
}


class QueryPlanIndexTest(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.path = str(Path(self._tmp.name) / "plans.sqlite")
        init_db(db_path=self.path)

    def test_hot_queries_use_their_indexes(self) -> None:
        conn = sqlite3.connect(self.path)
        self.addCleanup(conn.close)
        for name, query in HOT_QUERIES.items():
            with self.subTest(query=name):
                plan = " ".join(row[3] for row in conn.execute("EXPLAIN QUERY PLAN " + query, ("ws",) * query.count("?")))
                self.assertIn(EXPECTED_INDEX[name], plan)
                self.assertNotIn("SCAN " + name, plan)

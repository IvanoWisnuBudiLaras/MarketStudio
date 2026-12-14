-- Measured query-plan indexes for tenant-scoped ledger, stock and audit reads.
CREATE INDEX IF NOT EXISTS idx_sales_ws_occurred ON sales (workspace_id, occurred_at);
CREATE INDEX IF NOT EXISTS idx_sale_lines_ws_sale ON sale_lines (workspace_id, sale_id);
CREATE INDEX IF NOT EXISTS idx_purchases_ws_occurred ON purchases (workspace_id, occurred_at);
CREATE INDEX IF NOT EXISTS idx_cash_movements_ws_occurred ON cash_movements (workspace_id, occurred_at);
CREATE INDEX IF NOT EXISTS idx_stock_movements_ws_offering ON stock_movements (workspace_id, offering_id, occurred_at);
CREATE INDEX IF NOT EXISTS idx_audit_events_action ON audit_events (action, entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_audit_events_created ON audit_events (created_at);

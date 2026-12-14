CREATE TABLE IF NOT EXISTS transaction_reversals (
    reversal_id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
    original_kind TEXT NOT NULL CHECK (original_kind IN ('sale', 'purchase')),
    original_id TEXT NOT NULL,
    reason TEXT NOT NULL,
    actor_id TEXT NOT NULL,
    occurred_at TEXT NOT NULL,
    UNIQUE (workspace_id, original_kind, original_id)
);
CREATE INDEX IF NOT EXISTS idx_transaction_reversals_workspace_date ON transaction_reversals (workspace_id, occurred_at);

ALTER TABLE transaction_reversals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON transaction_reversals FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'marketstudio_runtime') THEN
        GRANT SELECT, INSERT ON transaction_reversals TO marketstudio_runtime;
        CREATE POLICY marketstudio_runtime_read ON transaction_reversals FOR SELECT TO marketstudio_runtime USING (true);
        CREATE POLICY marketstudio_runtime_insert ON transaction_reversals FOR INSERT TO marketstudio_runtime WITH CHECK (true);
    END IF;
END
$$;

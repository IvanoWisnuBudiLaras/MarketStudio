CREATE TABLE IF NOT EXISTS ai_daily_usage (
    workspace_id TEXT NOT NULL,
    principal TEXT NOT NULL,
    day TEXT NOT NULL,
    operation TEXT NOT NULL CHECK (operation IN ('chat', 'image')),
    reserved INTEGER NOT NULL DEFAULT 0 CHECK (reserved >= 0),
    committed INTEGER NOT NULL DEFAULT 0 CHECK (committed >= 0),
    tokens INTEGER NOT NULL DEFAULT 0 CHECK (tokens >= 0),
    updated_at TEXT NOT NULL,
    PRIMARY KEY (workspace_id, principal, day, operation)
);

CREATE TABLE IF NOT EXISTS ai_quota_reservations (
    reservation_id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    principal TEXT NOT NULL,
    day TEXT NOT NULL,
    operation TEXT NOT NULL CHECK (operation IN ('chat', 'image')),
    status TEXT NOT NULL CHECK (status IN ('reserved', 'committed', 'refunded')),
    tokens INTEGER NOT NULL DEFAULT 0 CHECK (tokens >= 0),
    created_at TEXT NOT NULL,
    settled_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_ai_quota_reservations_principal ON ai_quota_reservations (principal, day, operation);

CREATE TABLE IF NOT EXISTS ai_quota_overrides (
    principal TEXT NOT NULL,
    operation TEXT NOT NULL CHECK (operation IN ('chat', 'image')),
    daily_limit INTEGER NOT NULL CHECK (daily_limit > 0),
    updated_by TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (principal, operation)
);

ALTER TABLE ai_daily_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_quota_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_quota_overrides ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE ai_daily_usage, ai_quota_reservations, ai_quota_overrides FROM PUBLIC;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'marketstudio_runtime') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON ai_daily_usage, ai_quota_reservations, ai_quota_overrides TO marketstudio_runtime;
        DROP POLICY IF EXISTS marketstudio_runtime_all ON ai_daily_usage;
        CREATE POLICY marketstudio_runtime_all ON ai_daily_usage TO marketstudio_runtime USING (true) WITH CHECK (true);
        DROP POLICY IF EXISTS marketstudio_runtime_all ON ai_quota_reservations;
        CREATE POLICY marketstudio_runtime_all ON ai_quota_reservations TO marketstudio_runtime USING (true) WITH CHECK (true);
        DROP POLICY IF EXISTS marketstudio_runtime_all ON ai_quota_overrides;
        CREATE POLICY marketstudio_runtime_all ON ai_quota_overrides TO marketstudio_runtime USING (true) WITH CHECK (true);
    END IF;
END
$$;

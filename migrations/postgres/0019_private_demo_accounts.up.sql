CREATE TABLE private_demo_accounts (
    slot INTEGER PRIMARY KEY CHECK (slot BETWEEN 1 AND 6),
    user_id TEXT NOT NULL UNIQUE REFERENCES users(user_id) ON DELETE CASCADE,
    workspace_id TEXT UNIQUE REFERENCES workspaces(workspace_id) ON DELETE RESTRICT,
    seeded_at TEXT,
    reviewer TEXT,
    assigned_at TEXT,
    expires_at TEXT,
    CHECK (seeded_at IS NULL OR workspace_id IS NOT NULL),
    CHECK ((reviewer IS NULL AND assigned_at IS NULL AND expires_at IS NULL)
        OR (reviewer IS NOT NULL AND assigned_at IS NOT NULL AND expires_at IS NOT NULL))
);

ALTER TABLE sessions ADD COLUMN demo_session_id TEXT UNIQUE;
ALTER TABLE sessions ADD COLUMN demo_ip TEXT;
ALTER TABLE sessions ADD COLUMN demo_user_agent TEXT;
ALTER TABLE sessions ADD COLUMN demo_last_activity TEXT;
CREATE INDEX sessions_demo_metadata_idx ON sessions (created_at) WHERE demo_ip IS NOT NULL OR demo_user_agent IS NOT NULL OR demo_last_activity IS NOT NULL;
CREATE INDEX sessions_demo_actor_idx ON sessions (actor_id, created_at) WHERE demo_session_id IS NOT NULL;

ALTER TABLE private_demo_accounts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private_demo_accounts FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'marketstudio_runtime') THEN
        GRANT SELECT, UPDATE (reviewer, assigned_at, expires_at) ON private_demo_accounts TO marketstudio_runtime;
        CREATE POLICY marketstudio_runtime_all ON private_demo_accounts TO marketstudio_runtime USING (true) WITH CHECK (true);
    END IF;
END
$$;

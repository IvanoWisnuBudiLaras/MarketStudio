CREATE TABLE IF NOT EXISTS poster_dispatches (
    job_id TEXT PRIMARY KEY REFERENCES jobs(job_id),
    workspace_id TEXT NOT NULL,
    asset_id TEXT NOT NULL,
    reservation_id TEXT NOT NULL UNIQUE REFERENCES ai_quota_reservations(reservation_id),
    UNIQUE (workspace_id, asset_id)
);

ALTER TABLE poster_dispatches ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE poster_dispatches FROM PUBLIC;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'marketstudio_runtime') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON poster_dispatches TO marketstudio_runtime;
        CREATE POLICY marketstudio_runtime_all ON poster_dispatches TO marketstudio_runtime
            USING (true) WITH CHECK (true);
    END IF;
END
$$;

CREATE TABLE IF NOT EXISTS jobs (
    job_id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL,
    payload_json TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'canceled')),
    attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    max_attempts INTEGER NOT NULL DEFAULT 3 CHECK (max_attempts > 0),
    available_at TEXT NOT NULL,
    lease_owner TEXT,
    lease_expires_at TEXT,
    heartbeat_at TEXT,
    progress INTEGER NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
    progress_message TEXT NOT NULL DEFAULT '',
    result_json TEXT,
    error_json TEXT,
    idempotency_key TEXT,
    created_by TEXT NOT NULL DEFAULT 'system',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_jobs_idempotency ON jobs (workspace_id, kind, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_jobs_claim ON jobs (status, available_at, created_at);
CREATE INDEX IF NOT EXISTS idx_jobs_workspace ON jobs (workspace_id, created_at);

CREATE TABLE IF NOT EXISTS job_schedules (
    name TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    interval_seconds INTEGER NOT NULL CHECK (interval_seconds > 0),
    payload_json TEXT NOT NULL DEFAULT '{}',
    next_run_at TEXT NOT NULL,
    last_run_at TEXT,
    enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    lease_owner TEXT,
    lease_expires_at TEXT,
    updated_at TEXT NOT NULL
);

ALTER TABLE jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE job_schedules ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE jobs, job_schedules FROM PUBLIC;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'marketstudio_runtime') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON jobs, job_schedules TO marketstudio_runtime;
        DROP POLICY IF EXISTS marketstudio_runtime_all ON jobs;
        CREATE POLICY marketstudio_runtime_all ON jobs TO marketstudio_runtime USING (true) WITH CHECK (true);
        DROP POLICY IF EXISTS marketstudio_runtime_all ON job_schedules;
        CREATE POLICY marketstudio_runtime_all ON job_schedules TO marketstudio_runtime USING (true) WITH CHECK (true);
    END IF;
END
$$;

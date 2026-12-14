CREATE TABLE IF NOT EXISTS ai_provider_configs (
    service TEXT PRIMARY KEY CHECK (service IN ('message', 'generative')),
    provider TEXT NOT NULL DEFAULT 'openai_compatible',
    base_url TEXT NOT NULL DEFAULT '',
    model TEXT NOT NULL DEFAULT '',
    api_key TEXT NOT NULL DEFAULT '',
    timeout_seconds REAL NOT NULL DEFAULT 30.0,
    enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    updated_by TEXT,
    updated_at TEXT NOT NULL
);

ALTER TABLE ai_provider_configs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE ai_provider_configs FROM PUBLIC;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'marketstudio_runtime') THEN
        GRANT SELECT, INSERT, UPDATE ON ai_provider_configs TO marketstudio_runtime;
        DROP POLICY IF EXISTS marketstudio_runtime_all ON ai_provider_configs;
        CREATE POLICY marketstudio_runtime_all ON ai_provider_configs TO marketstudio_runtime USING (true) WITH CHECK (true);
    END IF;
END
$$;

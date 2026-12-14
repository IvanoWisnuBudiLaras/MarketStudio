-- Per-capability AI model overrides, resolved without code changes.
CREATE TABLE IF NOT EXISTS ai_capability_models (
    capability TEXT PRIMARY KEY,
    model TEXT NOT NULL,
    updated_by TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

ALTER TABLE ai_capability_models ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE ai_capability_models FROM PUBLIC;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'marketstudio_runtime') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON ai_capability_models TO marketstudio_runtime;
        DROP POLICY IF EXISTS marketstudio_runtime_all ON ai_capability_models;
        CREATE POLICY marketstudio_runtime_all ON ai_capability_models TO marketstudio_runtime USING (true) WITH CHECK (true);
    END IF;
END
$$;

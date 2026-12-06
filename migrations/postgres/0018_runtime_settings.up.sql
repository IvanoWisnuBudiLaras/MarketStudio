CREATE TABLE runtime_settings (
    key TEXT PRIMARY KEY CHECK (key IN ('maintenance', 'registration', 'private_ai', 'spreadsheet', 'creative', 'intelligence')),
    enabled INTEGER NOT NULL CHECK (enabled IN (0, 1))
);

ALTER TABLE runtime_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE runtime_settings FROM PUBLIC;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'marketstudio_runtime') THEN
        GRANT SELECT, INSERT, UPDATE ON runtime_settings TO marketstudio_runtime;
        CREATE POLICY marketstudio_runtime_all ON runtime_settings TO marketstudio_runtime USING (true) WITH CHECK (true);
    END IF;
END
$$;

ALTER TABLE poster_drafts ADD COLUMN archived_at TEXT;

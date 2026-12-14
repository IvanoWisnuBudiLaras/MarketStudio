-- Offering photos: original upload preserved, optimized preview for the UI.
CREATE TABLE IF NOT EXISTS offering_photos (
    workspace_id TEXT NOT NULL,
    offering_id TEXT NOT NULL,
    original_data_url TEXT NOT NULL,
    preview_data_url TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (workspace_id, offering_id),
    FOREIGN KEY (workspace_id) REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
    FOREIGN KEY (offering_id) REFERENCES offerings(offering_id) ON DELETE CASCADE
);

ALTER TABLE offering_photos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE offering_photos FROM PUBLIC;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'marketstudio_runtime') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON offering_photos TO marketstudio_runtime;
        DROP POLICY IF EXISTS marketstudio_runtime_all ON offering_photos;
        CREATE POLICY marketstudio_runtime_all ON offering_photos TO marketstudio_runtime USING (true) WITH CHECK (true);
    END IF;
END
$$;

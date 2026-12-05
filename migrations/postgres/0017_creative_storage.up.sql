ALTER TABLE sessions ADD COLUMN admin_mfa_verified_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS creative_assets (
    asset_id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    title TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    file_path TEXT NOT NULL,
    asset_source TEXT NOT NULL,
    asset_license TEXT NOT NULL,
    license_status TEXT NOT NULL CHECK (license_status IN ('verified', 'unverified', 'revoked')),
    attribution_text TEXT NOT NULL,
    asset_provenance_json TEXT NOT NULL,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (workspace_id) REFERENCES workspaces(workspace_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_creative_assets_workspace
    ON creative_assets (workspace_id, created_at);

CREATE TABLE IF NOT EXISTS creative_image_attempts (
    workspace_id TEXT NOT NULL,
    asset_id TEXT NOT NULL,
    actor_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending', 'ready', 'failed', 'cancelled')),
    provenance_json TEXT,
    png BYTEA,
    created_at TEXT NOT NULL,
    PRIMARY KEY (workspace_id, asset_id),
    FOREIGN KEY (workspace_id) REFERENCES workspaces(workspace_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS poster_drafts (
    draft_id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    offering_id TEXT,
    title TEXT NOT NULL,
    headline TEXT NOT NULL,
    caption TEXT NOT NULL DEFAULT '',
    cta_text TEXT NOT NULL DEFAULT '',
    price_label TEXT NOT NULL DEFAULT '',
    copy_source TEXT NOT NULL DEFAULT 'manual',
    copy_provenance_json TEXT,
    asset_id TEXT NOT NULL,
    asset_source TEXT NOT NULL,
    asset_license TEXT NOT NULL,
    asset_provenance_json TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
    revision_hash TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status = 'draft'),
    last_previewed_version INTEGER,
    last_previewed_hash TEXT,
    last_previewed_format TEXT,
    last_previewed_sha256 TEXT,
    last_previewed_at TEXT,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (workspace_id) REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
    FOREIGN KEY (offering_id) REFERENCES offerings(offering_id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_poster_drafts_workspace
    ON poster_drafts (workspace_id, updated_at);

CREATE TABLE IF NOT EXISTS catalog_versions (
    version_id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
    state TEXT NOT NULL CHECK (state IN ('draft', 'active', 'revoked')),
    public_token TEXT UNIQUE,
    selection_json TEXT NOT NULL,
    snapshot_json TEXT NOT NULL,
    CHECK ((state = 'draft' AND public_token IS NULL) OR
           (state IN ('active', 'revoked') AND public_token IS NOT NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_catalog_current_state
    ON catalog_versions (workspace_id, state) WHERE state IN ('draft', 'active');


DO $$
DECLARE
    tab TEXT;
    role_name TEXT;
BEGIN
    FOREACH tab IN ARRAY ARRAY['creative_assets', 'creative_image_attempts', 'poster_drafts', 'catalog_versions'] LOOP
        EXECUTE format('ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY', current_schema(), tab);
        EXECUTE format('REVOKE ALL ON TABLE %I.%I FROM PUBLIC', current_schema(), tab);
        FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated', 'marketstudio_runtime'] LOOP
            IF EXISTS (SELECT 1 FROM pg_roles r WHERE r.rolname = role_name) THEN
                EXECUTE format('REVOKE ALL ON TABLE %I.%I FROM %I', current_schema(), tab, role_name);
            END IF;
        END LOOP;
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'marketstudio_runtime') THEN
            EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE %I.%I TO marketstudio_runtime', current_schema(), tab);
            EXECUTE format('CREATE POLICY marketstudio_runtime_all ON %I.%I FOR ALL TO marketstudio_runtime USING (true) WITH CHECK (true)', current_schema(), tab);
        END IF;
    END LOOP;
END
$$;

-- MarketStudio PostgreSQL Migration 0006
-- Additive native Univer custom-sheets workbook persistence table (v3_workbooks).

CREATE TABLE IF NOT EXISTS v3_workbooks (
    workspace_id TEXT PRIMARY KEY REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
    workbook_json TEXT NOT NULL,
    revision INTEGER NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL
);

DO $$
DECLARE
    target_schema TEXT := current_schema();
BEGIN
    EXECUTE format('ALTER TABLE %I.v3_workbooks ENABLE ROW LEVEL SECURITY', target_schema);
    EXECUTE format('REVOKE ALL ON TABLE %I.v3_workbooks FROM PUBLIC', target_schema);

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        EXECUTE format('REVOKE ALL ON TABLE %I.v3_workbooks FROM anon', target_schema);
    END IF;

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        EXECUTE format('REVOKE ALL ON TABLE %I.v3_workbooks FROM authenticated', target_schema);
    END IF;

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
        EXECUTE format('REVOKE ALL ON TABLE %I.v3_workbooks FROM service_role', target_schema);
        EXECUTE format(
            'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE %I.v3_workbooks TO service_role',
            target_schema
        );
    END IF;
END
$$;

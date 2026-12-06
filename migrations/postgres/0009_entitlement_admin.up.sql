-- The API still checks the authenticated Super Admin and writes audit records
-- in the same transaction. Role assignment remains read-only to runtime.
DO $$
DECLARE target_schema TEXT := current_schema();
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'marketstudio_runtime') THEN
        EXECUTE format('GRANT INSERT, UPDATE ON %I.user_feature_entitlements TO marketstudio_runtime', target_schema);
        EXECUTE format('CREATE POLICY feature_entitlements_runtime_insert ON %I.user_feature_entitlements FOR INSERT TO marketstudio_runtime WITH CHECK (true)', target_schema);
        EXECUTE format('CREATE POLICY feature_entitlements_runtime_update ON %I.user_feature_entitlements FOR UPDATE TO marketstudio_runtime USING (true) WITH CHECK (true)', target_schema);
    END IF;
END $$;

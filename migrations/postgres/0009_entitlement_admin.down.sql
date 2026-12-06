DO $$
DECLARE target_schema TEXT := current_schema();
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'marketstudio_runtime') THEN
        EXECUTE format('REVOKE INSERT, UPDATE ON %I.user_feature_entitlements FROM marketstudio_runtime', target_schema);
    END IF;
    EXECUTE format('DROP POLICY IF EXISTS feature_entitlements_runtime_insert ON %I.user_feature_entitlements', target_schema);
    EXECUTE format('DROP POLICY IF EXISTS feature_entitlements_runtime_update ON %I.user_feature_entitlements', target_schema);
END $$;

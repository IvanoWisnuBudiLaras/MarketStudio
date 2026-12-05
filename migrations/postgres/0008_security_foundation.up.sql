-- Existing identities remain ordinary users; promotion is always explicit.
CREATE TABLE user_security_roles (
    user_id TEXT PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
    global_role TEXT NOT NULL DEFAULT 'USER' CHECK (global_role IN ('USER', 'SUPER_ADMIN')),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX user_security_one_super_admin ON user_security_roles (global_role) WHERE global_role = 'SUPER_ADMIN';
INSERT INTO user_security_roles (user_id, global_role) SELECT user_id, 'USER' FROM users;

CREATE TABLE user_feature_entitlements (
    user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    feature_key TEXT NOT NULL CHECK (length(feature_key) BETWEEN 1 AND 120),
    enabled BOOLEAN NOT NULL DEFAULT FALSE,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, feature_key)
);

ALTER TABLE user_security_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_feature_entitlements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON user_security_roles, user_feature_entitlements FROM PUBLIC;
DO $$
DECLARE target_schema TEXT := current_schema();
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'marketstudio_runtime') THEN
        EXECUTE format('GRANT SELECT ON %I.user_security_roles, %I.user_feature_entitlements TO marketstudio_runtime', target_schema, target_schema);
        EXECUTE format('CREATE POLICY security_roles_runtime_read ON %I.user_security_roles FOR SELECT TO marketstudio_runtime USING (true)', target_schema);
        EXECUTE format('CREATE POLICY feature_entitlements_runtime_read ON %I.user_feature_entitlements FOR SELECT TO marketstudio_runtime USING (true)', target_schema);
    END IF;
END $$;

-- MarketStudio PostgreSQL Migration 0005
-- Auth identity tables (users, tax_identities, verification/reset tokens, rate limits)
-- and V3 workspace metadata tables (v3_worksheets, v3_workspace_profiles, v3_batch_expiry).

CREATE TABLE IF NOT EXISTS users (
    user_id TEXT PRIMARY KEY,
    full_name TEXT NOT NULL,
    email TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    is_email_verified SMALLINT NOT NULL DEFAULT 0 CHECK (is_email_verified IN (0, 1)),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_users_email ON users (email);

CREATE TABLE IF NOT EXISTS tax_identities (
    tax_identity_id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    npwp_masked TEXT NOT NULL,
    npwp_encrypted TEXT NOT NULL,
    npwp_digest TEXT NOT NULL,
    issuing_country TEXT NOT NULL DEFAULT 'ID',
    identity_type TEXT NOT NULL DEFAULT 'individual' CHECK (identity_type IN ('individual', 'corporate')),
    validation_status TEXT NOT NULL DEFAULT 'format_valid' CHECK (validation_status IN ('format_valid', 'verified', 'unverified')),
    created_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tax_identities_user ON tax_identities (user_id);
CREATE INDEX IF NOT EXISTS idx_tax_identities_digest ON tax_identities (npwp_digest);

CREATE TABLE IF NOT EXISTS email_verification_tokens (
    token TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    email TEXT NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    consumed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_email_verification_user ON email_verification_tokens (user_id, consumed_at);

CREATE TABLE IF NOT EXISTS password_reset_tokens (
    token TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NOT NULL,
    consumed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_password_reset_user ON password_reset_tokens (user_id, consumed_at);

CREATE TABLE IF NOT EXISTS auth_rate_limits (
    key TEXT PRIMARY KEY,
    attempt_count INTEGER NOT NULL DEFAULT 1,
    last_attempt_at TIMESTAMPTZ NOT NULL,
    blocked_until TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS v3_worksheets (
    workspace_id TEXT PRIMARY KEY REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
    cells_json TEXT NOT NULL,
    revision INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS v3_workspace_profiles (
    workspace_id TEXT PRIMARY KEY REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
    sector TEXT NOT NULL DEFAULT 'F&B / Perdagangan',
    business_model TEXT NOT NULL DEFAULT 'hybrid',
    has_production SMALLINT NOT NULL DEFAULT 0 CHECK (has_production IN (0, 1)),
    has_inventory SMALLINT NOT NULL DEFAULT 1 CHECK (has_inventory IN (0, 1)),
    has_raw_materials SMALLINT NOT NULL DEFAULT 0 CHECK (has_raw_materials IN (0, 1)),
    has_expiry SMALLINT NOT NULL DEFAULT 0 CHECK (has_expiry IN (0, 1)),
    updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS v3_batch_expiry (
    batch_id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS v3_pending_business_names (
    user_id TEXT PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
    business_name TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL
);

DO $$
DECLARE
    target_schema TEXT := current_schema();
    new_tables TEXT[] := ARRAY[
        'users',
        'tax_identities',
        'email_verification_tokens',
        'password_reset_tokens',
        'auth_rate_limits',
        'v3_worksheets',
        'v3_workspace_profiles',
        'v3_batch_expiry',
        'v3_pending_business_names'
    ];
    tbl TEXT;
BEGIN
    FOREACH tbl IN ARRAY new_tables LOOP
        EXECUTE format('ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY', target_schema, tbl);
        EXECUTE format('REVOKE ALL ON TABLE %I.%I FROM PUBLIC', target_schema, tbl);

        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
            EXECUTE format('REVOKE ALL ON TABLE %I.%I FROM anon', target_schema, tbl);
        END IF;

        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
            EXECUTE format('REVOKE ALL ON TABLE %I.%I FROM authenticated', target_schema, tbl);
        END IF;

        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
            EXECUTE format('REVOKE ALL ON TABLE %I.%I FROM service_role', target_schema, tbl);
            EXECUTE format(
                'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE %I.%I TO service_role',
                target_schema,
                tbl
            );
        END IF;
    END LOOP;
END
$$;

-- MarketStudio Native PostgreSQL Migration 0007
-- Ensure least-privilege DML grants and explicit RLS policies for separated native PG runtime role
-- (without requiring BYPASSRLS or SUPERUSER), and patch missing pricing_decisions grant from 0004.

DO $$
DECLARE
    target_schema TEXT := current_schema();
    domain_tables TEXT[] := ARRAY[
        'sessions',
        'workspaces',
        'workspace_memberships',
        'offerings',
        'purchases',
        'inventory_batches',
        'inventory_pools',
        'stock_movements',
        'sales',
        'sale_lines',
        'cash_movements',
        'idempotency_keys',
        'audit_events',
        'pricing_decisions',
        'users',
        'tax_identities',
        'email_verification_tokens',
        'password_reset_tokens',
        'auth_rate_limits',
        'v3_worksheets',
        'v3_workspace_profiles',
        'v3_batch_expiry',
        'v3_pending_business_names',
        'v3_workbooks'
    ];
    tbl TEXT;
BEGIN
    -- Patch pricing_decisions missing legacy service_role grant from 0004
    IF to_regclass(format('%I.pricing_decisions', target_schema)) IS NOT NULL THEN
        EXECUTE format('REVOKE ALL ON TABLE %I.pricing_decisions FROM PUBLIC', target_schema);
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
            EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE %I.pricing_decisions TO service_role', target_schema);
        END IF;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'marketstudio_runtime') THEN
        EXECUTE format('GRANT USAGE ON SCHEMA %I TO marketstudio_runtime', target_schema);

        FOREACH tbl IN ARRAY domain_tables LOOP
            IF to_regclass(format('%I.%I', target_schema, tbl)) IS NOT NULL THEN
                EXECUTE format('REVOKE ALL ON TABLE %I.%I FROM marketstudio_runtime', target_schema, tbl);
                EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE %I.%I TO marketstudio_runtime', target_schema, tbl);
                EXECUTE format('DROP POLICY IF EXISTS marketstudio_runtime_all ON %I.%I', target_schema, tbl);
                EXECUTE format(
                    'CREATE POLICY marketstudio_runtime_all ON %I.%I FOR ALL TO marketstudio_runtime USING (true) WITH CHECK (true)',
                    target_schema,
                    tbl
                );
            END IF;
        END LOOP;

        IF to_regclass(format('%I.schema_migrations', target_schema)) IS NOT NULL THEN
            EXECUTE format('REVOKE ALL ON TABLE %I.schema_migrations FROM marketstudio_runtime', target_schema);
            EXECUTE format('GRANT SELECT ON TABLE %I.schema_migrations TO marketstudio_runtime', target_schema);
            EXECUTE format('DROP POLICY IF EXISTS marketstudio_runtime_select ON %I.schema_migrations', target_schema);
            EXECUTE format(
                'CREATE POLICY marketstudio_runtime_select ON %I.schema_migrations FOR SELECT TO marketstudio_runtime USING (true)',
                target_schema
            );
        END IF;
    END IF;
END
$$;

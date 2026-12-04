-- Rollback Migration 0007: Remove native PG runtime role policies and grants added in 0007.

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
    FOREACH tbl IN ARRAY domain_tables LOOP
        IF to_regclass(format('%I.%I', target_schema, tbl)) IS NOT NULL THEN
            EXECUTE format('DROP POLICY IF EXISTS marketstudio_runtime_all ON %I.%I', target_schema, tbl);
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'marketstudio_runtime') THEN
                EXECUTE format('REVOKE ALL ON TABLE %I.%I FROM marketstudio_runtime', target_schema, tbl);
            END IF;
        END IF;
    END LOOP;

    IF to_regclass(format('%I.schema_migrations', target_schema)) IS NOT NULL THEN
        EXECUTE format('DROP POLICY IF EXISTS marketstudio_runtime_select ON %I.schema_migrations', target_schema);
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'marketstudio_runtime') THEN
            EXECUTE format('REVOKE ALL ON TABLE %I.schema_migrations FROM marketstudio_runtime', target_schema);
        END IF;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role')
       AND to_regclass(format('%I.pricing_decisions', target_schema)) IS NOT NULL THEN
        EXECUTE format('REVOKE ALL ON TABLE %I.pricing_decisions FROM service_role', target_schema);
    END IF;
END
$$;

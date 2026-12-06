DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM private_demo_accounts) THEN
        RAISE EXCEPTION 'Private demo accounts must be retired before removing their access restrictions';
    END IF;
END
$$;
DROP TABLE private_demo_accounts;
DROP INDEX sessions_demo_metadata_idx;
DROP INDEX sessions_demo_actor_idx;
ALTER TABLE sessions DROP COLUMN demo_session_id, DROP COLUMN demo_ip,
    DROP COLUMN demo_user_agent, DROP COLUMN demo_last_activity;

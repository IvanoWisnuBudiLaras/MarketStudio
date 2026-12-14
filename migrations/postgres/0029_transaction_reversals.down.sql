LOCK TABLE transaction_reversals IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM transaction_reversals) THEN
        RAISE EXCEPTION 'Preserve posted transaction reversals before schema rollback';
    END IF;
END
$$;
DROP TABLE transaction_reversals;

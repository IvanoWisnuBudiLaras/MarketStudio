DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM poster_dispatches) THEN
        RAISE EXCEPTION 'Reconcile outstanding poster dispatches before rolling back migration 0026';
    END IF;
END
$$;
DROP TABLE poster_dispatches;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM v3_workbooks WHERE workbook_id <> 'default' OR display_name <> 'Data Usaha') THEN
        RAISE EXCEPTION 'Back up named workbooks before rolling back migration 0027';
    END IF;
END
$$;
ALTER TABLE v3_workbooks
    DROP CONSTRAINT v3_workbooks_pkey,
    DROP COLUMN workbook_id,
    DROP COLUMN display_name,
    DROP COLUMN workbook_kind,
    ADD PRIMARY KEY (workspace_id);

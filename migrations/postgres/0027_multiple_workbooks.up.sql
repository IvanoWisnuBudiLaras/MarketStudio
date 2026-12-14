ALTER TABLE v3_workbooks
    ADD COLUMN workbook_id TEXT NOT NULL DEFAULT 'default',
    ADD COLUMN display_name TEXT NOT NULL DEFAULT 'Data Usaha',
    ADD COLUMN workbook_kind TEXT NOT NULL DEFAULT 'template' CHECK (workbook_kind IN ('template', 'custom')),
    DROP CONSTRAINT v3_workbooks_pkey,
    ADD PRIMARY KEY (workspace_id, workbook_id);

LOCK TABLE creative_assets IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM creative_assets WHERE photo_png IS NOT NULL) THEN
        RAISE EXCEPTION 'Preserve catalog photo snapshots before rolling back migration 0028';
    END IF;
END
$$;

ALTER TABLE creative_assets DROP COLUMN photo_png;

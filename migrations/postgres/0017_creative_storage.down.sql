-- Refuse rollback that would lose Creative data. Roll back application code independently.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM creative_assets) OR EXISTS (SELECT 1 FROM creative_image_attempts)
       OR EXISTS (SELECT 1 FROM poster_drafts) OR EXISTS (SELECT 1 FROM catalog_versions) THEN
        RAISE EXCEPTION 'Creative storage is in use; retain migration 0017';
    END IF;
END
$$;
DROP TABLE catalog_versions, poster_drafts, creative_image_attempts, creative_assets;
ALTER TABLE sessions DROP COLUMN admin_mfa_verified_at;

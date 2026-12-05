-- Preserve existing spreadsheet access and retain explicit denials.
INSERT INTO user_feature_entitlements (user_id, feature_key, enabled)
SELECT u.user_id, f.feature_key, TRUE
FROM users u CROSS JOIN (VALUES ('spreadsheet.read'), ('spreadsheet.write')) AS f(feature_key)
ON CONFLICT (user_id, feature_key) DO NOTHING;

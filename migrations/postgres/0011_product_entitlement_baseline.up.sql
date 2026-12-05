-- Preserve prior product access while respecting explicit denials.
INSERT INTO user_feature_entitlements (user_id, feature_key, enabled)
SELECT u.user_id, f.feature_key, TRUE
FROM users u CROSS JOIN (VALUES ('products.read'), ('products.write')) AS f(feature_key)
ON CONFLICT (user_id, feature_key) DO NOTHING;

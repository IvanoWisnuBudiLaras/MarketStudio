-- Preserve existing stock-mutation access and keep explicit denials.
INSERT INTO user_feature_entitlements (user_id, feature_key, enabled)
SELECT user_id, 'inventory.write', TRUE FROM users
ON CONFLICT (user_id, feature_key) DO NOTHING;

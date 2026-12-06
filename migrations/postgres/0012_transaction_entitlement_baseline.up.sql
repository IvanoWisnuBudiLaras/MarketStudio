-- Preserve existing transaction access without overwriting explicit decisions.
INSERT INTO user_feature_entitlements (user_id, feature_key, enabled)
SELECT user_id, 'transactions.create', TRUE FROM users
ON CONFLICT (user_id, feature_key) DO NOTHING;

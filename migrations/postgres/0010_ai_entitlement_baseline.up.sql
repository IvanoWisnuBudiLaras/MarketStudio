-- Preserve the previously available local AI capabilities for existing users.
-- Explicit decisions, including denials, are never overwritten. Public AI
-- remains subject to the independent public-mode security gate.
INSERT INTO user_feature_entitlements (user_id, feature_key, enabled)
SELECT u.user_id, f.feature_key, TRUE
FROM users u CROSS JOIN (VALUES ('creative.generate'), ('ai.chat'), ('ai.review'), ('ai.tools.execute')) AS f(feature_key)
ON CONFLICT (user_id, feature_key) DO NOTHING;

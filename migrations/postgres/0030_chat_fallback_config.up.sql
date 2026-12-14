ALTER TABLE ai_provider_configs DROP CONSTRAINT ai_provider_configs_service_check;
ALTER TABLE ai_provider_configs ADD CONSTRAINT ai_provider_configs_service_check
    CHECK (service IN ('message', 'generative', 'chat_fallback'));

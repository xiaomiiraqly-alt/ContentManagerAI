ALTER TABLE editorial_prompt_versions DROP CONSTRAINT editorial_prompt_versions_action_check;
ALTER TABLE editorial_prompt_versions ADD CONSTRAINT editorial_prompt_versions_action_check
  CHECK (action ~ '^[a-z][a-z0-9-]{0,63}$');
ALTER TABLE editorial_prompt_versions ADD COLUMN required_context text[] NOT NULL DEFAULT '{}';
ALTER TABLE editorial_prompt_versions ADD COLUMN result_sections text[] NOT NULL DEFAULT '{}';

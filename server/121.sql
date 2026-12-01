ALTER TABLE placement_edits ADD COLUMN disclosure_reason text;
ALTER TABLE ai_result_cache ADD COLUMN cached_at timestamptz NOT NULL DEFAULT now();
CREATE INDEX ai_cache_expiry ON ai_result_cache(cached_at);

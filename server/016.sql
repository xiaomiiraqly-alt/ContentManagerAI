CREATE TABLE ai_result_cache (
 org_id text NOT NULL REFERENCES organizations,
 actor_id uuid NOT NULL REFERENCES users,
 cache_key text NOT NULL,
 result jsonb NOT NULL,
 PRIMARY KEY(org_id,actor_id,cache_key)
);

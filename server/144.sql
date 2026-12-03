ALTER TABLE free_ai_providers
  ADD COLUMN shared boolean NOT NULL DEFAULT false,
  ADD COLUMN removed_at timestamptz;
UPDATE free_ai_providers SET shared=true;
ALTER TABLE free_ai_providers DROP CONSTRAINT free_ai_providers_org_id_kind_base_url_key_alias_key;
CREATE UNIQUE INDEX free_ai_active_provider_connection
  ON free_ai_providers(org_id,kind,base_url,key_alias) WHERE removed_at IS NULL;

CREATE TABLE ai_channel_routes (
  channel_id text NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  operation text NOT NULL CHECK (operation ~ '^[a-z][a-z0-9-]{0,63}$'),
  provider_id uuid NOT NULL REFERENCES free_ai_providers(id),
  model text NOT NULL CHECK (length(model) BETWEEN 1 AND 200),
  PRIMARY KEY(channel_id,operation)
);

CREATE INDEX ai_channel_routes_provider ON ai_channel_routes(provider_id);

-- Preserve unambiguous routing when organizations chose different connections.
WITH available AS (
  SELECT p.org_id,p.id AS provider_id,r.operation,r.model
  FROM free_ai_providers p JOIN free_ai_routes r ON r.provider_id=p.id
  WHERE p.enabled AND (p.local OR (p.free_confirmed AND r.free_confirmed AND r.allow_external))
), distinct_accounts AS (
  SELECT operation FROM available GROUP BY operation
  HAVING count(DISTINCT org_id)>1 AND count(DISTINCT (provider_id,model))>1
), unique_for_org AS (
  SELECT org_id,operation FROM available GROUP BY org_id,operation HAVING count(*)=1
)
INSERT INTO ai_channel_routes(channel_id,operation,provider_id,model)
SELECT c.id,a.operation,a.provider_id,a.model
FROM available a JOIN unique_for_org u USING(org_id,operation)
JOIN distinct_accounts d USING(operation)
JOIN channels c ON c.org_id=a.org_id;

ALTER TABLE feed_sources ADD COLUMN channel_id text REFERENCES channels ON DELETE SET NULL;
CREATE FUNCTION automation_for_channels(op text,org text,platforms jsonb,scenario text DEFAULT NULL)
RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT automation_allowed(op,org,NULL,scenario) AND NOT EXISTS(SELECT 1 FROM channels c
 WHERE c.org_id=org AND (coalesce(platforms,'[]'::jsonb) ? c.platform) AND NOT automation_allowed(op,org,c.id,scenario))
$$;

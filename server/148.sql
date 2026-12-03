ALTER TABLE free_ai_providers ADD COLUMN api_access jsonb;

CREATE FUNCTION clear_changed_provider_access() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW.kind, NEW.base_url, NEW.local, NEW.key_alias, NEW.removed_at)
     IS DISTINCT FROM ROW(OLD.kind, OLD.base_url, OLD.local, OLD.key_alias, OLD.removed_at) THEN
    NEW.api_access := NULL;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER clear_changed_provider_access BEFORE UPDATE ON free_ai_providers
  FOR EACH ROW EXECUTE FUNCTION clear_changed_provider_access();

CREATE TABLE intake_api_credentials (
  alias text PRIMARY KEY,
  revision integer NOT NULL CHECK (revision > 0),
  encrypted jsonb,
  webhook_url text
);

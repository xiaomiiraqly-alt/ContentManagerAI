ALTER TABLE deferred_editor_ai DROP CONSTRAINT deferred_editor_ai_state_check,
  ADD CHECK (state IN ('waiting','paused','running','done','failed','cancelled'));
DROP INDEX deferred_editor_ai_active;
CREATE UNIQUE INDEX deferred_editor_ai_active ON deferred_editor_ai(org_id,actor_id,request_hash)
  WHERE state IN ('waiting','running','paused');

CREATE TABLE deferred_job_events(
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  job_id uuid NOT NULL REFERENCES deferred_editor_ai ON DELETE CASCADE,
  state text NOT NULL,
  attempt integer NOT NULL,
  happened_at timestamptz NOT NULL
);
CREATE INDEX deferred_job_history ON deferred_job_events(job_id,id DESC);
INSERT INTO deferred_job_events(job_id,state,attempt,happened_at)
  SELECT id,state,attempts,updated_at FROM deferred_editor_ai;
CREATE FUNCTION record_deferred_job_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='INSERT' OR OLD.state IS DISTINCT FROM NEW.state OR OLD.attempts IS DISTINCT FROM NEW.attempts THEN
    INSERT INTO deferred_job_events(job_id,state,attempt,happened_at) VALUES(NEW.id,NEW.state,NEW.attempts,clock_timestamp());
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER record_deferred_job_event AFTER INSERT OR UPDATE OF state,attempts ON deferred_editor_ai
  FOR EACH ROW EXECUTE FUNCTION record_deferred_job_event();

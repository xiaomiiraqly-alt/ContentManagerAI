CREATE TABLE automation_switches (
  operation text NOT NULL CHECK(operation IN ('generation','monitoring','planning','batches','delivery')),
  scope_type text NOT NULL CHECK(scope_type IN ('global','organization','channel','scenario')),
  scope_id text NOT NULL, enabled boolean NOT NULL, revision integer NOT NULL DEFAULT 1,
  updated_by uuid NOT NULL REFERENCES users, updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(operation,scope_type,scope_id)
);
CREATE FUNCTION automation_allowed(op text,org text,channel text DEFAULT NULL,scenario text DEFAULT NULL)
RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT NOT EXISTS(SELECT 1 FROM automation_switches s WHERE operation=op AND NOT enabled AND
   (scope_type='global' OR (scope_type='organization' AND scope_id=org)
    OR (scope_type='channel' AND scope_id=channel) OR (scope_type='scenario' AND scope_id=scenario)))
$$;
ALTER TABLE deferred_editor_ai ADD COLUMN priority smallint NOT NULL DEFAULT 0 CHECK(priority BETWEEN -1 AND 1);
ALTER TABLE autonomous_plan_rules DROP CONSTRAINT autonomous_plan_rules_action_check;
ALTER TABLE autonomous_plan_rules ADD CHECK(action IN ('observe','schedule-drafts','event-drafts'));
CREATE TABLE autonomous_event_drafts (
  event_id uuid PRIMARY KEY REFERENCES production_events ON DELETE CASCADE,
  material_id uuid REFERENCES materials ON DELETE SET NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE process_step_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 run_id uuid NOT NULL REFERENCES editorial_process_runs ON DELETE CASCADE,
 step text NOT NULL, state text NOT NULL, happened_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX process_step_events_run ON process_step_events(run_id,id DESC);
CREATE FUNCTION capture_process_step_event() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE step_row record;
BEGIN
 FOR step_row IN SELECT key,value FROM jsonb_each(NEW.state) LOOP
   IF TG_OP='INSERT' OR OLD.state->step_row.key->>'status' IS DISTINCT FROM step_row.value->>'status' THEN
     INSERT INTO process_step_events(run_id,step,state) VALUES(NEW.id,step_row.key,step_row.value->>'status');
   END IF;
 END LOOP;
 RETURN NEW;
END $$;
CREATE TRIGGER process_step_event AFTER INSERT OR UPDATE OF state ON editorial_process_runs FOR EACH ROW EXECUTE FUNCTION capture_process_step_event();
CREATE TABLE process_native_outputs(
 run_id uuid NOT NULL REFERENCES editorial_process_runs ON DELETE CASCADE,
 step text NOT NULL, input_hash text NOT NULL, output_id uuid NOT NULL, PRIMARY KEY(run_id,step,input_hash)
);

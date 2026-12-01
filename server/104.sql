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
ALTER TABLE editorial_processes ADD COLUMN trigger_owner uuid REFERENCES users;
CREATE TABLE process_calendar_triggers(
 definition_id uuid NOT NULL REFERENCES editorial_processes ON DELETE CASCADE,
 material_id uuid NOT NULL REFERENCES materials ON DELETE CASCADE, day date NOT NULL,
 PRIMARY KEY(definition_id,material_id,day)
);
CREATE TABLE job_retention_rules(
 org_id text PRIMARY KEY REFERENCES organizations ON DELETE CASCADE,
 days integer NOT NULL CHECK(days BETWEEN 7 AND 730)
);
CREATE TABLE operations_job_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 org_id text NOT NULL REFERENCES organizations ON DELETE CASCADE,
 actor_id uuid REFERENCES users ON DELETE SET NULL, private boolean NOT NULL,
 kind text NOT NULL, job_id uuid NOT NULL, state text NOT NULL,
 happened_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX operations_job_events_org ON operations_job_events(org_id,id DESC);
CREATE FUNCTION capture_operations_job() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE org text; actor uuid; rowdata jsonb := to_jsonb(NEW); who text:=TG_ARGV[1]; owner_only boolean:=TG_ARGV[2]::boolean;
BEGIN
 IF TG_OP='UPDATE' AND NEW.state IS NOT DISTINCT FROM OLD.state AND rowdata->'on_hold' IS NOT DISTINCT FROM to_jsonb(OLD)->'on_hold'
   AND rowdata->'priority' IS NOT DISTINCT FROM to_jsonb(OLD)->'priority' THEN RETURN NEW; END IF;
 org:=rowdata->>'org_id'; actor:=(rowdata->>who)::uuid;
 IF org IS NULL AND rowdata ? 'asset_id' THEN SELECT a.org_id INTO org FROM assets a WHERE a.id=(rowdata->>'asset_id')::uuid; END IF;
 IF org IS NULL AND rowdata ? 'channel_id' THEN SELECT c.org_id INTO org FROM channels c WHERE c.id=rowdata->>'channel_id'; END IF;
 IF org IS NOT NULL THEN
   INSERT INTO operations_job_events(org_id,actor_id,private,kind,job_id,state)
     VALUES(org,actor,owner_only,TG_ARGV[0],coalesce((rowdata->>'id')::uuid,actor),
       CASE WHEN rowdata->>'on_hold'='true' THEN 'paused' ELSE NEW.state END);
 END IF;
 RETURN NEW;
END $$;
ALTER TABLE deferred_editor_ai ADD COLUMN on_hold boolean NOT NULL DEFAULT false;
DO $$
DECLARE spec text[];
BEGIN
 FOREACH spec SLICE 1 IN ARRAY ARRAY[
 ['deferred_editor_ai','ai','actor_id','true'],['archive_import_jobs','archive','actor_id','true'],
 ['asset_recognition_jobs','recognition','actor_id','false'],['photo_export_jobs','photo','requested_by','false'],
 ['video_exports','video','actor_id','false'],['local_image_jobs','image','actor_id','true'],
 ['knowledge_index_jobs','index','actor_id','true'],['channel_deliveries','delivery','requested_by','false']] LOOP
   IF spec[1]<>'deferred_editor_ai' THEN
     EXECUTE format('ALTER TABLE %I ADD COLUMN priority smallint NOT NULL DEFAULT 0 CHECK(priority BETWEEN -1 AND 1), ADD COLUMN on_hold boolean NOT NULL DEFAULT false',spec[1]);
   END IF;
   EXECUTE format('CREATE TRIGGER ops_job_event AFTER INSERT OR UPDATE OF state,priority,on_hold ON %I FOR EACH ROW EXECUTE FUNCTION capture_operations_job(%L,%L,%L)',spec[1],spec[2],spec[3],spec[4]);
 END LOOP;
END $$;
ALTER TABLE local_image_jobs DROP CONSTRAINT local_image_jobs_state_check, ADD CHECK(state IN ('queued','ready','failed','cancelled'));
ALTER TABLE video_exports DROP CONSTRAINT video_exports_state_check, ADD CHECK(state IN ('queued','ready','failed','cancelled'));
ALTER TABLE knowledge_index_jobs DROP CONSTRAINT knowledge_index_jobs_state_check, ADD CHECK(state IN ('waiting','running','done','failed','cancelled'));
CREATE TABLE channel_access_checks (
 channel_id text PRIMARY KEY REFERENCES channels ON DELETE CASCADE,
 target text NOT NULL, checked_by uuid NOT NULL REFERENCES users,
 checked_at timestamptz NOT NULL DEFAULT clock_timestamp(), detail text NOT NULL
);

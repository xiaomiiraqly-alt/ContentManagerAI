ALTER TABLE feed_sources ADD COLUMN poll_requested boolean NOT NULL DEFAULT false, ADD COLUMN on_hold boolean NOT NULL DEFAULT false,
  ADD COLUMN priority smallint NOT NULL DEFAULT 0 CHECK(priority BETWEEN -1 AND 1), ADD COLUMN poll_lease uuid,
  ADD COLUMN lease_until timestamptz, ADD COLUMN poll_state text NOT NULL DEFAULT 'waiting';
ALTER TABLE editorial_process_runs ADD COLUMN priority smallint NOT NULL DEFAULT 0 CHECK(priority BETWEEN -1 AND 1),
  ADD COLUMN cancelled boolean NOT NULL DEFAULT false;
CREATE FUNCTION capture_managed_job_event() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE kind text:=TG_ARGV[0]; status text;
BEGIN
 IF kind='monitor' THEN
   IF (to_jsonb(OLD)->>'poll_state') IS NOT DISTINCT FROM (to_jsonb(NEW)->>'poll_state') THEN RETURN NEW; END IF;
   status:=to_jsonb(NEW)->>'poll_state';
 ELSE
   IF NEW.cancelled THEN status:='cancelled'; ELSIF NEW.paused THEN status:='paused';
   ELSIF EXISTS(SELECT 1 FROM jsonb_each(NEW.state) s WHERE s.value->>'status'='failed') THEN status:='failed';
   ELSIF EXISTS(SELECT 1 FROM jsonb_each(NEW.state) s WHERE s.value->>'status' IN ('running','queued','deferred','pending','waiting')) THEN status:='running';
   ELSE status:='done'; END IF;
 END IF;
 INSERT INTO operations_job_events(org_id,private,kind,job_id,state) VALUES(NEW.org_id,false,kind,NEW.id,status);
 RETURN NEW;
END $$;
CREATE TRIGGER managed_feed_event AFTER UPDATE OF poll_state ON feed_sources FOR EACH ROW EXECUTE FUNCTION capture_managed_job_event('monitor');
CREATE TRIGGER managed_process_event AFTER INSERT OR UPDATE OF state,paused,cancelled ON editorial_process_runs FOR EACH ROW EXECUTE FUNCTION capture_managed_job_event('process');

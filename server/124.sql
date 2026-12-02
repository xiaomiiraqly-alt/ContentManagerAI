ALTER TABLE ecology_dates ADD COLUMN series_steps jsonb NOT NULL DEFAULT '[]';
CREATE TABLE ecology_series_issues (
 event_id uuid REFERENCES ecology_dates ON DELETE CASCADE,
 position integer NOT NULL,
 material_id uuid NOT NULL UNIQUE REFERENCES materials ON DELETE CASCADE,
 previous_id uuid REFERENCES materials ON DELETE SET NULL,
 PRIMARY KEY(event_id,position)
);
ALTER TABLE production_events ADD COLUMN organizer text NOT NULL DEFAULT '', ADD COLUMN attachment_ids jsonb NOT NULL DEFAULT '[]';
CREATE TABLE intake_merges (
 child_id uuid PRIMARY KEY REFERENCES materials ON DELETE CASCADE, canonical_id uuid NOT NULL REFERENCES materials,
 actor uuid NOT NULL REFERENCES users, created_at timestamptz NOT NULL DEFAULT now(),CHECK(child_id<>canonical_id)
);
CREATE TABLE production_fact_notices (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, material_id uuid REFERENCES materials ON DELETE CASCADE, old_claim text NOT NULL,
 revision integer NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), reviewed_at timestamptz, reviewed_by uuid REFERENCES users
);
CREATE FUNCTION notify_fact_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF new.content->>'sourceConflict' IS DISTINCT FROM old.content->>'sourceConflict' AND coalesce(new.content->>'sourceConflict','')<>'' THEN
  INSERT INTO production_fact_notices(material_id,old_claim,revision) VALUES(new.id,new.content->>'sourceConflict',new.revision);
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER production_fact_notifications AFTER UPDATE ON materials FOR EACH ROW EXECUTE FUNCTION notify_fact_change();

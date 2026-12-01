ALTER TABLE production_events ADD COLUMN proposal jsonb NOT NULL DEFAULT '{}';
CREATE TABLE intake_evidence (
 material_id uuid NOT NULL REFERENCES materials ON DELETE CASCADE, origin text NOT NULL,
 label text NOT NULL, excerpt text NOT NULL, captured_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(material_id,origin)
);
CREATE TABLE organization_approval_paths (
 org_id text NOT NULL REFERENCES organizations, name text NOT NULL, steps jsonb NOT NULL,
 revision integer NOT NULL DEFAULT 1, PRIMARY KEY(org_id,name)
);
CREATE TABLE material_approval_steps (
 material_id uuid REFERENCES materials ON DELETE CASCADE, ordinal integer NOT NULL,title text NOT NULL,
 assigned uuid NOT NULL REFERENCES users, approved_by uuid REFERENCES users, approved_at timestamptz,
 PRIMARY KEY(material_id,ordinal)
);

CREATE FUNCTION enforce_assigned_approval_path() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF new.content->>'status'='ready' AND old.content->>'status' IS DISTINCT FROM 'ready'
   AND EXISTS(SELECT 1 FROM material_approval_steps WHERE material_id=new.id AND approved_by IS NULL) THEN
   RAISE EXCEPTION 'Маршрут согласования не завершён' USING ERRCODE='23514';
 END IF;
 IF (new.title,new.body,new.content->'versions',new.content->'channelFiles',new.content->'facts',new.content->'sources',new.content->>'sourceConflict')
 IS DISTINCT FROM (old.title,old.body,old.content->'versions',old.content->'channelFiles',old.content->'facts',old.content->'sources',old.content->>'sourceConflict') THEN
   UPDATE material_approval_steps SET approved_by=NULL,approved_at=NULL WHERE material_id=new.id;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER check_assigned_approval_path BEFORE UPDATE ON materials FOR EACH ROW EXECUTE FUNCTION enforce_assigned_approval_path();
ALTER TABLE ecology_dates ADD COLUMN revision integer NOT NULL DEFAULT 1;

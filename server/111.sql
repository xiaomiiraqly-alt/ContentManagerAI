ALTER TABLE assets ADD COLUMN data_class text NOT NULL DEFAULT 'internal' CHECK(data_class IN ('public','internal','restricted'));
ALTER TABLE assets ADD COLUMN sensitivity_flags text[] NOT NULL DEFAULT '{}';
ALTER TABLE assets ADD COLUMN policy_revision integer NOT NULL DEFAULT 1;
CREATE TABLE disclosure_decisions (
  material_id uuid NOT NULL REFERENCES materials ON DELETE CASCADE,
  digest text NOT NULL, approved_by uuid NOT NULL REFERENCES users,
  reason text NOT NULL, decided_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(material_id,digest)
);
ALTER TABLE security_events ADD COLUMN details jsonb;
CREATE FUNCTION record_access_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE member uuid; org text; prior text; subsequent text;
BEGIN
  IF TG_OP <> 'INSERT' THEN member := OLD.user_id; org := OLD.org_id; prior := OLD.role; END IF;
  IF TG_OP <> 'DELETE' THEN member := NEW.user_id; org := NEW.org_id; subsequent := NEW.role; END IF;
  IF prior IS DISTINCT FROM subsequent THEN
    INSERT INTO security_events(request_id,actor,org_id,action,resource,http_status,details)
    VALUES(coalesce(nullif(current_setting('cm.request_id',true),''),'database'),
      nullif(current_setting('cm.actor',true),'')::uuid,org,'membership.'||lower(TG_OP),member::text,200,
      jsonb_build_object('previousRole',prior,'role',subsequent));
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER membership_audit AFTER INSERT OR UPDATE OF role OR DELETE ON memberships FOR EACH ROW EXECUTE FUNCTION record_access_change();
CREATE INDEX materials_window ON materials(org_id,planned_on,id);
CREATE INDEX materials_undated_window ON materials(org_id,id) WHERE planned_on IS NULL;

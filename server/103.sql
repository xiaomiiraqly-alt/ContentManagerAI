CREATE TABLE report_template_versions (
  org_id text NOT NULL REFERENCES organizations, audience text NOT NULL CHECK(audience IN ('management','ministry','press')),
  version integer NOT NULL CHECK(version>0), title text NOT NULL, sections jsonb NOT NULL,
  updated_by uuid NOT NULL REFERENCES users, updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(org_id,audience,version)
);
CREATE TABLE material_phase_events (
  material_id uuid NOT NULL REFERENCES materials ON DELETE CASCADE,
  transition_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  phase text NOT NULL, occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX material_phase_lookup ON material_phase_events(material_id,occurred_at,transition_id);
CREATE FUNCTION record_material_phase() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='INSERT' OR OLD.content->>'status' IS DISTINCT FROM NEW.content->>'status' THEN
   INSERT INTO material_phase_events(material_id,phase) VALUES(NEW.id,coalesce(NEW.content->>'status','draft'));
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER record_phase AFTER INSERT OR UPDATE OF content ON materials FOR EACH ROW EXECUTE FUNCTION record_material_phase();
CREATE TABLE placement_operations (
  id uuid PRIMARY KEY, material_id uuid NOT NULL, revision integer NOT NULL,
  channel_id text NOT NULL REFERENCES channels, kind text NOT NULL CHECK(kind IN ('withdraw','media','correction','compare')),
  state text NOT NULL CHECK(state IN ('manual','pending','unknown','rejected','confirmed','matching','different','unavailable')),
  note text NOT NULL, actor_id uuid NOT NULL REFERENCES users, created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz, resolved_by uuid REFERENCES users, resolution text,
  correction_id uuid REFERENCES materials ON DELETE RESTRICT,
  FOREIGN KEY(material_id,revision) REFERENCES material_approvals
);
CREATE UNIQUE INDEX one_withdrawal ON placement_operations(material_id,revision,channel_id) WHERE kind='withdraw' AND state IN ('manual','pending','unknown','confirmed');
ALTER TABLE channel_deliveries ADD COLUMN media_digest text;
ALTER TABLE placement_operations ALTER COLUMN actor_id DROP NOT NULL;
ALTER TABLE placement_operations ADD CHECK(actor_id IS NOT NULL OR kind='compare');
ALTER TABLE placement_operations ADD COLUMN replacement_revision integer;

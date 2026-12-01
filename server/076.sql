CREATE TABLE production_events (
  id uuid PRIMARY KEY,
  org_id text NOT NULL REFERENCES organizations,
  title text NOT NULL, description text NOT NULL DEFAULT '',
  event_date date, valid_until date,
  revision integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL REFERENCES users,
  last_mutation uuid NOT NULL,
  mutation_hash text NOT NULL,
  CHECK (valid_until IS NULL OR event_date IS NULL OR valid_until >= event_date)
);
CREATE INDEX production_events_by_org ON production_events(org_id, updated_at DESC, id);

CREATE TABLE production_event_materials (
  event_id uuid NOT NULL REFERENCES production_events ON DELETE CASCADE,
  material_id uuid NOT NULL REFERENCES materials ON DELETE CASCADE,
  PRIMARY KEY (event_id, material_id)
);
CREATE INDEX production_events_for_material ON production_event_materials(material_id);

CREATE TABLE production_event_facts (
  event_id uuid NOT NULL REFERENCES production_events ON DELETE CASCADE,
  id uuid NOT NULL,
  ordinal integer NOT NULL,
  claim text NOT NULL,
  kind text NOT NULL CHECK(kind IN ('statement','quantity','quote')),
  source_url text NOT NULL, source_date date, excerpt text NOT NULL, valid_until date,
  state text NOT NULL CHECK(state IN ('unconfirmed','confirmed','disputed','outdated')),
  checked_by uuid REFERENCES users, checked_at timestamptz,
  PRIMARY KEY (event_id, id),
  CHECK ((state='confirmed') = (checked_by IS NOT NULL AND checked_at IS NOT NULL))
);
CREATE TABLE production_fact_materials (
  event_id uuid NOT NULL, fact_id uuid NOT NULL, material_id uuid NOT NULL,
  PRIMARY KEY (event_id, fact_id, material_id),
  FOREIGN KEY (event_id, fact_id) REFERENCES production_event_facts(event_id,id) ON DELETE CASCADE,
  FOREIGN KEY (event_id, material_id) REFERENCES production_event_materials(event_id,material_id) ON DELETE CASCADE
);

CREATE TABLE intake_tracking (
  material_id uuid PRIMARY KEY REFERENCES materials ON DELETE CASCADE,
  status text NOT NULL CHECK(status IN ('new','processing','waiting','processed')),
  requested_details text NOT NULL DEFAULT '',
  assignee uuid REFERENCES users, revision integer NOT NULL DEFAULT 1,
  updated_by uuid NOT NULL REFERENCES users, updated_at timestamptz NOT NULL DEFAULT now()
);

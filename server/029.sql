CREATE TABLE planning_batches (
  id uuid PRIMARY KEY,
  org_id text NOT NULL REFERENCES organizations,
  author uuid NOT NULL REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now(),
  first_day date NOT NULL,
  last_day date NOT NULL,
  created_count integer NOT NULL DEFAULT 0,
  undone_at timestamptz,
  removed_count integer NOT NULL DEFAULT 0,
  kept_count integer NOT NULL DEFAULT 0
);
ALTER TABLE materials ADD COLUMN planning_batch_id uuid REFERENCES planning_batches;
CREATE INDEX materials_planning_batch ON materials(planning_batch_id) WHERE planning_batch_id IS NOT NULL;
CREATE INDEX planning_batches_org_created ON planning_batches(org_id,created_at DESC);

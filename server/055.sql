CREATE TABLE editorial_process_batches (
  id uuid PRIMARY KEY,
  org_id text NOT NULL REFERENCES organizations,
  name text NOT NULL,
  definition_id uuid NOT NULL,
  definition_revision integer NOT NULL CHECK(definition_revision>0),
  selection jsonb NOT NULL,
  token_limit bigint CHECK(token_limit>=0),
  created_by uuid NOT NULL REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now(),
  cancelled boolean NOT NULL DEFAULT false,
  revision integer NOT NULL DEFAULT 1,
  last_action text CHECK(last_action IN ('cancel','retry')),
  UNIQUE(id,org_id),
  FOREIGN KEY(definition_id,org_id) REFERENCES editorial_processes(id,org_id)
);
CREATE INDEX process_batches_org_created ON editorial_process_batches(org_id,created_at DESC,id);

ALTER TABLE editorial_process_runs
  ADD COLUMN batch_id uuid,
  ADD COLUMN batch_position integer,
  ADD COLUMN source_material_id uuid REFERENCES materials ON DELETE SET NULL,
  ADD COLUMN source_revision integer,
  ADD COLUMN source_snapshot jsonb,
  ADD CONSTRAINT process_run_batch_org_fk FOREIGN KEY(batch_id,org_id) REFERENCES editorial_process_batches(id,org_id),
  ADD CHECK((batch_id IS NULL AND batch_position IS NULL AND source_revision IS NULL AND source_snapshot IS NULL)
    OR (batch_id IS NOT NULL AND batch_position IS NOT NULL AND batch_position>=0
        AND source_revision IS NOT NULL AND source_revision>0 AND source_snapshot IS NOT NULL)),
  ADD UNIQUE(batch_id,batch_position);
ALTER TABLE ai_operations
  ADD COLUMN process_run_id uuid REFERENCES editorial_process_runs(id),
  ADD COLUMN process_step_id text,
  ADD CHECK((process_run_id IS NULL)=(process_step_id IS NULL));
CREATE INDEX ai_operations_process_run ON ai_operations(process_run_id) WHERE process_run_id IS NOT NULL;

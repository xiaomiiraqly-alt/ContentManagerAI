CREATE TABLE process_batch_drafts (
  run_id uuid NOT NULL REFERENCES editorial_process_runs,
  step_id text NOT NULL,
  result_hash text NOT NULL,
  material_id uuid UNIQUE REFERENCES materials ON DELETE SET NULL,
  created_by uuid NOT NULL REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(run_id,step_id,result_hash)
);

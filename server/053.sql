CREATE TABLE editorial_processes (
  id uuid PRIMARY KEY,
  org_id text NOT NULL REFERENCES organizations,
  blueprint jsonb NOT NULL,
  revision integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(id,org_id)
);
CREATE TABLE editorial_process_runs (
  id uuid PRIMARY KEY,
  org_id text NOT NULL,
  definition_id uuid NOT NULL,
  definition_revision integer NOT NULL,
  blueprint jsonb NOT NULL,
  initial_input text NOT NULL,
  input text NOT NULL,
  state jsonb NOT NULL,
  paused boolean NOT NULL DEFAULT false,
  revision integer NOT NULL DEFAULT 1,
  created_by uuid NOT NULL REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(definition_id,org_id) REFERENCES editorial_processes(id,org_id)
);
CREATE INDEX process_runs_org_created ON editorial_process_runs(org_id,created_at DESC,id);

CREATE TABLE editorial_process_input_history (
  run_id uuid NOT NULL REFERENCES editorial_process_runs,
  revision integer NOT NULL,
  input text NOT NULL,
  steps jsonb NOT NULL,
  changed_by uuid NOT NULL REFERENCES users,
  changed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(run_id,revision)
);

CREATE TABLE ai_operations (
  id uuid PRIMARY KEY,
  org_id text NOT NULL REFERENCES organizations,
  actor_id uuid NOT NULL REFERENCES users,
  action text NOT NULL,
  model text,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  response_status integer,
  tokens bigint CHECK (tokens >= 0)
);
CREATE INDEX ai_operations_history ON ai_operations(org_id,started_at DESC);

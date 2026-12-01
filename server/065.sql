CREATE TABLE deferred_editor_ai (
  id uuid PRIMARY KEY,
  org_id text NOT NULL REFERENCES organizations,
  actor_id uuid NOT NULL REFERENCES users,
  request_hash text NOT NULL,
  payload jsonb NOT NULL,
  state text NOT NULL CHECK(state IN ('waiting','running','done','failed','cancelled')),
  attempts integer NOT NULL DEFAULT 0,
  next_at timestamptz NOT NULL DEFAULT now(),
  lease uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  result jsonb,
  detail text
);
CREATE UNIQUE INDEX deferred_editor_ai_active ON deferred_editor_ai(org_id,actor_id,request_hash) WHERE state IN ('waiting','running');
CREATE INDEX deferred_editor_ai_due ON deferred_editor_ai(next_at,id) WHERE state IN ('waiting','running');

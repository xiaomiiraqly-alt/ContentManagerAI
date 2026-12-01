CREATE TABLE knowledge_index_jobs (
  org_id text NOT NULL REFERENCES organizations ON DELETE CASCADE,
  actor_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  state text NOT NULL DEFAULT 'waiting' CHECK(state IN ('waiting','running','done','failed')),
  next_at timestamptz NOT NULL DEFAULT now(),
  lease uuid,
  generation bigint NOT NULL DEFAULT 1,
  failures integer NOT NULL DEFAULT 0,
  detail text,
  PRIMARY KEY(org_id,actor_id),
  CHECK((state='running')=(lease IS NOT NULL))
);
CREATE INDEX knowledge_index_jobs_due ON knowledge_index_jobs(next_at,org_id,actor_id) WHERE state IN ('waiting','running');

CREATE TABLE archive_import_jobs (
  id uuid PRIMARY KEY,
  org_id text NOT NULL REFERENCES organizations,
  actor_id uuid NOT NULL REFERENCES users,
  channel_id text NOT NULL REFERENCES channels,
  file_name text NOT NULL,
  request_hash text NOT NULL,
  total integer NOT NULL CHECK(total BETWEEN 1 AND 10000),
  processed integer NOT NULL DEFAULT 0 CHECK(processed BETWEEN 0 AND total),
  added integer NOT NULL DEFAULT 0 CHECK(added BETWEEN 0 AND processed),
  state text NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','running','done','failed','cancelled')),
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX archive_import_queue ON archive_import_jobs(updated_at,id) WHERE state IN ('queued','running');
CREATE INDEX archive_import_owners ON archive_import_jobs(org_id,actor_id,created_at DESC);
CREATE TABLE archive_import_parts (
  job_id uuid NOT NULL REFERENCES archive_import_jobs ON DELETE CASCADE,
  start_at integer NOT NULL CHECK(start_at>=0),
  items jsonb NOT NULL CHECK(jsonb_typeof(items)='array' AND jsonb_array_length(items) BETWEEN 1 AND 100),
  PRIMARY KEY(job_id,start_at)
);

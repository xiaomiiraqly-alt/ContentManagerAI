CREATE TABLE photo_export_jobs (
  id uuid PRIMARY KEY,
  asset_id uuid NOT NULL REFERENCES assets ON DELETE CASCADE,
  source_hash text NOT NULL,
  settings jsonb NOT NULL,
  renderer_version integer NOT NULL DEFAULT 1,
  requested_by uuid NOT NULL REFERENCES users,
  state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','running','ready','failed','cancelled')),
  variant_id uuid REFERENCES asset_photo_variants,
  error text,
  run_token uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((state='running')=(run_token IS NOT NULL)),
  CHECK ((state='ready')=(variant_id IS NOT NULL)),
  UNIQUE(asset_id,source_hash,settings,renderer_version)
);
CREATE INDEX photo_exports_pending ON photo_export_jobs(updated_at,id) WHERE state IN ('queued','running');

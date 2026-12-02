ALTER TABLE assets ADD COLUMN origin text NOT NULL DEFAULT 'unspecified' CHECK(origin IN ('unspecified','external','generated','documentary'));
ALTER TABLE assets ADD COLUMN source_asset_id uuid REFERENCES assets(id) ON DELETE SET NULL;
CREATE TABLE local_image_jobs (
 id uuid PRIMARY KEY, org_id text NOT NULL REFERENCES organizations(id), actor_id uuid NOT NULL REFERENCES users(id),
 prompt text NOT NULL, state text NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','ready','failed')),
 asset_id uuid REFERENCES assets(id), error text, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX local_image_jobs_pending ON local_image_jobs(created_at) WHERE state='queued';
ALTER TABLE assets ADD COLUMN origin_confirmed_by uuid REFERENCES users(id);
ALTER TABLE assets ADD COLUMN visual_composite boolean NOT NULL DEFAULT false;
CREATE TABLE visual_asset_sources (
  asset_id uuid NOT NULL REFERENCES assets ON DELETE CASCADE,
  source_id uuid NOT NULL REFERENCES assets,
  PRIMARY KEY(asset_id,source_id)
);
CREATE TABLE imported_image_references (
  org_id text NOT NULL REFERENCES organizations,
  reference_hash text NOT NULL,
  image_url text NOT NULL,
  asset_id uuid NOT NULL UNIQUE REFERENCES assets ON DELETE CASCADE,
  PRIMARY KEY(org_id,reference_hash)
);

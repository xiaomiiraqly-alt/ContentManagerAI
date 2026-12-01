ALTER TABLE assets ADD COLUMN origin text NOT NULL DEFAULT 'unspecified' CHECK(origin IN ('unspecified','external','generated','documentary'));
ALTER TABLE assets ADD COLUMN source_asset_id uuid REFERENCES assets(id) ON DELETE SET NULL;
CREATE TABLE local_image_jobs (
 id uuid PRIMARY KEY, org_id text NOT NULL REFERENCES organizations(id), actor_id uuid NOT NULL REFERENCES users(id),
 prompt text NOT NULL, state text NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','ready','failed')),
 asset_id uuid REFERENCES assets(id), error text, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX local_image_jobs_pending ON local_image_jobs(created_at) WHERE state='queued';
ALTER TABLE assets ADD COLUMN origin_confirmed_by uuid REFERENCES users(id);

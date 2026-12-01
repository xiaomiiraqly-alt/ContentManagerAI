CREATE TABLE asset_recognition_jobs (
 id uuid PRIMARY KEY,
 asset_id uuid NOT NULL REFERENCES assets ON DELETE CASCADE,
 actor_id uuid NOT NULL REFERENCES users,
 source_hash text NOT NULL,
 kind text NOT NULL CHECK (kind IN ('ocr','transcript')),
 state text NOT NULL CHECK (state IN ('queued','running','done','failed','cancelled')),
 attempts int NOT NULL DEFAULT 0,
 next_at timestamptz NOT NULL DEFAULT now(),
 lease uuid,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 detail text,
 UNIQUE(asset_id,source_hash,kind),
 CHECK((state='running')=(lease IS NOT NULL))
);
CREATE INDEX asset_recognition_due ON asset_recognition_jobs(next_at,id) WHERE state IN ('queued','running');

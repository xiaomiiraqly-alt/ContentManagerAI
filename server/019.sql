CREATE TABLE asset_transcripts(asset_id uuid PRIMARY KEY REFERENCES assets ON DELETE CASCADE, source_hash text NOT NULL, transcript text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());

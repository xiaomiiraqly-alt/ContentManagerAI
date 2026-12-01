CREATE TABLE asset_photo_credits (
  asset_id uuid PRIMARY KEY REFERENCES assets ON DELETE CASCADE,
  source_hash text NOT NULL,
  adapter_version integer NOT NULL,
  metadata jsonb NOT NULL,
  extracted_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

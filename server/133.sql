ALTER TABLE editorial_prompt_versions ADD COLUMN result_schema jsonb;
CREATE TABLE asset_perceptual_hashes(asset_id uuid PRIMARY KEY REFERENCES assets ON DELETE CASCADE, source_hash text NOT NULL, dhash text NOT NULL);

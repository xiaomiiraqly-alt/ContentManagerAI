CREATE TABLE asset_ocr(asset_id uuid PRIMARY KEY REFERENCES assets ON DELETE CASCADE, source_hash text NOT NULL, recognized_text text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());

-- A server-side download reserves space before its content hash is known.
ALTER TABLE asset_uploads ALTER COLUMN sha256 DROP NOT NULL;
ALTER TABLE asset_uploads ADD CHECK (sha256 IS NOT NULL OR (received=0 AND NOT completed));

CREATE TABLE yandex_disk_sources (
  id uuid PRIMARY KEY,
  org_id text NOT NULL REFERENCES organizations ON DELETE CASCADE,
  public_url text NOT NULL,
  name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('file','dir')),
  UNIQUE (org_id, public_url)
);

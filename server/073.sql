CREATE TABLE asset_uploads (
  id uuid PRIMARY KEY,
  org_id text NOT NULL REFERENCES organizations,
  actor_id uuid NOT NULL REFERENCES users,
  name text NOT NULL,
  bytes integer NOT NULL CHECK(bytes > 0 AND bytes <= 524288000),
  sha256 text NOT NULL CHECK(sha256 ~ '^[0-9a-f]{64}$'),
  received integer NOT NULL DEFAULT 0 CHECK(received BETWEEN 0 AND bytes),
  completed boolean NOT NULL DEFAULT false,
  expires_at timestamptz NOT NULL DEFAULT now() + interval '24 hours',
  UNIQUE(actor_id, org_id, name, bytes, sha256)
);
CREATE INDEX asset_uploads_expiry ON asset_uploads(expires_at);

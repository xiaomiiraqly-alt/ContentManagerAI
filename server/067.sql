CREATE TABLE asset_rights_versions (
  asset_id uuid NOT NULL REFERENCES assets ON DELETE CASCADE,
  revision integer NOT NULL CHECK (revision>0),
  author text NOT NULL,
  source text NOT NULL,
  source_date date,
  terms text NOT NULL,
  verified boolean NOT NULL,
  updated_by uuid NOT NULL REFERENCES users,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(asset_id,revision),
  CHECK (NOT verified OR (length(trim(author))>0 AND length(trim(source))>0 AND length(trim(terms))>0))
);

CREATE TABLE source_page_contents (
  org_id text NOT NULL REFERENCES organizations,
  hash text NOT NULL,
  raw bytea NOT NULL,
  text_hash text NOT NULL,
  media_type text NOT NULL,
  title text NOT NULL,
  body text NOT NULL,
  PRIMARY KEY(org_id,hash)
);
CREATE TABLE source_page_snapshots (
  id uuid PRIMARY KEY,
  org_id text NOT NULL REFERENCES organizations,
  url text NOT NULL,
  hash text NOT NULL,
  previous_id uuid REFERENCES source_page_snapshots,
  fetched_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  fetched_by uuid NOT NULL REFERENCES users,
  FOREIGN KEY(org_id,hash) REFERENCES source_page_contents
);
CREATE INDEX source_page_latest ON source_page_snapshots(org_id,url,fetched_at DESC,id);

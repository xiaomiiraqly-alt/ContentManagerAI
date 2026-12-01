CREATE TABLE feed_sources(
  id uuid PRIMARY KEY,
  org_id text NOT NULL REFERENCES organizations,
  url text NOT NULL,
  title text NOT NULL,
  group_name text NOT NULL DEFAULT '',
  enabled boolean NOT NULL DEFAULT true,
  revision integer NOT NULL DEFAULT 1,
  UNIQUE(org_id,url)
);
CREATE TABLE feed_candidates(
  id uuid PRIMARY KEY,
  org_id text NOT NULL REFERENCES organizations,
  feed_url text NOT NULL,
  entry_key text NOT NULL,
  article_url text NOT NULL,
  title text NOT NULL,
  published_at timestamptz,
  discovered_at timestamptz NOT NULL DEFAULT now(),
  imported_by uuid NOT NULL REFERENCES users,
  reviewed_by uuid REFERENCES users,
  reviewed_at timestamptz,
  decision text NOT NULL DEFAULT 'pending' CHECK(decision IN ('pending','accepted','dismissed')),
  material_id uuid REFERENCES materials ON DELETE SET NULL,
  UNIQUE(org_id,feed_url,entry_key),
  FOREIGN KEY(org_id,feed_url) REFERENCES feed_sources(org_id,url),
  UNIQUE(org_id,article_url)
);
CREATE INDEX feed_candidate_queue ON feed_candidates(org_id,decision,discovered_at DESC,id);

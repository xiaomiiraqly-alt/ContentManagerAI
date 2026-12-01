CREATE TABLE editorial_rubrics (
  id uuid PRIMARY KEY,
  org_id text NOT NULL REFERENCES organizations,
  source_name text NOT NULL,
  name text NOT NULL,
  signature text NOT NULL,
  UNIQUE(org_id,name)
);

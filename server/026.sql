CREATE TABLE content_matrices (
  org_id text NOT NULL REFERENCES organizations,
  scope text NOT NULL,
  groups jsonb NOT NULL,
  revision integer NOT NULL DEFAULT 1,
  PRIMARY KEY(org_id,scope)
);

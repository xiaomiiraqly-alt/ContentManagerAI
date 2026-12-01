CREATE TABLE cover_templates (
  org_id text NOT NULL REFERENCES organizations(id),
  name text NOT NULL,
  settings jsonb NOT NULL,
  revision integer NOT NULL DEFAULT 1,
  PRIMARY KEY (org_id, name)
);

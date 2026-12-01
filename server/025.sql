CREATE TABLE ecology_dates (
  id uuid PRIMARY KEY,
  org_id text NOT NULL REFERENCES organizations(id),
  title text NOT NULL,
  event_date date NOT NULL,
  lead_days integer NOT NULL CHECK (lead_days BETWEEN 0 AND 365),
  source_url text NOT NULL,
  source_excerpt text NOT NULL,
  source_date date NOT NULL,
  material_id uuid REFERENCES materials(id) ON DELETE SET NULL
);
CREATE INDEX ecology_dates_org_date ON ecology_dates(org_id,event_date);

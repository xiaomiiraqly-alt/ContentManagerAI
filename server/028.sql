CREATE TABLE planning_reserves (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL,
  platform text NOT NULL,
  day date NOT NULL,
  UNIQUE(org_id,platform,day),
  FOREIGN KEY(org_id,platform) REFERENCES channels(org_id,platform)
);

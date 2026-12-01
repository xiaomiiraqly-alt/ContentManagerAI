CREATE TABLE interagency_rules (
  id uuid PRIMARY KEY,
  source_org text NOT NULL REFERENCES organizations,
  target_org text NOT NULL REFERENCES organizations,
  owner_id uuid NOT NULL REFERENCES users,
  enabled boolean NOT NULL,
  enabled_since timestamptz NOT NULL DEFAULT now(),
  settings jsonb NOT NULL,
  revision integer NOT NULL DEFAULT 1,
  CHECK(source_org<>target_org),
  UNIQUE(source_org,target_org)
);
CREATE TABLE interagency_rule_history (
  rule_id uuid REFERENCES interagency_rules NOT NULL,
  material_id uuid NOT NULL,
  source_revision integer NOT NULL,
  title text NOT NULL,
  outcome text NOT NULL CHECK(outcome IN ('offered','skipped')),
  detail text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(rule_id,material_id,source_revision)
);

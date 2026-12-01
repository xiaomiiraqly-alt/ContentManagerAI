CREATE TABLE autonomous_plan_rules (
  org_id text PRIMARY KEY REFERENCES organizations,
  owner_id uuid NOT NULL REFERENCES users,
  enabled boolean NOT NULL,
  interval_hours integer NOT NULL CHECK (interval_hours BETWEEN 1 AND 168),
  horizon_days integer NOT NULL CHECK (horizon_days BETWEEN 1 AND 31),
  daily_target integer NOT NULL CHECK (daily_target BETWEEN 1 AND 20),
  action text NOT NULL CHECK (action IN ('observe','schedule-drafts')),
  revision integer NOT NULL DEFAULT 1,
  last_run_at timestamptz
);
CREATE TABLE autonomous_plan_runs (
  id uuid PRIMARY KEY,
  org_id text NOT NULL REFERENCES autonomous_plan_rules,
  started_at timestamptz NOT NULL DEFAULT now(),
  requested_by uuid NOT NULL REFERENCES users,
  rule_revision integer NOT NULL,
  trigger text NOT NULL CHECK (trigger IN ('manual','timer')),
  action text NOT NULL,
  status text NOT NULL CHECK (status IN ('done','skipped')),
  reason text NOT NULL,
  days jsonb NOT NULL
);
CREATE INDEX autonomous_plan_history ON autonomous_plan_runs(org_id,started_at DESC,id);

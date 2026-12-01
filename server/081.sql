CREATE TABLE editorial_prompt_versions (
  org_id text NOT NULL REFERENCES organizations,
  action text NOT NULL CHECK (action IN ('generate','adapt','revise','review','hashtags','feed-topics')),
  revision integer NOT NULL CHECK (revision > 0),
  instruction text NOT NULL CHECK (length(instruction) BETWEEN 1 AND 4000),
  approved_by uuid NOT NULL REFERENCES users,
  approved_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id,action,revision)
);
ALTER TABLE ai_operations ADD COLUMN prompt_revision integer
  CHECK (prompt_revision >= 0);
ALTER TABLE ai_editorial_rules ADD COLUMN correction jsonb;

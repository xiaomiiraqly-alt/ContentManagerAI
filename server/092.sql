ALTER TABLE channel_deliveries
  ADD COLUMN dispatch_at timestamptz,
  ADD COLUMN after_channel text REFERENCES channels,
  ADD COLUMN expires_at timestamptz,
  ADD COLUMN overdue_action text NOT NULL DEFAULT 'review' CHECK(overdue_action IN ('review','skip','send')),
  ADD COLUMN next_attempt_at timestamptz,
  ADD COLUMN attempt_count integer NOT NULL DEFAULT 0,
  ADD COLUMN publication_url text,
  ADD COLUMN attempts jsonb NOT NULL DEFAULT '[]';
CREATE TABLE delivery_rubric_policies (
  org_id text REFERENCES organizations, rubric text NOT NULL,
  grace_minutes integer NOT NULL CHECK(grace_minutes BETWEEN 1 AND 10080),
  action text NOT NULL CHECK(action IN ('review','skip','send')),
  PRIMARY KEY(org_id,rubric)
);
ALTER TABLE channel_audience ALTER COLUMN recorded_by DROP NOT NULL;
ALTER TABLE channel_audience ADD COLUMN origin text NOT NULL DEFAULT 'manual' CHECK(origin IN ('manual','api'));
ALTER TABLE channel_audience ADD CHECK(recorded_by IS NOT NULL OR origin='api');

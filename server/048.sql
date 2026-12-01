ALTER TABLE placement_statistics ALTER COLUMN recorded_by DROP NOT NULL,
  ADD COLUMN origin text NOT NULL DEFAULT 'manual',
  ADD CHECK ((origin='manual' AND recorded_by IS NOT NULL) OR (origin='api' AND recorded_by IS NULL));
ALTER TABLE placement_statistics DROP CONSTRAINT placement_statistics_pkey,
  ADD PRIMARY KEY(material_id,revision,channel_id,observed_at,source,origin);

CREATE TABLE placement_stat_polls (
  material_id uuid NOT NULL,
  revision integer NOT NULL,
  channel_id text NOT NULL REFERENCES channels,
  checked_at timestamptz NOT NULL,
  available boolean NOT NULL,
  PRIMARY KEY(material_id,revision,channel_id),
  FOREIGN KEY(material_id,revision) REFERENCES material_approvals
);

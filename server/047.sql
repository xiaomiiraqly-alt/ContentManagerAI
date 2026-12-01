CREATE TABLE placement_statistics (
  material_id uuid NOT NULL,
  revision integer NOT NULL,
  channel_id text NOT NULL REFERENCES channels,
  observed_at timestamptz NOT NULL,
  source text NOT NULL CHECK(length(trim(source)) BETWEEN 1 AND 200),
  metrics jsonb NOT NULL CHECK(jsonb_typeof(metrics)='object'),
  recorded_by uuid NOT NULL REFERENCES users,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(material_id,revision,channel_id,observed_at,source),
  FOREIGN KEY(material_id,revision) REFERENCES material_approvals
);

CREATE TABLE channel_audience (
  channel_id text NOT NULL REFERENCES channels,
  observed_on date NOT NULL,
  subscribers integer NOT NULL CHECK (subscribers>=0),
  source text NOT NULL,
  recorded_by uuid NOT NULL REFERENCES users,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(channel_id,observed_on)
);

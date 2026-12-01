ALTER TABLE weekly_series ADD COLUMN automation_owner uuid REFERENCES users;
CREATE TABLE series_automatic_runs (
  series_id uuid NOT NULL REFERENCES weekly_series,
  day date NOT NULL,
  PRIMARY KEY(series_id,day)
);

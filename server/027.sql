CREATE TABLE weekly_series (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id text NOT NULL REFERENCES organizations,
  title text NOT NULL,
  tag text NOT NULL,
  platform text NOT NULL,
  weekday integer NOT NULL CHECK (weekday BETWEEN 1 AND 7),
  enabled boolean NOT NULL DEFAULT true,
  revision integer NOT NULL DEFAULT 1,
  FOREIGN KEY(org_id,platform) REFERENCES channels(org_id,platform)
);
INSERT INTO weekly_series(org_id,title,tag,platform,weekday) VALUES
 ('parks','Экогороскоп на выходные','Экогороскоп на выходные','telegram',5),
 ('ministry','Дом для друга','Дом для друга','telegram',5);
ALTER TABLE materials ADD COLUMN weekly_series_id uuid REFERENCES weekly_series,
  ADD COLUMN series_date date,
  ADD UNIQUE(weekly_series_id,series_date);

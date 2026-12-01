ALTER TABLE weekly_series
  ADD COLUMN starts_on date,
  ADD COLUMN ends_on date,
  ADD COLUMN post_time text CHECK(post_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  ADD CHECK(starts_on IS NULL OR ends_on IS NULL OR starts_on<=ends_on);

ALTER TABLE weekly_series
  ADD COLUMN horizon_days integer CHECK(horizon_days BETWEEN 0 AND 366),
  ADD COLUMN assignee_id uuid REFERENCES users(id);
CREATE FUNCTION within_series_horizon(day date, horizon integer)
RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT horizon IS NULL OR day BETWEEN (now() AT TIME ZONE 'Europe/Moscow')::date
    AND (now() AT TIME ZONE 'Europe/Moscow')::date+horizon
$$;

ALTER FUNCTION series_scheduled(weekly_series,date) RENAME TO series_matches_recurrence;
CREATE FUNCTION series_scheduled(rule weekly_series, day date)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT NOT coalesce((rule.recurrence->'excluded_dates') ? to_char(day,'YYYY-MM-DD'),false)
    AND series_matches_recurrence(rule,day)
$$;

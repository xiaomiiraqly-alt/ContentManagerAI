ALTER TABLE weekly_series ADD COLUMN recurrence jsonb;
CREATE FUNCTION series_scheduled(rule weekly_series, day date)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT (rule.recurrence->'months' IS NULL OR (rule.recurrence->'months') @> jsonb_build_array(extract(month FROM day)::int))
  AND CASE rule.recurrence->>'kind'
    WHEN 'daily' THEN true
    WHEN 'weekdays' THEN (rule.recurrence->'days') @> jsonb_build_array(extract(isodow FROM day)::int)
    WHEN 'interval' THEN day >= (rule.recurrence->>'anchor')::date AND
      mod(day-(rule.recurrence->>'anchor')::date,(rule.recurrence->>'every')::int)=0
    WHEN 'yearly' THEN to_char(day,'MM-DD')=right(rule.recurrence->>'anchor',5)
    WHEN 'dates' THEN (rule.recurrence->'dates') ? to_char(day,'YYYY-MM-DD')
    ELSE series_occurs(rule.weekday,rule.month_day,day)
  END
$$;

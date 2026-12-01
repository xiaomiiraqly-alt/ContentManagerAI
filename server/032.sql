ALTER TABLE weekly_series ADD COLUMN month_day integer CHECK (month_day BETWEEN 1 AND 31);
CREATE FUNCTION series_occurs(week_day integer, month_day integer, day date)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN month_day IS NULL THEN extract(isodow FROM day)=week_day
    ELSE extract(day FROM day)=least(month_day,extract(day FROM (date_trunc('month',day::timestamp)+interval '1 month - 1 day'))) END
$$;
INSERT INTO weekly_series(org_id,title,tag,platform,weekday,month_day)
SELECT id,'Научно-популярная публикация','Экологическое просвещение','telegram',2,NULL::integer FROM organizations
UNION ALL SELECT id,'Экологический совет',CASE WHEN id='parks' THEN 'Экосоветы' ELSE 'Обращение с отходами' END,'telegram',4,NULL::integer FROM organizations
UNION ALL SELECT id,'Итоги деятельности','Итоги работы','telegram',5,31 FROM organizations;

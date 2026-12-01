ALTER TABLE weekly_series ADD COLUMN platforms jsonb;
UPDATE weekly_series SET platforms=jsonb_build_array(platform);
ALTER TABLE weekly_series ALTER COLUMN platforms SET NOT NULL,
  ADD CHECK (jsonb_typeof(platforms)='array' AND jsonb_array_length(platforms)>0 AND platforms->>0=platform);

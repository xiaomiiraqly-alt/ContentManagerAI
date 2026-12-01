ALTER TABLE weekly_series ADD COLUMN template_scopes jsonb NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(template_scopes)='object');

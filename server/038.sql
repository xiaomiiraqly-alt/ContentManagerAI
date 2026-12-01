ALTER TABLE weekly_series ADD COLUMN body_template text CHECK(length(body_template) BETWEEN 1 AND 12000);

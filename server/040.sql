ALTER TABLE weekly_series ADD COLUMN use_bank boolean NOT NULL DEFAULT false;
ALTER TABLE planned_idea_moves ADD COLUMN original_series_content jsonb;

ALTER TABLE feed_candidates ADD COLUMN source_excerpt text NOT NULL DEFAULT '' CHECK (length(source_excerpt)<=3500);

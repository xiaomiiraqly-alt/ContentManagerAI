ALTER TABLE channels ADD COLUMN display_name text NOT NULL DEFAULT '' CHECK (length(display_name)<=180);

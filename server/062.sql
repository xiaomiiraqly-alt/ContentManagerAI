ALTER TABLE editorial_events ADD COLUMN created_at timestamptz;
ALTER TABLE editorial_events ALTER COLUMN created_at SET DEFAULT now();

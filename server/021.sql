ALTER TABLE editorial_events ADD COLUMN shared_fact text NOT NULL DEFAULT '', ADD COLUMN fact_revision integer NOT NULL DEFAULT 0;

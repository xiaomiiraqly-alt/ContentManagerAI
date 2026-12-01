ALTER TABLE feed_sources
  ADD COLUMN poll_minutes integer NOT NULL DEFAULT 0 CHECK(poll_minutes IN (0,15,60,360,1440)),
  ADD COLUMN poll_actor uuid REFERENCES users ON DELETE SET NULL,
  ADD COLUMN next_poll_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN poll_checked_at timestamptz,
  ADD COLUMN poll_result text;
CREATE INDEX feed_poll_due ON feed_sources(next_poll_at,id) WHERE enabled AND poll_minutes>0;
ALTER TABLE feed_candidates ADD COLUMN research_sources jsonb NOT NULL DEFAULT '[]';
ALTER TABLE feed_candidates ADD COLUMN research_revision integer NOT NULL DEFAULT 1;

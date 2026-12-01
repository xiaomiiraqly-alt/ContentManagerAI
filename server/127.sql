ALTER TABLE feed_sources ADD COLUMN poll_requested boolean NOT NULL DEFAULT false, ADD COLUMN on_hold boolean NOT NULL DEFAULT false,
  ADD COLUMN priority smallint NOT NULL DEFAULT 0 CHECK(priority BETWEEN -1 AND 1), ADD COLUMN poll_lease uuid,
  ADD COLUMN lease_until timestamptz, ADD COLUMN poll_state text NOT NULL DEFAULT 'waiting';
ALTER TABLE editorial_process_runs ADD COLUMN priority smallint NOT NULL DEFAULT 0 CHECK(priority BETWEEN -1 AND 1),
  ADD COLUMN cancelled boolean NOT NULL DEFAULT false;

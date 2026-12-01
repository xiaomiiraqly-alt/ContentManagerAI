ALTER TABLE placement_edits
  ADD COLUMN api_state text CHECK(api_state IN ('pending','unknown','rejected','confirmed')),
  ADD COLUMN api_started_at timestamptz,
  ADD COLUMN api_actor uuid REFERENCES users;

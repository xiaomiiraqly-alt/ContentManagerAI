CREATE TABLE intake_sorting (
  material_id uuid PRIMARY KEY REFERENCES materials(id) ON DELETE CASCADE,
  state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','running','done','deferred','waiting_text')),
  category text CHECK (category IN ('news','announcement','question','other')),
  model text,
  detail text,
  lease uuid,
  next_at timestamptz NOT NULL DEFAULT now(),
  failures integer NOT NULL DEFAULT 0,
  CHECK ((state='done')=(category IS NOT NULL))
);
CREATE INDEX intake_sorting_pending ON intake_sorting(next_at) WHERE state<>'done';

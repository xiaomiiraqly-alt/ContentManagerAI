CREATE TABLE video_exports (
  id uuid PRIMARY KEY,
  asset_id uuid NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('cover','clip','captions')),
  start_ms bigint NOT NULL CHECK (start_ms >= 0),
  end_ms bigint NOT NULL CHECK (end_ms >= start_ms),
  state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','ready','failed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  error text,
  result bytea,
  UNIQUE(asset_id,kind,start_ms,end_ms),
  CHECK ((state='ready')=(result IS NOT NULL))
);
CREATE INDEX video_exports_pending ON video_exports(created_at) WHERE state='queued';

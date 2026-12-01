CREATE UNLOGGED TABLE delivery_worker_presence (
  worker_id uuid PRIMARY KEY,
  connections jsonb NOT NULL,
  seen_at timestamptz NOT NULL DEFAULT now()
);
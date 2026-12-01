CREATE TABLE material_approvals (
  material_id uuid NOT NULL REFERENCES materials ON DELETE RESTRICT,
  revision integer NOT NULL,
  snapshot jsonb NOT NULL,
  approved_by uuid NOT NULL REFERENCES users,
  approved_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (material_id, revision)
);
CREATE TABLE manual_placements (
  material_id uuid NOT NULL,
  revision integer NOT NULL,
  channel_id text NOT NULL REFERENCES channels,
  confirmed_by uuid NOT NULL REFERENCES users,
  confirmed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (material_id, revision, channel_id),
  FOREIGN KEY (material_id, revision) REFERENCES material_approvals
);

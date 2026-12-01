CREATE TABLE interagency_transfers (
  id uuid PRIMARY KEY,
  source_org text NOT NULL REFERENCES organizations,
  target_org text NOT NULL REFERENCES organizations,
  source_material_id uuid NOT NULL,
  source_revision integer NOT NULL,
  event_id uuid NOT NULL REFERENCES editorial_events,
  snapshot jsonb NOT NULL,
  mode text NOT NULL CHECK(mode IN ('exact','adapt','independent')),
  interval_minutes integer NOT NULL CHECK(interval_minutes BETWEEN 0 AND 43200),
  platforms text[] NOT NULL CHECK(cardinality(platforms) BETWEEN 1 AND 16),
  allowed_rubrics text[] NOT NULL CHECK(cardinality(allowed_rubrics) BETWEEN 1 AND 50),
  instructions text NOT NULL,
  status text NOT NULL DEFAULT 'offered' CHECK(status IN ('offered','accepted','rejected')),
  offered_by uuid NOT NULL REFERENCES users,
  offered_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid REFERENCES users,
  decided_at timestamptz,
  decision_note text NOT NULL DEFAULT '',
  target_material_id uuid REFERENCES materials ON DELETE SET NULL,
  CHECK(source_org<>target_org),
  CHECK((status='offered' AND decided_by IS NULL AND decided_at IS NULL AND target_material_id IS NULL)
    OR (status IN ('accepted','rejected') AND decided_by IS NOT NULL AND decided_at IS NOT NULL)),
  FOREIGN KEY(source_material_id,source_revision) REFERENCES material_approvals(material_id,revision),
  UNIQUE(source_material_id,source_revision,target_org)
);
CREATE INDEX transfers_source_date ON interagency_transfers(source_org,offered_at DESC,id);
CREATE INDEX transfers_target_date ON interagency_transfers(target_org,offered_at DESC,id);

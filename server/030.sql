ALTER TABLE planning_batches ADD COLUMN restored_count integer NOT NULL DEFAULT 0;
CREATE TABLE planned_idea_moves (
  batch_id uuid NOT NULL REFERENCES planning_batches,
  material_id uuid NOT NULL REFERENCES materials ON DELETE CASCADE,
  applied_revision integer NOT NULL,
  PRIMARY KEY(batch_id, material_id)
);

CREATE TABLE revision_tasks (
  material_id uuid PRIMARY KEY REFERENCES materials(id) ON DELETE CASCADE,
  assignee uuid NOT NULL REFERENCES users(id),
  due_on date NOT NULL,
  reason text NOT NULL,
  returned_revision integer NOT NULL,
  revision integer NOT NULL DEFAULT 1,
  closed boolean NOT NULL DEFAULT false
);
CREATE INDEX revision_tasks_assignee ON revision_tasks(assignee) WHERE NOT closed;

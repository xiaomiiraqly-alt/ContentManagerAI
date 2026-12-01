CREATE TABLE production_tasks (
 id uuid PRIMARY KEY, org_id text NOT NULL REFERENCES organizations,
 material_id uuid REFERENCES materials ON DELETE SET NULL, title text NOT NULL,
 assignee uuid NOT NULL REFERENCES users, due_on date NOT NULL,
 state text NOT NULL CHECK(state IN ('open','working','done')), revision int NOT NULL DEFAULT 1,
 created_by uuid NOT NULL REFERENCES users
);
CREATE INDEX production_tasks_assigned ON production_tasks(assignee,due_on) WHERE state<>'done';
ALTER TABLE ecology_dates ADD COLUMN end_on date, ADD COLUMN region text NOT NULL DEFAULT '',
 ADD COLUMN rubric text NOT NULL DEFAULT 'Экологический календарь', ADD COLUMN event_kind text NOT NULL DEFAULT 'Событие организации',
 ADD COLUMN automation_owner uuid REFERENCES users, ADD CHECK (end_on IS NULL OR end_on>=event_date);
ALTER TABLE weekly_series ADD COLUMN sequence_titles jsonb NOT NULL DEFAULT '[]';

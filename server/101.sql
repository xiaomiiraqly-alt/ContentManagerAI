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

ALTER TABLE production_tasks ADD COLUMN intake_request boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX one_intake_request ON production_tasks(material_id) WHERE intake_request;
CREATE TABLE production_task_comments(
  id uuid PRIMARY KEY, task_id uuid NOT NULL REFERENCES production_tasks ON DELETE CASCADE,
  author uuid NOT NULL REFERENCES users, body text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE calendar_changes(
 id uuid PRIMARY KEY, actor uuid NOT NULL REFERENCES users, fingerprint text NOT NULL,
 result jsonb NOT NULL
);

CREATE FUNCTION series_part(s weekly_series,day date) RETURNS text LANGUAGE sql STABLE AS $$
 SELECT CASE WHEN jsonb_array_length(s.sequence_titles)>0 AND s.starts_on IS NOT NULL AND day BETWEEN s.starts_on AND s.starts_on+3660 THEN
   s.sequence_titles->>((SELECT count(*)::int-1 FROM generate_series(s.starts_on::timestamp,day::timestamp,'1 day') d
                         WHERE series_scheduled(s,d::date)) % greatest(jsonb_array_length(s.sequence_titles),1))
 END
$$;

CREATE TABLE intake_bot_receipts (
 org_id text NOT NULL REFERENCES organizations, provider text NOT NULL, chat_id text NOT NULL, message_id text NOT NULL,
 material_id uuid NOT NULL REFERENCES materials, PRIMARY KEY(org_id,provider,chat_id,message_id)
);

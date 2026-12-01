CREATE TABLE editorial_events(id uuid PRIMARY KEY,title text NOT NULL,event_date date,created_by uuid NOT NULL REFERENCES users);
ALTER TABLE materials ADD COLUMN event_id uuid REFERENCES editorial_events;
CREATE UNIQUE INDEX materials_event_org ON materials(event_id,org_id) WHERE event_id IS NOT NULL;

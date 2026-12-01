CREATE TABLE process_worker_control (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  paused boolean NOT NULL DEFAULT false,
  revision integer NOT NULL DEFAULT 1 CHECK (revision>0),
  updated_by uuid REFERENCES users,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO process_worker_control(singleton) VALUES(true);

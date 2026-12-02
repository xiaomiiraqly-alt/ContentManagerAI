CREATE TABLE material_notification_reads (
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  material_id uuid NOT NULL REFERENCES materials ON DELETE CASCADE,
  kind text NOT NULL,
  occurrence text NOT NULL,
  PRIMARY KEY (user_id, material_id, kind)
);

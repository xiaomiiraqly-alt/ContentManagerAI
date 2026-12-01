CREATE TABLE review_returns (
  material_id uuid NOT NULL REFERENCES materials ON DELETE RESTRICT,
  revision integer NOT NULL,
  reviewer uuid NOT NULL REFERENCES users,
  reason text NOT NULL,
  occurred timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(material_id,revision)
);

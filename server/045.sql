CREATE TABLE placement_edits (
  material_id uuid NOT NULL,
  revision integer NOT NULL,
  channel_id text NOT NULL REFERENCES channels,
  edition integer NOT NULL CHECK(edition > 0),
  body text NOT NULL CHECK(length(trim(body)) > 0),
  proposed_by uuid NOT NULL REFERENCES users,
  proposed_at timestamptz NOT NULL DEFAULT now(),
  confirmed_by uuid REFERENCES users,
  confirmed_at timestamptz,
  CHECK ((confirmed_by IS NULL) = (confirmed_at IS NULL)),
  PRIMARY KEY(material_id,revision,channel_id,edition),
  FOREIGN KEY(material_id,revision) REFERENCES material_approvals
);

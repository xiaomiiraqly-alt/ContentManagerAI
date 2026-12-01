CREATE TABLE delivery_control (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  paused boolean NOT NULL DEFAULT true,
  revision integer NOT NULL DEFAULT 1,
  updated_by uuid REFERENCES users,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO delivery_control(singleton) VALUES(true);
CREATE TABLE channel_deliveries (
  id uuid PRIMARY KEY,
  material_id uuid NOT NULL,
  revision integer NOT NULL,
  channel_id text NOT NULL REFERENCES channels,
  requested_by uuid NOT NULL REFERENCES users,
  requested_at timestamptz NOT NULL DEFAULT now(),
  state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','cancelled')),
  cancelled_at timestamptz,
  cancel_reason text,
  cancelled_by uuid REFERENCES users,
  FOREIGN KEY(material_id,revision) REFERENCES material_approvals(material_id,revision)
);
CREATE UNIQUE INDEX one_queued_delivery ON channel_deliveries(material_id,revision,channel_id) WHERE state='queued';
CREATE FUNCTION cancel_obsolete_deliveries() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE channel_deliveries SET state='cancelled',cancelled_at=now(),
    cancel_reason=CASE WHEN revision<>NEW.revision THEN 'version_changed' ELSE 'manual_placement' END
  WHERE material_id=NEW.id AND state='queued' AND (revision<>NEW.revision OR (NEW.content->'placed') ? channel_id);
  RETURN NEW;
END $$;
CREATE TRIGGER cancel_obsolete_deliveries AFTER UPDATE OF revision,content ON materials
  FOR EACH ROW EXECUTE FUNCTION cancel_obsolete_deliveries();

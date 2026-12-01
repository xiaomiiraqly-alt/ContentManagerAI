CREATE TABLE restore_delivery_cases (
  id uuid PRIMARY KEY,
  prepared_at timestamptz NOT NULL DEFAULT now(),
  prepared_by text NOT NULL DEFAULT current_user,
  reviewed_at timestamptz,
  reviewed_by text,
  review_fingerprint text,
  review_note text,
  released_at timestamptz,
  released_by text,
  CHECK(released_at IS NULL OR reviewed_at IS NOT NULL)
);
CREATE TABLE restore_delivery_guard (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
  recovery_id uuid REFERENCES restore_delivery_cases(id)
);
INSERT INTO restore_delivery_guard(singleton) VALUES(true);
CREATE TABLE restore_edit_reviews (
  recovery_id uuid NOT NULL REFERENCES restore_delivery_cases,
  material_id uuid NOT NULL,
  revision integer NOT NULL,
  channel_id text NOT NULL,
  edition integer NOT NULL,
  note text NOT NULL,
  reviewed_at timestamptz NOT NULL DEFAULT now(),
  reviewed_by text NOT NULL DEFAULT current_user,
  PRIMARY KEY(recovery_id,material_id,revision,channel_id,edition),
  FOREIGN KEY(material_id,revision,channel_id,edition) REFERENCES placement_edits
);
CREATE FUNCTION require_restored_delivery_clear() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE held uuid;
BEGIN
  SELECT recovery_id INTO held FROM restore_delivery_guard WHERE singleton FOR SHARE;
  IF NOT FOUND OR held IS NOT NULL THEN
    RAISE EXCEPTION 'Отправки заблокированы до сверки восстановленной копии' USING ERRCODE='55000';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER ensure_delivery_resume_allowed BEFORE INSERT OR UPDATE OF paused ON delivery_control
  FOR EACH ROW WHEN(NOT NEW.paused) EXECUTE FUNCTION require_restored_delivery_clear();
CREATE TRIGGER ensure_delivery_start_allowed BEFORE INSERT OR UPDATE OF state ON channel_deliveries
  FOR EACH ROW WHEN(NEW.state='sending') EXECUTE FUNCTION require_restored_delivery_clear();
CREATE TRIGGER ensure_edit_start_allowed BEFORE INSERT OR UPDATE OF api_state ON placement_edits
  FOR EACH ROW WHEN(NEW.api_state='pending') EXECUTE FUNCTION require_restored_delivery_clear();

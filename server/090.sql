ALTER TABLE production_events ADD COLUMN owner_id uuid REFERENCES users;
CREATE TABLE production_intake_links (
  intake_id uuid REFERENCES materials ON DELETE CASCADE,
  event_id uuid REFERENCES production_events ON DELETE CASCADE,
  PRIMARY KEY(intake_id,event_id)
);
CREATE TABLE production_event_outputs (
  material_id uuid PRIMARY KEY REFERENCES materials ON DELETE CASCADE,
  event_id uuid NOT NULL REFERENCES production_events ON DELETE CASCADE
);

-- The old approved snapshot and delivery receipts stay available for reconciliation.
CREATE FUNCTION invalidate_production_fact() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE warning text := 'Изменился исходный факт: ' || left(OLD.claim,180);
BEGIN
  IF TG_OP='UPDATE' AND (OLD.claim,OLD.kind,OLD.state,OLD.source_date,OLD.source_url,OLD.excerpt,OLD.valid_until)
    IS NOT DISTINCT FROM (NEW.claim,NEW.kind,NEW.state,NEW.source_date,NEW.source_url,NEW.excerpt,NEW.valid_until) THEN
    RETURN NEW;
  END IF;
  UPDATE materials m SET revision=m.revision+1,
    content=m.content || jsonb_build_object('sourceConflict',left(concat_ws(E'\n',nullif(m.content->>'sourceConflict',''),warning),2000),
    'status',CASE WHEN m.content->>'status'='ready' THEN 'review' ELSE m.content->>'status' END)
    WHERE EXISTS(SELECT 1 FROM production_fact_materials link WHERE link.material_id=m.id
      AND link.event_id=OLD.event_id AND link.fact_id=OLD.id);
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER review_changed_fact BEFORE UPDATE OR DELETE ON production_event_facts
FOR EACH ROW EXECUTE FUNCTION invalidate_production_fact();

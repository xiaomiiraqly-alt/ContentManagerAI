ALTER TABLE materials ADD COLUMN IF NOT EXISTS interagency_variant boolean NOT NULL DEFAULT false;
UPDATE materials p SET interagency_variant=true FROM interagency_transfers t
  WHERE t.target_material_id=p.id AND NOT p.interagency_variant;
DROP INDEX materials_event_org;
CREATE UNIQUE INDEX materials_event_org ON materials(event_id,org_id)
  WHERE event_id IS NOT NULL AND NOT interagency_variant;

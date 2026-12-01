ALTER TABLE assets
  ADD COLUMN folder text NOT NULL DEFAULT '',
  ADD COLUMN collections text[] NOT NULL DEFAULT '{}',
  ADD COLUMN tags text[] NOT NULL DEFAULT '{}',
  ADD COLUMN catalog_revision integer NOT NULL DEFAULT 0;
CREATE INDEX assets_library_name ON assets(org_id, lower(name), id);

-- Keep the title and revision as seen at the time, including uses in deleted drafts.
CREATE TABLE asset_material_uses (
  asset_id uuid NOT NULL REFERENCES assets ON DELETE CASCADE,
  material_id uuid NOT NULL,
  revision integer NOT NULL,
  title text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('attached','removed','approved','existing')),
  recorded_at timestamptz,
  PRIMARY KEY(asset_id, material_id, revision, kind)
);

CREATE FUNCTION catalog_asset_ids(doc jsonb) RETURNS SETOF uuid
LANGUAGE sql IMMUTABLE AS $$
  SELECT DISTINCT value::uuid FROM (
    SELECT doc->>'imageAssetId' AS value
    UNION ALL SELECT doc->>'intakeAssetId'
    UNION ALL SELECT jsonb_array_elements_text(CASE WHEN jsonb_typeof(doc->'intakeAssetIds')='array'
      THEN doc->'intakeAssetIds' ELSE '[]'::jsonb END)
    UNION ALL SELECT file->>'id' FROM jsonb_each(CASE WHEN jsonb_typeof(doc->'channelFiles')='object'
      THEN doc->'channelFiles' ELSE '{}'::jsonb END) channels
      CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(channels.value)='array'
        THEN channels.value ELSE '[]'::jsonb END) AS files(file)
  ) refs WHERE value ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
$$;

INSERT INTO asset_material_uses
SELECT a.id,m.id,m.revision,m.title,'existing',NULL
FROM materials m CROSS JOIN LATERAL catalog_asset_ids(m.content) refs(id)
JOIN assets a ON a.id=refs.id AND a.org_id=m.org_id;

CREATE FUNCTION catalog_approved_use() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO asset_material_uses
  SELECT a.id,m.id,NEW.revision,coalesce(NEW.snapshot->>'title',m.title),'approved',NEW.approved_at
  FROM materials m CROSS JOIN LATERAL catalog_asset_ids(NEW.snapshot) refs(id)
  JOIN assets a ON a.id=refs.id AND a.org_id=m.org_id
  WHERE m.id=NEW.material_id ON CONFLICT DO NOTHING;
  RETURN NEW;
END $$;
INSERT INTO asset_material_uses
SELECT a.id,m.id,h.revision,coalesce(h.snapshot->>'title',m.title),'approved',h.approved_at
FROM material_approvals h JOIN materials m ON m.id=h.material_id
CROSS JOIN LATERAL catalog_asset_ids(h.snapshot) refs(id)
JOIN assets a ON a.id=refs.id AND a.org_id=m.org_id;
CREATE TRIGGER catalog_approved_use AFTER INSERT ON material_approvals
FOR EACH ROW EXECUTE FUNCTION catalog_approved_use();

CREATE FUNCTION catalog_changed_uses() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE previous_ids uuid[] := '{}'; next_ids uuid[] := '{}'; snapshot materials;
BEGIN
  IF TG_OP <> 'INSERT' THEN previous_ids := ARRAY(SELECT catalog_asset_ids(OLD.content)); END IF;
  IF TG_OP <> 'DELETE' THEN
    next_ids := ARRAY(SELECT catalog_asset_ids(NEW.content));
    snapshot := NEW;
  ELSE
    snapshot := OLD;
  END IF;
  INSERT INTO asset_material_uses
  SELECT a.id,snapshot.id,snapshot.revision,snapshot.title,
    CASE WHEN a.id=ANY(next_ids) THEN 'attached' ELSE 'removed' END,clock_timestamp()
  FROM unnest(previous_ids || next_ids) refs(id)
  JOIN assets a ON a.id=refs.id AND a.org_id=snapshot.org_id
  WHERE (refs.id=ANY(previous_ids)) <> (refs.id=ANY(next_ids))
  ON CONFLICT DO NOTHING;
  RETURN NULL;
END $$;
CREATE TRIGGER catalog_changed_uses AFTER INSERT OR UPDATE OF content OR DELETE ON materials
FOR EACH ROW EXECUTE FUNCTION catalog_changed_uses();

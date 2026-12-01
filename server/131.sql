ALTER TABLE ai_operations ADD COLUMN data_class text NOT NULL DEFAULT 'internal',
  ADD COLUMN material_id uuid REFERENCES materials ON DELETE SET NULL;
ALTER TABLE ai_result_cache ADD COLUMN data_class text NOT NULL DEFAULT 'internal',
  ADD COLUMN material_id uuid REFERENCES materials ON DELETE SET NULL;
ALTER TABLE deferred_editor_ai ADD COLUMN data_class text NOT NULL DEFAULT 'internal',
  ADD COLUMN material_id uuid REFERENCES materials ON DELETE SET NULL;
CREATE FUNCTION tag_ai_data() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE subject uuid; intended text;
BEGIN
  IF TG_TABLE_NAME='deferred_editor_ai' THEN
    subject := nullif(NEW.payload->>'materialId','')::uuid;
    intended := 'internal';
  ELSE
    subject := nullif(current_setting('cm.ai_subject',true),'')::uuid;
    intended := current_setting('cm.ai_class',true);
  END IF;
  IF intended NOT IN ('public','internal','restricted') OR intended IS NULL THEN intended:='internal'; END IF;
  NEW.data_class := intended;
  IF subject IS NOT NULL THEN
    SELECT id, CASE WHEN content->>'dataClass'='restricted' OR intended='restricted' THEN 'restricted'
      WHEN content->>'dataClass'='public' AND intended='public' THEN 'public' ELSE 'internal' END
      INTO NEW.material_id,NEW.data_class FROM materials WHERE id=subject AND org_id=NEW.org_id;
    IF NOT FOUND THEN NEW.data_class:='restricted'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER mark_ai_operation BEFORE INSERT ON ai_operations FOR EACH ROW EXECUTE FUNCTION tag_ai_data();
CREATE TRIGGER mark_ai_result BEFORE INSERT ON ai_result_cache FOR EACH ROW EXECUTE FUNCTION tag_ai_data();
CREATE TRIGGER mark_deferred_ai BEFORE INSERT ON deferred_editor_ai FOR EACH ROW EXECUTE FUNCTION tag_ai_data();
CREATE VIEW knowledge_version_processing_policy AS
  WITH RECURSIVE sources(document_id,revision,id) AS (
    SELECT document_id,revision,asset_id FROM knowledge_versions
    UNION SELECT s.document_id,s.revision,p.id FROM sources s JOIN assets a ON a.id=s.id
    CROSS JOIN LATERAL (SELECT a.source_asset_id AS id UNION SELECT v.source_id FROM visual_asset_sources v WHERE v.asset_id=a.id) p
    WHERE p.id IS NOT NULL
  ) SELECT s.document_id,s.revision,
    CASE WHEN bool_or(a.data_class='restricted' OR cardinality(a.sensitivity_flags)>0) THEN 'restricted'
         WHEN bool_and(a.data_class='public') THEN 'public' ELSE 'internal' END AS data_class
    FROM sources s JOIN assets a ON a.id=s.id GROUP BY s.document_id,s.revision;
CREATE FUNCTION refresh_ai_cache_time() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.cached_at:=now(); RETURN NEW; END $$;
CREATE TRIGGER refresh_ai_cache BEFORE UPDATE OF result ON ai_result_cache FOR EACH ROW EXECUTE FUNCTION refresh_ai_cache_time();

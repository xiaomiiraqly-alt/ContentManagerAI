CREATE OR REPLACE FUNCTION tag_ai_data() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE subject uuid; intended text;
BEGIN
  IF TG_TABLE_NAME='deferred_editor_ai' THEN
    subject := nullif(NEW.payload->>'materialId','')::uuid;
    intended := coalesce(nullif(current_setting('cm.ai_class',true),''),'internal');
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

ALTER TABLE editorial_rubrics
  ADD COLUMN state text NOT NULL DEFAULT 'active'
    CHECK (state IN ('active','disabled','archived'));

CREATE FUNCTION seed_editorial_rubrics(target_org text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO editorial_rubrics(id,org_id,source_name,name,signature)
    SELECT gen_random_uuid(),target_org,name,name,''
    FROM unnest(ARRAY['Новости','Экопросвещение','ООПТ','Фотодневник','Маршруты','Дайджест','Люди и природа']) AS names(name)
    ON CONFLICT (org_id,name) DO NOTHING;
$$;

SELECT seed_editorial_rubrics(id) FROM organizations;

CREATE FUNCTION seed_new_org_rubrics() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM seed_editorial_rubrics(NEW.id);
  RETURN NEW;
END;
$$;

CREATE TRIGGER seed_new_org_rubrics AFTER INSERT ON organizations
  FOR EACH ROW EXECUTE FUNCTION seed_new_org_rubrics();
